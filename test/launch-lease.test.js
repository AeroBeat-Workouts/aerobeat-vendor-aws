// @ts-check
import assert from "node:assert/strict";
import { PutCommand, DeleteCommand } from "@aws-sdk/lib-dynamodb";
import { suite, test } from "../scripts/run-tests.js";
import { createDynamoLaunchLease } from "../src/launch-lease.js";

const table = "synthetic-meta";
const pk = "worker-launch#aerobeat";
const conflict = () => Object.assign(new Error("condition failed"), { name: "ConditionalCheckFailedException" });

// Accept real SDK commands only, assert their conditional contract, then apply
// each write atomically as DynamoDB does. No real AWS transport is used.
function fakeDocumentClient() {
  /** @type {{pk: string, owner: string, expiresAt: number} | undefined} */
  let item;
  const commands = [];
  const doc = { async send(command) {
    commands.push(command);
    const input = command.input;
    assert.equal(input.TableName, table);
    if (command instanceof PutCommand) {
      assert.equal(input.ConditionExpression, "attribute_not_exists(pk) OR expiresAt <= :now");
      assert.deepEqual(Object.keys(input.Item).sort(), ["expiresAt", "owner", "pk"]);
      assert.equal(input.Item.pk, pk);
      assert.deepEqual(Object.keys(input.ExpressionAttributeValues), [":now"]);
      if (item && !(item.expiresAt <= input.ExpressionAttributeValues[":now"])) throw conflict();
      item = { ...input.Item };
    } else {
      assert.ok(command instanceof DeleteCommand, "only conditional Put/Delete commands are allowed");
      assert.deepEqual(input.Key, { pk });
      assert.equal(input.ConditionExpression, "#owner = :owner");
      assert.deepEqual(input.ExpressionAttributeNames, { "#owner": "owner" });
      assert.deepEqual(Object.keys(input.ExpressionAttributeValues), [":owner"]);
      if (!item || item.owner !== input.ExpressionAttributeValues[":owner"]) throw conflict();
      item = undefined;
    }
    return {};
  } };
  return { doc, commands, current: () => item };
}

suite("Dynamo worker launch lease");
test("acquire stores the owner and expiry and cannot overwrite an active lease", async () => {
  const fake = fakeDocumentClient();
  const lease = createDynamoLaunchLease({ table, doc: /** @type {any} */ (fake.doc) });
  assert.equal(await lease.acquire("first", 1300, 1000), true);
  assert.deepEqual(fake.current(), { pk, owner: "first", expiresAt: 1300 });
  assert.equal(await lease.acquire("second", 1400, 1299), false);
  assert.equal(await lease.acquire("first", 1400, 1299), false);
  assert.deepEqual(fake.current(), { pk, owner: "first", expiresAt: 1300 });
  assert.equal(fake.commands.length, 3);
});

test("concurrent independent adapters sharing the table admit exactly one owner", async () => {
  const fake = fakeDocumentClient();
  const leases = Array.from({ length: 6 }, () => createDynamoLaunchLease({ table, doc: /** @type {any} */ (fake.doc) }));
  const acquired = await Promise.all(leases.map((lease, i) => lease.acquire(`owner-${i}`, 1300, 1000)));
  assert.equal(acquired.filter(Boolean).length, 1);
  assert.equal(fake.current()?.owner, `owner-${acquired.indexOf(true)}`);
  assert.equal(fake.commands.length, 6);
});

test("expiry allows replacement at the exact boundary without TTL deletion", async () => {
  const fake = fakeDocumentClient();
  const lease = createDynamoLaunchLease({ table, doc: /** @type {any} */ (fake.doc) });
  assert.equal(await lease.acquire("expired", 1300, 1000), true);
  assert.equal(await lease.acquire("successor", 1600, 1300), true);
  assert.deepEqual(fake.current(), { pk, owner: "successor", expiresAt: 1600 });
  assert.equal(await lease.acquire("later", 2000, 1700), true);
});

test("stale owner cannot delete its successor; current owner can release", async () => {
  const fake = fakeDocumentClient();
  const first = createDynamoLaunchLease({ table, doc: /** @type {any} */ (fake.doc) });
  const second = createDynamoLaunchLease({ table, doc: /** @type {any} */ (fake.doc) });
  assert.equal(await first.acquire("first", 1300, 1000), true);
  assert.equal(await second.acquire("successor", 1600, 1300), true);
  assert.equal(await first.release("first"), false);
  assert.deepEqual(fake.current(), { pk, owner: "successor", expiresAt: 1600 });
  assert.equal(await second.release("successor"), true);
  assert.equal(fake.current(), undefined);
  assert.equal(await second.release("successor"), false);
  assert.equal(await first.acquire("next", 1800, 1400), true);
});

test("release of an absent lease returns false without creating a row", async () => {
  const fake = fakeDocumentClient();
  const lease = createDynamoLaunchLease({ table, doc: /** @type {any} */ (fake.doc) });
  assert.equal(await lease.release("unknown"), false);
  assert.equal(fake.current(), undefined);
});

test("both operations return false only for conditional failures", async () => {
  const lease = createDynamoLaunchLease({ table, doc: /** @type {any} */ ({ send: async () => { throw conflict(); } }) });
  assert.equal(await lease.acquire("owner", 1300, 1000), false);
  assert.equal(await lease.release("owner"), false);
});

test("AWS errors surface unchanged from both acquire and release", async () => {
  const error = Object.assign(new Error("provider unavailable"), { name: "ProvisionedThroughputExceededException" });
  const lease = createDynamoLaunchLease({ table, doc: /** @type {any} */ ({ send: async () => { throw error; } }) });
  await assert.rejects(lease.acquire("owner", 1300, 1000), (caught) => caught === error);
  await assert.rejects(lease.release("owner"), (caught) => caught === error);
});
