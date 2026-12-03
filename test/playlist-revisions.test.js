// @ts-check
// AWS-command boundary tests, not a DynamoDB emulator or deployed acceptance.
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { Readable } from "node:stream";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { suite, test } from "../scripts/run-tests.js";
import { createDynamoMetaStores } from "../src/index.js";

suite("playlist revision transaction");
const date = "2026-12-29";
function fixture() {
  const candidate = { id: "candidate", title: "Revised", date, status: "derrick_pending", revises: "original",
    songs: [{ provider: "beatsaver", mapId: "4b4" }], checks: [{ by: "reviewer", passed: true }],
    log: [{ by: "reviewer", to: "approved", evidence: "E2E passed" }], themeId: "aero" };
  const original = { id: "original", title: "Original", date, status: "scheduled", songs: [], log: [{ to: "scheduled" }] };
  return { candidate, original, date,
    scheduled: { ...candidate, status: "scheduled", log: [...candidate.log, { by: "derrick", from: "derrick_pending", to: "scheduled", reason: "Reviewed" }] },
    archived: { ...original, status: "archived", replacedBy: candidate.id, log: [...original.log, { by: "derrick", from: "scheduled", to: "archived", reason: "Reviewed" }] } };
}
function harness(change, error) {
  const rows = new Map([
    [`playlist#candidate`, { ...structuredClone(change.candidate), pk: "playlist#candidate", unrelated: { retained: true } }],
    [`playlist#original`, { ...structuredClone(change.original), pk: "playlist#original", unrelated: "keep" }],
    [`daily#${date}`, { pk: `daily#${date}`, playlistId: "original", unrelated: 42 }],
  ]);
  const calls = [];
  const doc = { async send(command) {
    calls.push(command);
    assert.ok(command instanceof TransactWriteCommand, "never issue sequential commands");
    const items = command.input.TransactItems;
    assert.equal(items.length, 3);
    assert.ok(items.every((item) => Object.keys(item).join() === "Update"));
    if (error) throw error;
    // Evaluate only this adapter's condition grammar at the mocked AWS boundary.
    // Stage nothing until every condition passes, matching the transaction contract.
    for (const { Update: u } of items) {
      assert.equal(u.TableName, "aerobeat-meta");
      const row = rows.get(u.Key.pk), names = u.ExpressionAttributeNames, values = u.ExpressionAttributeValues;
      for (const condition of u.ConditionExpression.split(" AND ")) {
        const [, exists, attr] = condition.match(/^(attribute_exists|attribute_not_exists)\((#\w+)\)$/) ?? [];
        const [, name, value] = condition.match(/^(#\w+) = (:\w+)$/) ?? [];
        const ok = exists ? (exists === "attribute_exists" ? row?.[names[attr]] !== undefined : row?.[names[attr]] === undefined)
          : name && isDeepStrictEqual(row?.[names[name]], values[value]);
        if (!ok) throw Object.assign(new Error("conditional snapshot mismatch"), { name: "TransactionCanceledException", CancellationReasons: [{ Code: "ConditionalCheckFailed" }] });
      }
    }
    for (const { Update: u } of items) {
      const row = rows.get(u.Key.pk), v = u.ExpressionAttributeValues;
      if (u.Key.pk.startsWith("playlist#")) {
        assert.equal(u.UpdateExpression, "SET #status = :status, #log = list_append(#log, :append)" + (u.Key.pk === "playlist#original" ? ", #replacedBy = :replacedBy" : ""));
        row.status = v[":status"]; row.log.push(...structuredClone(v[":append"]));
        if (v[":replacedBy"]) row.replacedBy = v[":replacedBy"];
      } else {
        assert.equal(u.UpdateExpression, "SET #playlistId = :candidate");
        row.playlistId = v[":candidate"];
      }
    }
  } };
  const { playlistStore } = createDynamoMetaStores({ table: "aerobeat-meta", doc: /** @type {any} */ (doc) });
  return { rows, calls, store: playlistStore };
}

test("real AWS SDK serializes one native TransactWriteItems request without network", async () => {
  const requests = [];
  const client = new DynamoDBClient({ region: "us-east-1", credentials: { accessKeyId: "test", secretAccessKey: "test" },
    requestHandler: { async handle(request) {
      requests.push(request);
      return { response: { statusCode: 200, headers: {}, body: Readable.from(["{}"]) } };
    } } });
  try {
    const doc = DynamoDBDocumentClient.from(client);
    await createDynamoMetaStores({ table: "aerobeat-meta", doc }).playlistStore.atomicReplace(fixture());
    assert.equal(requests.length, 1);
    assert.equal(requests[0].headers["x-amz-target"], "DynamoDB_20120810.TransactWriteItems");
    const payload = JSON.parse(new TextDecoder().decode(requests[0].body));
    assert.equal(payload.TransactItems.length, 3);
    assert.deepEqual(payload.TransactItems[0].Update.Key, { pk: { S: "playlist#candidate" } });
    assert.deepEqual(payload.TransactItems[0].Update.ExpressionAttributeValues[":status"], { S: "scheduled" });
    assert.equal(payload.TransactItems[0].Update.ExpressionAttributeValues[":append"].L.length, 1);
    assert.deepEqual(payload.TransactItems[2].Update.ExpressionAttributeValues[":original"], { S: "original" });
  } finally { client.destroy(); }
});

test("one native transaction narrowly schedules, archives and repoints existing rows", async () => {
  const change = fixture(), h = harness(change);
  await h.store.atomicReplace(change);
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.calls[0].input.TransactItems.map((i) => i.Update.Key.pk), ["playlist#candidate", "playlist#original", `daily#${date}`]);
  assert.deepEqual(h.rows.get("playlist#candidate"), { ...change.scheduled, pk: "playlist#candidate", unrelated: { retained: true } });
  assert.deepEqual(h.rows.get("playlist#original"), { ...change.archived, pk: "playlist#original", unrelated: "keep" });
  assert.deepEqual(h.rows.get(`daily#${date}`), { pk: `daily#${date}`, playlistId: "candidate", unrelated: 42 });
});

for (const [label, key, mutate] of [
  ["calendar owner", `daily#${date}`, (p) => { p.playlistId = "other"; }],
  ["candidate status", "playlist#candidate", (p) => { p.status = "changes_requested"; }],
  ["candidate date", "playlist#candidate", (p) => { p.date = "2026-12-30"; }],
  ["candidate association", "playlist#candidate", (p) => { p.revises = "other"; }],
  ["candidate songs", "playlist#candidate", (p) => { p.songs.push({ provider: "beatsaver", mapId: "80b" }); }],
  ["candidate checks", "playlist#candidate", (p) => { p.checks.push({ by: "reviewer", passed: false }); }],
  ["candidate audit", "playlist#candidate", (p) => { p.log.push({ reason: "concurrent review" }); }],
  ["candidate metadata", "playlist#candidate", (p) => { p.title = "Changed"; }],
  ["previously absent candidate field", "playlist#candidate", (p) => { p.replacedBy = "other"; }],
  ["original status", "playlist#original", (p) => { p.status = "removed"; }],
  ["original date", "playlist#original", (p) => { p.date = "2026-12-30"; }],
  ["original audit", "playlist#original", (p) => { p.log.push({ reason: "concurrent action" }); }],
  ["previously absent original checks", "playlist#original", (p) => { p.checks = [{ passed: false }]; }],
]) test(`${label} race rejects with no partial writes or fallback`, async () => {
  const change = fixture(), h = harness(change);
  mutate(h.rows.get(key));
  const before = structuredClone(h.rows);
  await assert.rejects(h.store.atomicReplace(change), { code: "invalid_request" });
  assert.deepEqual(h.rows, before);
  assert.equal(h.calls.length, 1);
});

for (const key of ["playlist#candidate", "playlist#original", `daily#${date}`]) test(`missing ${key} is never created`, async () => {
  const change = fixture(), h = harness(change);
  h.rows.delete(key);
  const before = structuredClone(h.rows);
  await assert.rejects(h.store.atomicReplace(change), { code: "invalid_request" });
  assert.deepEqual(h.rows, before);
  assert.equal(h.calls.length, 1);
});

test("unrelated concurrent attributes survive the narrow update", async () => {
  const change = fixture(), h = harness(change);
  h.rows.get("playlist#candidate").unrelated = { newlyAdded: true };
  await h.store.atomicReplace(change);
  assert.deepEqual(h.rows.get("playlist#candidate").unrelated, { newlyAdded: true });
});

test("nonconditional AWS errors propagate without retries or fallback", async () => {
  for (const name of ["AccessDeniedException", "TransactionCanceledException"]) {
    const error = Object.assign(new Error("AWS failure"), { name }), change = fixture(), h = harness(change, error);
    const before = structuredClone(h.rows);
    await assert.rejects(h.store.atomicReplace(change), (e) => e === error);
    assert.deepEqual(h.rows, before);
    assert.equal(h.calls.length, 1);
  }
});

test("invalid transition copies or rewritten audit fail before AWS", async () => {
  for (const mutate of [
    (c) => { c.candidate.status = "approved"; },
    (c) => { c.scheduled.date = "2026-12-30"; },
    (c) => { c.archived.replacedBy = "other"; },
    (c) => { c.scheduled.log[0] = { to: "forged" }; },
    (c) => { c.archived.log = []; },
  ]) {
    const change = fixture(), h = harness(change);
    mutate(change);
    await assert.rejects(h.store.atomicReplace(change), { code: "invalid_request" });
    assert.equal(h.calls.length, 0);
  }
});
