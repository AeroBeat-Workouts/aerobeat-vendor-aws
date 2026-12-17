// @ts-check
import assert from "node:assert/strict";
import { GetCommand, PutCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { suite, test } from "../scripts/run-tests.js";
import { createDynamoSocialStore } from "../src/index.js";

suite("Atomic Dynamo handle saves");
const table = "synthetic-social";
const profile = { pk: "ath#a", sk: "profile" };
const age = { ageBand: "adult" };
const first = { ...age, handle: "Nova", number: "0034", handleChangedAt: "2026-11-01T00:00:00.000Z" };
const renamed = { ...age, handle: "Moon", number: "5678", handleChangedAt: "2026-12-17T00:00:00.000Z" };

test("profile replacement checks the full snapshot, creation checks absence, fixtures are unconditional", async () => {
  const calls = [];
  const doc = { async send(cmd) { assert.ok(cmd instanceof PutCommand); calls.push(cmd.input); } };
  const store = createDynamoSocialStore({ table, doc: /** @type {any} */ (doc) });
  const disabled = { ...first, enabled: false };
  assert.equal(await store.putProfile("a", disabled, first), true);
  assert.equal(await store.putProfile("a", age, null), true);
  assert.equal(await store.putProfile("a", first), true);
  assert.deepEqual(calls, [
    { TableName: table, Item: { ...profile, p: disabled }, ConditionExpression: "p = :expected", ExpressionAttributeValues: { ":expected": first } },
    { TableName: table, Item: { ...profile, p: age }, ConditionExpression: "attribute_not_exists(pk)" },
    { TableName: table, Item: { ...profile, p: first } },
  ]);
});

test("stale settings writes return false without retrying; other errors propagate", async () => {
  let calls = 0;
  const conflict = Object.assign(new Error(), { name: "ConditionalCheckFailedException" });
  const failure = new Error("unavailable");
  const doc = { async send() { throw ++calls === 1 ? conflict : failure; } };
  const store = createDynamoSocialStore({ table, doc: /** @type {any} */ (doc) });
  assert.equal(await store.putProfile("a", { ...first, enabled: false }, first), false);
  assert.equal(calls, 1);
  await assert.rejects(store.putProfile("a", age, null), failure);
});

const baseKey = { pk: "name#nova", sk: "key" };
const sentinel = { ...baseKey, legacyReserved: true };
async function capture(cur, next, baseItem = undefined) {
  const calls = [];
  const doc = { async send(cmd) {
    if (cmd instanceof GetCommand) {
      assert.ok(cur?.handle);
      assert.deepEqual(cmd.input, { TableName: table, Key: baseKey, ConsistentRead: true });
      return { Item: baseItem };
    }
    assert.ok(cmd instanceof TransactWriteCommand);
    calls.push(cmd.input.TransactItems);
  } };
  const store = createDynamoSocialStore({ table, doc: /** @type {any} */ (doc) });
  assert.equal(await store.saveHandle("a", cur, next), "saved");
  assert.equal(calls.length, 1);
  return calls[0];
}

function checkRelease(items) {
  assert.deepEqual(items.map(i => i.Delete.Key), ["name#nova", "handle#nova#0034"].map(pk => ({ pk, sk: "key" })));
  for (const { Delete: op } of items) {
    assert.equal(op.TableName, table);
    assert.equal(op.ConditionExpression, "attribute_not_exists(pk) OR athleteId = :owner");
    assert.deepEqual(op.ExpressionAttributeValues, { ":owner": "a" });
  }
}

test("creation reserves both unique keys alongside an absent profile", async () => {
  const [p, ...keys] = await capture(null, first);
  assert.deepEqual(p.Put, { TableName: table, Item: { ...profile, p: first }, ConditionExpression: "attribute_not_exists(pk)" });
  assert.deepEqual(keys.map(i => i.Put), ["name#nova", "handle#nova#0034"].map(pk => ({
    TableName: table, Item: { pk, sk: "key", athleteId: "a" }, ConditionExpression: "attribute_not_exists(pk)",
  })));
});

test("rename compares the whole profile and conditionally releases both old keys", async () => {
  const [p, base, numbered, ...released] = await capture(first, renamed);
  assert.deepEqual(p.Put, { TableName: table, Item: { ...profile, p: renamed }, ConditionExpression: "p = :cur", ExpressionAttributeValues: { ":cur": first } });
  assert.equal(base.Put.Item.pk, "name#moon");
  assert.equal(numbered.Put.Item.pk, "handle#moon#5678");
  checkRelease(released);
});

test("case change writes each retained key once and guards ownership", async () => {
  const [p, ...keys] = await capture(first, { ...first, handle: "NOVA" });
  assert.equal(p.Put.Item.p.handle, "NOVA");
  assert.deepEqual(keys.map(i => i.Put.Item.pk), ["name#nova", "handle#nova#0034"]);
  for (const { Put: op } of keys) {
    assert.equal(op.ConditionExpression, "attribute_not_exists(pk) OR athleteId = :owner");
    assert.deepEqual(op.ExpressionAttributeValues, { ":owner": "a" });
  }
});

test("clear retains age while null deletes the profile, both releasing owned keys", async () => {
  const [kept, ...released] = await capture(first, age);
  assert.deepEqual(kept.Put.Item, { ...profile, p: age });
  checkRelease(released);
  const [removed, ...deleted] = await capture(first, null);
  assert.deepEqual(removed.Delete, { TableName: table, Key: profile, ConditionExpression: "p = :cur", ExpressionAttributeValues: { ":cur": first } });
  checkRelease(deleted);
});

test("shared legacy base stays reserved on unchanged, case-only, rename, clear and delete", async () => {
  for (const next of [first, { ...first, handle: "NOVA" }, renamed, age, null]) {
    const ordinary = await capture(first, next);
    const shared = await capture(first, next, sentinel);
    assert.deepEqual(shared.pop(), { Update: {
      TableName: table, Key: baseKey, UpdateExpression: "SET legacyReserved = :yes",
      ConditionExpression: "legacyReserved = :yes AND attribute_not_exists(athleteId)",
      ExpressionAttributeValues: { ":yes": true },
    } });
    assert.deepEqual(shared, ordinary.filter(i => (i.Put?.Item ?? i.Delete.Key).pk !== baseKey.pk));
  }
});

test("reserved base rejects new claims; changed sentinel invalidates a case-only save", async () => {
  const doc = { async send(cmd) {
    if (cmd instanceof GetCommand) return { Item: sentinel };
    const items = cmd.input.TransactItems;
    const index = items.findIndex(i => (i.Put?.Item ?? i.Update?.Key)?.pk === sentinel.pk);
    assert.ok(index > 0);
    if (items[index].Put) assert.equal(items[index].Put.ConditionExpression, "attribute_not_exists(pk)");
    throw Object.assign(new Error("cancelled"), {
      name: "TransactionCanceledException",
      CancellationReasons: items.map((_, i) => ({ Code: i === index ? "ConditionalCheckFailed" : "None" })),
    });
  } };
  const store = createDynamoSocialStore({ table, doc: /** @type {any} */ (doc) });
  assert.equal(await store.saveHandle("b", null, first), "taken");
  assert.equal(await store.saveHandle("a", first, { ...first, handle: "NOVA" }), "stale");
});

test("only failed reservations mean taken; stale writes and provider failures are distinct", async () => {
  async function cancel(index, code = "ConditionalCheckFailed") {
    const doc = { async send(cmd) {
      if (cmd instanceof GetCommand) return {};
      throw Object.assign(new Error("cancelled"), {
      name: "TransactionCanceledException", CancellationReasons: Array.from({ length: 5 }, (_, i) => ({ Code: i === index ? code : "None" })),
    }); } };
    return createDynamoSocialStore({ table, doc: /** @type {any} */ (doc) }).saveHandle("a", first, renamed);
  }
  for (const i of [1, 2]) assert.equal(await cancel(i), "taken");
  for (const i of [0, 3, 4]) assert.equal(await cancel(i), "stale");
  assert.equal(await cancel(1, "TransactionConflict"), "stale");
  await assert.rejects(cancel(1, "ValidationError"), /cancelled/);
});
