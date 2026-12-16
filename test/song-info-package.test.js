import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchSongInfo } from "../src/song-info.js";

const song = "beatsaver:133b";
const probe = { packageProbe: true };
const metadata = nsfw => Response.json({ nsfw, versions: [{ downloadURL: "https://cdn.example/archive.zip" }] });
const timeout = new DOMException("deadline", "TimeoutError");

test("package metadata fetch and JSON timeouts propagate unchanged", async t => {
  const fail = async () => { throw timeout; };
  const fetch = t.mock.method(globalThis, "fetch", fail);
  await assert.rejects(fetchSongInfo(song, probe), error => error === timeout);
  fetch.mock.mockImplementation(async () => ({ ok: true, json: fail }));
  await assert.rejects(fetchSongInfo(song, probe), error => error === timeout);
});

test("package JSON AbortError reports the deadline reason only if the signal timed out", async t => {
  const controller = new AbortController();
  t.mock.method(AbortSignal, "timeout", () => controller.signal);
  const abort = new DOMException("body aborted", "AbortError");
  let expire = false;
  t.mock.method(globalThis, "fetch", async () => ({ ok: true, async json() {
    if (expire) controller.abort(timeout);
    throw abort;
  } }));
  await assert.rejects(fetchSongInfo(song, probe), error => error === abort);
  expire = true;
  await assert.rejects(fetchSongInfo(song, probe), error => error === timeout);
  await assert.rejects(fetchSongInfo(song), error => error === abort);
});

test("HTTP 408 and 504 are timeouts only for package probes", async t => {
  let status, nsfw, range;
  t.mock.method(globalThis, "fetch", async (_, options) =>
    range && !options.headers ? metadata(nsfw) : new Response(null, { status }));
  for (status of [408, 504]) {
    range = false;
    await assert.rejects(fetchSongInfo(song, probe), { name: "TimeoutError" });
    assert.equal(await fetchSongInfo(song), null);
    range = true;
    for (nsfw of [false, true, undefined, "false"]) {
      assert.deepEqual(await fetchSongInfo(song, probe), { rangeTimedOut: true, nsfw });
    }
    const legacy = await fetchSongInfo(song);
    assert.equal(legacy.available, false);
    assert.equal(legacy.nsfw, true);
  }
});

test("only package range timeouts preserve raw NSFW without declaring availability", async t => {
  let nsfw;
  t.mock.method(globalThis, "fetch", async (_, options) => {
    if (options.headers?.range === "bytes=0-0") throw timeout;
    return metadata(nsfw);
  });
  for (nsfw of [false, true, undefined, null, 0]) {
    assert.deepEqual(await fetchSongInfo(song, probe), { rangeTimedOut: true, nsfw });
  }
  assert.equal((await fetchSongInfo(song)).available, false);
});

test("explicit metadata and range denials stay unavailable for packages", async t => {
  let status, denyMetadata;
  t.mock.method(globalThis, "fetch", async (_, options) =>
    denyMetadata || options.headers ? new Response(null, { status }) : metadata(false));
  for (status of [403, 404, 410]) {
    denyMetadata = true;
    assert.deepEqual(await fetchSongInfo(song, probe), { available: false });
    assert.equal(await fetchSongInfo(song), null);
    denyMetadata = false;
    assert.equal((await fetchSongInfo(song, probe)).available, false);
  }
});
