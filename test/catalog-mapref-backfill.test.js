import assert from "node:assert/strict";
import { suite, test } from "../scripts/run-tests.js";
import { backfillCanonicalMapRef } from "../ops/backfill-canonical-mapref.mjs";

suite("Canonical catalog mapRef metadata backfill (offline injected SDK)");
const legacy = (extra = {}) => ({ chartKey: "historical-chart-key", provider: "beatsaver", mapId: "aB12Cd", inputDigest: "archive-digest", mapRef: "beatsaver#aB12Cd", blob: { key: "untouched.zip", bytes: 17 }, recipe: { seed: 42 }, ...extra });
const conflict = () => Object.assign(new Error("concurrent edit"), { name: "ConditionalCheckFailedException" });

// Evaluate only the conditions actually emitted, so removing any guard breaks its
// race regression. This fake sends no HTTP and does not claim live Dynamo proof.
function matches(input, row) {
  const names = input.ExpressionAttributeNames, values = input.ExpressionAttributeValues;
  return input.ConditionExpression.split(" AND ").every((clause) => {
    let match = /^attribute_exists\((#\w+)\)$/.exec(clause);
    if (match) return row?.[names[match[1]]] !== undefined;
    match = /^attribute_not_exists\((#\w+)\)$/.exec(clause);
    if (match) return row?.[names[match[1]]] === undefined;
    match = /^(#\w+) = (:\w+)$/.exec(clause);
    assert.ok(match, `unexpected condition: ${clause}`);
    return row?.[names[match[1]]] !== undefined && JSON.stringify(row[names[match[1]]]) === JSON.stringify(values[match[2]]);
  });
}
function fixture(records, { beforeUpdate, pages } = {}) {
  const rows = new Map(records.map((row) => [row.chartKey, structuredClone(row)]));
  const commands = [];
  let pageIndex = 0;
  const doc = { async send(command) {
    commands.push(command);
    const input = command.input;
    if (command.constructor.name === "ScanCommand") {
      return structuredClone(pages ? pages[pageIndex++] : { Items: [...rows.values()] });
    }
    assert.equal(command.constructor.name, "UpdateCommand");
    assert.equal(input.UpdateExpression, "SET #ref = :canonical");
    assert.deepEqual(Object.keys(input.Key), ["chartKey"]);
    beforeUpdate?.(rows, input);
    const row = rows.get(input.Key.chartKey);
    if (!matches(input, row)) throw conflict();
    row.mapRef = input.ExpressionAttributeValues[":canonical"];
    return {};
  } };
  return { rows, commands, doc };
}
const run = (f, options = {}) => backfillCanonicalMapRef({ table: "synthetic-catalog", doc: f.doc, ...options });

test("default dry scan reports candidates, skips canonical and malformed rows without writes", async () => {
  const records = [legacy(), legacy({ chartKey: "done", mapRef: "beatsaver#ab12cd" }), { chartKey: "bad" }];
  const f = fixture(records);
  const result = await run(f);
  assert.deepEqual(result, { dryRun: true, counts: { pages: 1, scanned: 3, candidates: 1, alreadyCanonical: 1, skipped: 1, updated: 0, conflicts: 0 }, nextCursor: null });
  assert.equal(f.commands.length, 1);
  assert.deepEqual([...f.rows.values()], records);
  const scan = f.commands[0].input;
  assert.equal(scan.Limit, 100);
  assert.equal(scan.ConsistentRead, true);
  assert.equal(scan.TableName, "synthetic-catalog");
  assert.equal(scan.ProjectionExpression, "#key, #provider, #id, #digest, #ref");
});

test("explicit apply SETs only canonical mapRef, preserves historical identity and all payload fields", async () => {
  const record = legacy(), f = fixture([record]);
  const result = await run(f, { dryRun: false });
  assert.equal(result.counts.updated, 1);
  assert.deepEqual(f.rows.get(record.chartKey), { ...record, mapRef: "beatsaver#ab12cd" });
  const update = f.commands[1].input;
  assert.equal(update.ConditionExpression, "attribute_exists(#key) AND #provider = :provider AND #id = :id AND #digest = :digest AND #ref = :previousRef");
  assert.equal(update.ExpressionAttributeValues[":id"], "aB12Cd");
  assert.equal((await run(f, { dryRun: false })).counts.alreadyCanonical, 1);
  assert.equal(f.commands.filter((c) => c.constructor.name === "UpdateCommand").length, 1);
});

test("other providers and nonhex BeatSaver IDs retain their exact case", async () => {
  const records = [legacy({ chartKey: "yt", provider: "youtube", mapId: "AbCd-XyZ", mapRef: "old" }), legacy({ chartKey: "up", provider: "upload", mapId: "Owner/TrackABC", mapRef: "old" }), legacy({ chartKey: "nonhex", mapId: "Legacy-MAP", mapRef: "old" })];
  const f = fixture(records);
  assert.equal((await run(f, { dryRun: false })).counts.updated, 3);
  for (const record of records) assert.deepEqual(f.rows.get(record.chartKey), { ...record, mapRef: `${record.provider}#${record.mapId}` });
});

test("bounded scan resumes after empty page using exact returned cursor", async () => {
  const cursor = { chartKey: "page-one" }, next = { chartKey: "page-two" };
  const f = fixture([], { pages: [{ Items: [], LastEvaluatedKey: cursor }, { Items: [legacy()], LastEvaluatedKey: next }, { Items: [], LastEvaluatedKey: {} }] });
  const first = await run(f, { pageSize: 7 });
  assert.deepEqual(first.nextCursor, cursor);
  assert.equal(first.counts.pages, 1);
  const second = await run(f, { cursor: first.nextCursor, pageSize: 7, maxPages: 2 });
  assert.equal(second.counts.pages, 2);
  assert.equal(second.counts.candidates, 1);
  assert.equal(second.nextCursor, null);
  assert.deepEqual(f.commands[1].input.ExclusiveStartKey, cursor);
  assert.deepEqual(f.commands[2].input.ExclusiveStartKey, next);
  assert.ok(f.commands.every((c) => c.input.Limit === 7));
});

for (const field of ["provider", "mapId", "inputDigest", "mapRef"]) {
  test(`concurrent ${field} change conflicts and is not overwritten`, async () => {
    const f = fixture([legacy()], { beforeUpdate(rows, input) { rows.get(input.Key.chartKey)[field] = "concurrent-value"; } });
    const result = await run(f, { dryRun: false });
    assert.equal(result.counts.conflicts, 1);
    assert.equal(result.counts.updated, 0);
    assert.equal(f.rows.get("historical-chart-key")[field], "concurrent-value");
    if (field !== "mapRef") assert.equal(f.rows.get("historical-chart-key").mapRef, "beatsaver#aB12Cd");
  });
}

test("deleted chart is never recreated", async () => {
  const f = fixture([legacy()], { beforeUpdate(rows, input) { rows.delete(input.Key.chartKey); } });
  assert.equal((await run(f, { dryRun: false })).counts.conflicts, 1);
  assert.equal(f.rows.size, 0);
});

test("absent digest/mapRef use absence guards and allow only unchanged snapshots", async () => {
  const record = legacy(); delete record.inputDigest; delete record.mapRef;
  const f = fixture([record]);
  assert.equal((await run(f, { dryRun: false })).counts.updated, 1);
  const input = f.commands[1].input;
  assert.ok(input.ConditionExpression.includes("attribute_not_exists(#digest)"));
  assert.ok(input.ConditionExpression.includes("attribute_not_exists(#ref)"));
  for (const field of ["inputDigest", "mapRef"]) {
    const raced = fixture([record], { beforeUpdate(rows, update) { rows.get(update.Key.chartKey)[field] = "new"; } });
    assert.equal((await run(raced, { dryRun: false })).counts.conflicts, 1);
  }
});

test("provider errors propagate, not reported as successful migration", async () => {
  const f = fixture([legacy()], { beforeUpdate() { throw new Error("offline-write"); } });
  await assert.rejects(run(f, { dryRun: false }), /offline-write/);
  await assert.rejects(backfillCanonicalMapRef({ table: "synthetic", doc: { send: async () => { throw new Error("offline-scan"); } } }), /offline-scan/);
});

test("bounds, dry flag and cursor are validated before any SDK call", async () => {
  const f = fixture([]);
  for (const options of [{ maxPages: 0 }, { maxPages: 1001 }, { maxPages: 1.1 }, { pageSize: 0 }, { pageSize: 1001 }, { dryRun: "false" }, { cursor: {} }, { cursor: { chartKey: "" } }, { cursor: { chartKey: "x", extra: "y" } }, { cursor: "opaque" }, { table: "" }, { doc: {} }]) {
    await assert.rejects(run(f, options));
  }
  assert.equal(f.commands.length, 0);
});
