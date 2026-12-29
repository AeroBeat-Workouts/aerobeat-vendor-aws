// @ts-check
// Workout history removal (aerobeat-web-ui-bfbg.50): exact per-athlete event keys only.
import assert from "node:assert/strict";
import { suite, test } from "../scripts/run-tests.js";
import { createDynamoActivityStore } from "../src/index.js";

suite("Dynamo activity removeEvents (offline transport)");
test("deletes exactly the athlete's event keys in batches of 25 and retries unprocessed items", async () => {
  const calls = []; let unprocessedOnce = true;
  const doc = { send: async (/** @type {any} */ c) => {
    calls.push(c);
    const items = c.input.RequestItems["synthetic-activity"];
    if (unprocessedOnce && items.length === 25) { unprocessedOnce = false; return { UnprocessedItems: { "synthetic-activity": items.slice(0, 2) } }; }
    return { UnprocessedItems: {} };
  } };
  const store = createDynamoActivityStore({ table: "synthetic-activity", meta: "synthetic-meta", doc });
  const ids = Array.from({ length: 27 }, (_, i) => `2026-12-01T00:00:${String(i).padStart(2, "0")}.000Z#x`);
  await store.removeEvents("a", ids);
  assert.ok(calls.every(c => c.constructor.name === "BatchWriteCommand"));
  assert.deepEqual(calls.map(c => c.input.RequestItems["synthetic-activity"].length), [25, 2, 2], "first batch, its 2 unprocessed retries, then the rest");
  const keys = calls.flatMap(c => c.input.RequestItems["synthetic-activity"].map((/** @type {any} */ r) => r.DeleteRequest.Key));
  assert.ok(keys.every(k => k.athleteId === "a" && ids.includes(k.sk) && Object.keys(k).length === 2));
  assert.deepEqual(new Set(keys.map(k => k.sk)), new Set(ids));
});
test("no ids sends nothing; persistent unprocessed items fail loudly", async () => {
  let sends = 0;
  const store = createDynamoActivityStore({ table: "t", meta: "m", doc: { send: async (/** @type {any} */ c) => { sends++; return { UnprocessedItems: c.input.RequestItems }; } } });
  await store.removeEvents("a", []);
  assert.equal(sends, 0);
  await assert.rejects(() => store.removeEvents("a", ["x"]), /unprocessed/);
  assert.equal(sends, 5);
});
