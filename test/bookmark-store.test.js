// @ts-check
// Account bookmarks (aerobeat-web-ui-8ok2) over the real Dynamo social adapter (offline transport):
// one bookmarks#<athleteId> partition, sk b#<id>, and only GetItem/PutItem/DeleteItem/Query —
// the API role has no BatchWriteItem, so a merge writes rows one by one.
import assert from "node:assert/strict";
import { DeleteCommand, GetCommand, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { suite, test } from "../scripts/run-tests.js";
import { createDynamoSocialStore } from "../src/index.js";
import { createBookmarks } from "../../aerobeat-bsgen-service/src/domain/bookmarks.js";

function fakeDoc() {
  const rows = new Map(), calls = /** @type {any[]} */ ([]);
  const id = (/** @type {any} */ k) => JSON.stringify([k.pk, k.sk]);
  return { rows, calls, doc: { send: async (/** @type {any} */ c) => {
    calls.push(c);
    if (c instanceof PutCommand) { rows.set(id(c.input.Item), c.input.Item); return {}; }
    if (c instanceof GetCommand) return { Item: rows.get(id(c.input.Key)) };
    if (c instanceof DeleteCommand) { rows.delete(id(c.input.Key)); return {}; }
    if (c instanceof QueryCommand) {
      const v = c.input.ExpressionAttributeValues;
      return { Items: [...rows.values()].filter(i => i.pk === v[":p"] && String(i.sk).startsWith(v[":s"] ?? "")) };
    }
    throw new Error(`unexpected ${c.constructor.name}`);
  } } };
}

suite("Dynamo account bookmarks (offline transport)");
test("bookmarks live in one per-athlete partition and use only Get/Put/Delete/Query", async () => {
  const { rows, calls, doc } = fakeDoc();
  const bookmarks = createBookmarks({ social: createDynamoSocialStore({ table: "synthetic-social", doc: /** @type {any} */ (doc) }), now: () => Date.parse("2026-12-29T12:00:00.000Z") });
  await bookmarks.add("a", "beatsaver:1A", { song: { name: "Song" } });
  await bookmarks.add("a", "beatsaver:1a", {});
  const merged = await bookmarks.merge("a", { items: [{ id: "daily-1" }, { id: "beatsaver:2b" }, { id: "beatsaver:1a" }] });
  await bookmarks.add("b", "daily-1", {});
  assert.deepEqual(merged.items.map(i => i.id).sort(), ["beatsaver:1a", "beatsaver:2b", "daily-1"]);
  assert.deepEqual([...rows.values()].map(r => [r.pk, r.sk]).sort(), [
    ["bookmarks#a", "b#beatsaver:1a"], ["bookmarks#a", "b#beatsaver:2b"], ["bookmarks#a", "b#daily-1"], ["bookmarks#b", "b#daily-1"]]);
  assert.equal(rows.get(JSON.stringify(["bookmarks#a", "b#beatsaver:1a"])).d.song.name, "Song");
  assert.ok(calls.every(c => [GetCommand, PutCommand, DeleteCommand, QueryCommand].some(k => c instanceof k)), "no BatchWriteItem or Scan");
  assert.ok(calls.every(c => c.input.TableName === "synthetic-social"));
  for (const q of calls.filter(c => c instanceof QueryCommand)) assert.match(q.input.ExpressionAttributeValues[":p"], /^bookmarks#[ab]$/);
  await bookmarks.remove("a", "beatsaver:2B");
  await bookmarks.forget("a");
  assert.deepEqual([...rows.values()].map(r => [r.pk, r.sk]), [["bookmarks#b", "b#daily-1"]], "deletion clears only A's partition");
});
