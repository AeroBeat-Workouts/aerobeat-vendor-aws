// @ts-check
// Workout history removal (aerobeat-web-ui-bfbg.50): exact per-athlete event keys, removed-run
// tombstones and leaderboard finish rows (offline transport, no emulator).
import assert from "node:assert/strict";
import { DeleteCommand, GetCommand, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { suite, test } from "../scripts/run-tests.js";
import { createDynamoActivityStore, createDynamoSocialStore } from "../src/index.js";

/** Minimal in-memory DocumentClient for Get/Put/Delete/Query on pk (+ optional begins_with). */
function fakeDoc(hash = "pk") {
  const rows = new Map(), calls = /** @type {any[]} */ ([]);
  const id = (/** @type {any} */ k) => JSON.stringify([k[hash], k.sk]);
  return { rows, calls, doc: { send: async (/** @type {any} */ c) => {
    calls.push(c);
    if (c instanceof PutCommand) { rows.set(id(c.input.Item), c.input.Item); return {}; }
    if (c instanceof GetCommand) return { Item: rows.get(id(c.input.Key)) };
    if (c instanceof DeleteCommand) { rows.delete(id(c.input.Key)); return {}; }
    if (c instanceof QueryCommand) {
      const v = c.input.ExpressionAttributeValues, pk = v[":p"] ?? v[":a"], prefix = v[":s"] ?? "";
      return { Items: [...rows.values()].filter(i => i[hash] === pk && String(i.sk).startsWith(prefix)) };
    }
    throw new Error(`unexpected ${c.constructor.name}`);
  } } };
}

suite("Dynamo workout-history removal (offline transport)");
test("removeEvents deletes exactly the athlete's event keys, one DeleteItem each", async () => {
  const { calls, doc } = fakeDoc("athleteId");
  const store = createDynamoActivityStore({ table: "synthetic-activity", meta: "synthetic-meta", doc });
  const ids = Array.from({ length: 27 }, (_, i) => `2026-12-01T00:00:${String(i).padStart(2, "0")}.000Z#x`);
  await store.removeEvents("a", ids);
  assert.ok(calls.every(c => c instanceof DeleteCommand && c.input.TableName === "synthetic-activity"), "the API role allows DeleteItem, not BatchWriteItem");
  assert.deepEqual(calls.map(c => c.input.Key), ids.map(sk => ({ athleteId: "a", sk })));
  calls.length = 0;
  await store.removeEvents("a", []);
  assert.equal(calls.length, 0);
});

test("a removed-run tombstone lives in the athlete's partition before every dated event", async () => {
  const { rows, doc } = fakeDoc("athleteId");
  const store = createDynamoActivityStore({ table: "act", meta: "m", doc });
  assert.equal(await store.isRunForgotten("a", "run-1"), false);
  await store.forgetRunId("a", "run-1");
  assert.equal(await store.isRunForgotten("a", "run-1"), true);
  assert.equal(await store.isRunForgotten("b", "run-1"), false, "per athlete");
  assert.equal(await store.isRunForgotten("a", "run-2"), false, "per run");
  const [item] = rows.values();
  assert.equal(item.sk, "!deleted-run#run-1");
  assert.ok(item.sk < "0" && item.sk < "2000", "dated reads (sk >= '0' / '2000') never return it");
  assert.equal((await store.recent("a", "0")).length, 0);
});

test("finish rows keep what the run wrote; listFinishes/removeFinish touch only that athlete's rows", async () => {
  const { rows, doc } = fakeDoc();
  const social = createDynamoSocialStore({ table: "social", doc: /** @type {any} */ ({ send: async (/** @type {any} */ c) => {
    // recordSong/recordGlobal commit through TransactWrite: apply its puts unconditionally here.
    if (c.constructor.name === "TransactWriteCommand") { for (const t of c.input.TransactItems) rows.set(JSON.stringify([t.Put.Item.pk, t.Put.Item.sk]), t.Put.Item); return {}; }
    return doc.send(c);
  } }) });
  await social.recordSong("song#570", "a", "s1", 40, "2026-12-01T00:00:00.000Z", "e", { grade: "A" });
  await social.recordGlobal("global#daily#flow#auto#beatsaver", "a", "p1", 90, "e");
  await social.recordGlobal("global#daily#flow#auto#beatsaver", "b", "p1", 70, "e");
  rows.set(JSON.stringify(["song-finish#a", "old"]), { pk: "song-finish#a", sk: "old" }); // written before bfbg.50
  assert.deepEqual((await social.listFinishes("song", "a")).sort((x, y) => x.completionId.localeCompare(y.completionId)), [
    { completionId: "old" },
    { board: "song#570", points: 40, achievedAt: "2026-12-01T00:00:00.000Z", epoch: "e", grade: "A", completionId: "s1" },
  ]);
  assert.deepEqual(await social.listFinishes("global", "a"), [{ board: "global#daily#flow#auto#beatsaver", points: 90, epoch: "e", completionId: "p1" }]);
  await social.removeFinish("global", "a", "p1");
  assert.deepEqual(await social.listFinishes("global", "a"), []);
  assert.equal((await social.listFinishes("global", "b")).length, 1, "another athlete's same run id stays");
});
