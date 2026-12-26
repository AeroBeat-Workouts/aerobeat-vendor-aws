import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { createHash } from "node:crypto";
import { suite, test } from "../scripts/run-tests.js";
import { createS3WorkoutRecordingStore } from "../src/workout-recording-storage.js";

suite("S3 conditional workout recording snapshots");
const blank = () => ({ sessions: {}, slots: [], requests: {}, cleanup: [] });
const conflict = (status = 412) => Object.assign(new Error("conflict"), { name: status === 412 ? "PreconditionFailed" : "ConditionalRequestConflict", $metadata: { httpStatusCode: status } });
function memory() {
  const objects = new Map(), calls = []; let version = 0;
  return { objects, calls, async send(command) {
    const input = command.input; calls.push(command);
    if (command.constructor.name === "GetObjectCommand") {
      const value = objects.get(input.Key);
      if (!value) throw Object.assign(new Error("absent"), { name: "NoSuchKey" });
      return { Body: Readable.from([Buffer.from(value.bytes)]), ETag: value.etag, ContentLength: value.bytes.length };
    }
    assert.equal(command.constructor.name, "PutObjectCommand");
    const old = objects.get(input.Key);
    if ((input.IfNoneMatch === "*" && old) || (input.IfMatch && input.IfMatch !== old?.etag)) throw conflict();
    assert.ok(input.IfMatch || input.IfNoneMatch === "*", "never unconditional snapshot write");
    objects.set(input.Key, { bytes: Buffer.from(input.Body), etag: `"version-${++version}"` });
    return { ETag: `"version-${version}"` };
  } };
}
const make = (client, extra = {}) => createS3WorkoutRecordingStore({ bucket: "synthetic-private", client, ...extra });

test("new conditional snapshot hashes athlete subject and roundtrips isolated state", async () => {
  const client = memory(), store = make(client), athlete = "synthetic:private-subject";
  assert.deepEqual(await store.read(athlete), blank());
  assert.equal(await store.transact(athlete, state => { state.sessions.one = { state: "ready" }; return "committed"; }), "committed");
  const puts = client.calls.filter(c => c.constructor.name === "PutObjectCommand");
  assert.equal(puts[0].input.Key, `workout-recording-state/${createHash("sha256").update(athlete).digest("hex")}.json`);
  assert.equal(puts[0].input.Key.includes(athlete), false);
  assert.equal(puts[0].input.IfNoneMatch, "*"); assert.equal(puts[0].input.ContentType, "application/json");
  assert.equal(puts[0].input.ContentLength, puts[0].input.Body.length);
  await store.transact(athlete, state => { state.slots.push("one"); });
  assert.equal(client.calls.filter(c => c.constructor.name === "PutObjectCommand")[1].input.IfMatch, '"version-1"');
  const read = await store.read(athlete); read.slots.push("not-persisted");
  assert.deepEqual((await store.read(athlete)).slots, ["one"]);
  assert.deepEqual(await store.read("another-athlete"), blank());
});

test("concurrent partial updates retry fresh snapshots without losing slots requests or chunks", async () => {
  const client = memory(), store = make(client); let callbacks = 0;
  await Promise.all(["front", "side"].map(view => store.transact("same-athlete", state => {
    callbacks++; state.sessions[view] = { chunks: { 0: { objectRef: view, byteSize: 100 } } };
    state.requests[view] = { accepted: true }; state.slots.push(view); return view;
  })));
  const state = await store.read("same-athlete");
  assert.deepEqual(Object.keys(state.sessions).sort(), ["front", "side"]);
  assert.deepEqual(Object.keys(state.requests).sort(), ["front", "side"]);
  assert.deepEqual(state.slots.sort(), ["front", "side"]); assert.ok(callbacks > 2, "a CAS loser really reran its transform");
});

test("409 conflict preserves another writer's completed partial data and recomputes callback result", async () => {
  const base = memory(); let first = true, callbacks = 0;
  const client = { async send(command) {
    if (first && command.constructor.name === "PutObjectCommand") {
      first = false; const concurrent = blank(); concurrent.sessions.already = { partial: true }; concurrent.cleanup.push("old-object");
      base.objects.set(command.input.Key, { bytes: Buffer.from(JSON.stringify(concurrent)), etag: '"concurrent"' }); throw conflict(409);
    }
    return base.send(command);
  } };
  const store = make(client);
  const result = await store.transact("same", state => { callbacks++; state.sessions.mine = {}; return Object.keys(state.sessions).length; });
  assert.equal(callbacks, 2); assert.equal(result, 2);
  const state = await store.read("same"); assert.deepEqual(state.sessions.already, { partial: true }); assert.deepEqual(state.cleanup, ["old-object"]);
});

test("contention exhaustion is bounded input_stale and never overwrites conflict state", async () => {
  let puts = 0, callbacks = 0;
  const client = { async send(command) {
    if (command.constructor.name === "GetObjectCommand") return { Body: JSON.stringify(blank()), ETag: '"fixed"' };
    puts++; throw conflict();
  } };
  await assert.rejects(make(client, { maxAttempts: 3 }).transact("same", state => { callbacks++; state.slots.push("mine"); }), e => e.code === "input_stale" && e.retryable === true);
  assert.equal(puts, 3); assert.equal(callbacks, 3);
});

test("failed callback provider permissions and missing bucket are never defaulted or retried", async () => {
  const client = memory(), store = make(client);
  await assert.rejects(store.transact("same", () => { throw new Error("callback failed"); }), /callback failed/);
  assert.equal(client.calls.filter(c => c.constructor.name === "PutObjectCommand").length, 0);
  for (const name of ["AccessDenied", "NoSuchBucket"]) {
    let reads = 0;
    await assert.rejects(make({ async send() { reads++; throw Object.assign(new Error(name), { name, $metadata: { httpStatusCode: name === "NoSuchBucket" ? 404 : 403 } }); } }).read("same"), new RegExp(name));
    assert.equal(reads, 1);
  }
  let writes = 0;
  await assert.rejects(make({ async send(c) { if (c.constructor.name === "GetObjectCommand") return { Body: JSON.stringify(blank()), ETag: '"v1"' }; writes++; throw new Error("offline"); } }).transact("same", () => {}), /offline/);
  assert.equal(writes, 1);
});

test("corrupt shape JSON and absent ETag fail closed before callbacks or writes", async () => {
  for (const object of [{ Body: "{", ETag: '"v"' }, { Body: "{}", ETag: '"v"' }, { Body: JSON.stringify(blank()) }]) {
    let callbacks = 0, writes = 0;
    const store = make({ async send(c) { if (c.constructor.name === "PutObjectCommand") writes++; return object; } });
    await assert.rejects(store.transact("same", () => { callbacks++; })); assert.equal(callbacks, 0); assert.equal(writes, 0);
  }
});

test("snapshot can hold4096 chunk rows above Dynamo400KiB without dropping data", async () => {
  const client = memory(), store = make(client);
  await store.transact("same", state => {
    const chunks = {};
    for (let i = 0; i < 4096; i++) chunks[i] = { index: i, byteSize: 8388608, elapsedMs: i * 1000, key: `workout-recordings/session/device/${i}`, objectRef: "synthetic".repeat(12), hash: "a".repeat(64) };
    state.sessions.large = { chunks };
  });
  assert.ok([...client.objects.values()][0].bytes.length > 400 * 1024);
  assert.equal(Object.keys((await store.read("same")).sessions.large.chunks).length, 4096);
});

test("explicit snapshot byte bound applies to streamed reads and mutations", async () => {
  const store = make({ async send() { return { Body: Readable.from([Buffer.alloc(40), Buffer.alloc(40)]), ETag: '"v"' }; } }, { maxSnapshotBytes: 50 });
  await assert.rejects(store.read("same"), /byte limit/);
  const client = memory();
  await assert.rejects(make(client, { maxSnapshotBytes: 80 }).transact("same", state => { state.sessions.big = { data: "x".repeat(100) }; }), /byte limit/);
  assert.equal(client.calls.filter(c => c.constructor.name === "PutObjectCommand").length, 0);
});
