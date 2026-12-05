import assert from "node:assert/strict";
import { suite, test } from "../scripts/run-tests.js";
import { createS3BlobStore, createDynamoUsageStore, createDynamoMetaStores, createDynamoActivityStore, createDynamoSocialStore } from "../src/index.js";

suite("Account data real AWS adapter commands (offline transports)");
test("full activity export queries the owner without an invalid empty sort-key operand", async () => {
  const calls = [];
  const store = createDynamoActivityStore({ table: "synthetic-activity", meta: "synthetic-meta", doc: { send: async c => { calls.push(c); return { Items: [{ athleteId: "a", sk: "old" }] }; } } });
  assert.equal((await store.recent("a", "")).length, 1);
  assert.equal(calls[0].input.KeyConditionExpression, "athleteId = :a");
  assert.deepEqual(calls[0].input.ExpressionAttributeValues, { ":a": "a" });
  assert.equal(calls[0].input.ConsistentRead, true);
});
test("owner S3 key-only listing paginates with bucket/store prefix and never fetches bodies", async () => {
  const calls = [];
  const client = { async send(cmd) { calls.push(cmd); return calls.length === 1 ? { Contents: [{ Key: "private/captures/a/one", Size: 3 }], NextContinuationToken: "next" } : { Contents: [{ Key: "private/captures/a/two", Size: 4 }] }; } };
  const store = createS3BlobStore({ bucket: "synthetic-bucket", prefix: "private/", client });
  assert.deepEqual(await store.listKeys("captures/a/"), [{ key: "captures/a/one", bytes: 3 }, { key: "captures/a/two", bytes: 4 }]);
  assert.ok(calls.every(c => c.constructor.name === "ListObjectsV2Command" && c.input.Bucket === "synthetic-bucket" && c.input.Prefix === "private/captures/a/"));
  assert.equal(calls[1].input.ContinuationToken, "next");
  await assert.rejects(() => store.listKeys("../escape"), /escapes/);
});
test("S3 listing/deletion errors propagate rather than pretending physical cleanup", async () => {
  const store = createS3BlobStore({ bucket: "synthetic-bucket", client: { send: async () => { throw new Error("synthetic access denied"); } } });
  await assert.rejects(() => store.listKeys("captures/a/"), /access denied/);
  await assert.rejects(() => store.delete("captures/a/one"), /access denied/);
});
test("usage exports the raw owned row and deletes only its exact subject", async () => {
  const calls = [];
  const store = createDynamoUsageStore({ table: "synthetic-usage", doc: { send: async c => { calls.push(c); return { Item: { subject: "a", day: "2020-01-01", cold: 4, youtube: [123] } }; } } });
  assert.deepEqual(await store.export("a"), { day: "2020-01-01", cold: 4, youtube: [123] });
  await store.remove("a");
  assert.deepEqual(calls[1].input.Key, { subject: "a" }); assert.equal(calls[1].constructor.name, "DeleteCommand");
});
test("activity cleanup queries every page of just A partition with consistent reads", async () => {
  const calls = []; let pages = 0;
  const store = createDynamoActivityStore({ table: "synthetic-activity", meta: "synthetic-meta", doc: { send: async c => {
    calls.push(c); if (c.constructor.name !== "QueryCommand") return {};
    pages++; return pages === 1 ? { Items: [{ sk: "old" }], LastEvaluatedKey: { athleteId: "a", sk: "old" } } : { Items: [{ sk: "new" }] };
  } } });
  await store.remove("a");
  const qs = calls.filter(c => c.constructor.name === "QueryCommand");
  assert.equal(qs.length, 2); assert.ok(qs.every(c => c.input.ConsistentRead && c.input.ExpressionAttributeValues[":a"] === "a"));
  assert.deepEqual(calls.filter(c => c.constructor.name === "DeleteCommand").map(c => c.input.Key), [{ athleteId: "a", sk: "old" }, { athleteId: "a", sk: "new" }]);
});
test("picks/counts, rating and approved device grants use actual existing table namespaces", async () => {
  const calls = [];
  const doc = { send: async c => {
    calls.push(c);
    if (c.constructor.name !== "ScanCommand") return {};
    return c.input.ExpressionAttributeValues[":p"] === "kv#device#" ? { Items: [{ pk: "kv#device#secret", v: { athleteId: "a", userCode: "SYNTHETIC" } }] } : { Items: [{ pk: "pick#a#song" }, { pk: "count#a#2020-01-01" }] };
  } };
  const { picks, ratings, kv } = createDynamoMetaStores({ table: "synthetic-meta", doc });
  await picks.remove("a"); await ratings.remove("a"); await kv.removeAccount("a");
  assert.deepEqual(calls.filter(c => c.constructor.name === "DeleteCommand").map(c => c.input.Key.pk), ["pick#a#song", "count#a#2020-01-01", "rating#a", "kv#usercode#SYNTHETIC", "kv#device#secret"]);
  const pickScan = calls.find(c => c.constructor.name === "ScanCommand");
  assert.deepEqual(pickScan.input.ExpressionAttributeValues, { ":p": "pick#a#", ":c": "count#a#" });
  const grantScan = calls.filter(c => c.constructor.name === "ScanCommand")[1];
  assert.equal(grantScan.input.ExpressionAttributeValues[":a"], "a"); assert.match(grantScan.input.FilterExpression, /v.athleteId/);
});
test("account query includes still-stored expired items only when requested; historical/moderation keys are discoverable", async () => {
  const nowExpired = 1;
  const store = createDynamoSocialStore({ table: "synthetic-social", doc: { send: async c => {
    if (c.constructor.name === "QueryCommand") return { Items: [{ sk: "expired", d: { hello: "a" }, exp: nowExpired }] };
    return { Items: [
      { pk: "handle#old#0001", athleteId: "a" }, { pk: "code#b", athleteId: "b" },
      { pk: "moderation-strike#a#one", athleteId: "{}" },
      { pk: "moderation-report#one", athleteId: JSON.stringify({ target: "a", reporter: "b" }) },
    ] };
  } } });
  assert.deepEqual(await store.query("ath#a", ""), []);
  assert.equal((await store.query("ath#a", "", { includeExpired: true })).length, 1);
  assert.deepEqual(await store.keysFor("a"), ["handle#old#0001", "moderation-strike#a#one", "moderation-report#one"]);
});
test("all destructive Dynamo operations propagate transport failures for recoverable retry", async () => {
  const doc = { send: async () => { throw new Error("synthetic Dynamo failure"); } };
  const { picks, ratings, kv } = createDynamoMetaStores({ table: "synthetic-meta", doc });
  const activity = createDynamoActivityStore({ table: "synthetic-activity", meta: "synthetic-meta", doc });
  const social = createDynamoSocialStore({ table: "synthetic-social", doc });
  const usage = createDynamoUsageStore({ table: "synthetic-usage", doc });
  for (const operation of [() => picks.remove("a"), () => ratings.remove("a"), () => kv.removeAccount("a"), () => activity.remove("a"), () => social.keysFor("a"), () => social.clearCounters("a"), () => usage.remove("a")]) await assert.rejects(operation, /synthetic Dynamo failure/);
});
