// @ts-nocheck
// The restart limit is an atomic write (l18vb). Runs against DynamoDB Local only:
//   docker run -d -p 18000:8000 amazon/dynamodb-local
// QUEUE_MODULE may name a built bundle that exports createDynamoQueueStore.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DynamoDBClient, CreateTableCommand } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { suite, test } from "../scripts/run-tests.js";

const { createDynamoQueueStore } = await import(process.env.QUEUE_MODULE ?? "../src/index.js");
const endpoint = process.env.DDB_ENDPOINT ?? "http://127.0.0.1:18000";
const up = await fetch(endpoint, { signal: AbortSignal.timeout(2000) }).then(() => true, () => false);
suite("restart limit on DynamoDB");
if (!up) console.log(`  SKIP restart limit: DynamoDB Local not reachable at ${endpoint}`);
else {
  const db = new DynamoDBClient({ endpoint, region: "us-east-1", credentials: { accessKeyId: "test", secretAccessKey: "test" } });
  const doc = DynamoDBDocumentClient.from(db, { marshallOptions: { removeUndefinedValues: true } });
  const spec = (limit, o = {}) => ({ intermediateKey: "k", provider: "beatsaver", mapId: "a1", inputDigest: "d", priority: 1, payload: { recipe: { seed: 1 } }, ...(limit === undefined ? {} : { restartLimit: async () => limit }), ...o });
  const fresh = async () => {
    const table = `queue-${randomUUID()}`;
    await db.send(new CreateTableCommand({ TableName: table, BillingMode: "PAY_PER_REQUEST", KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
      AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }, { AttributeName: "intermediateKey", AttributeType: "S" }],
      GlobalSecondaryIndexes: [{ IndexName: "byKey", KeySchema: [{ AttributeName: "intermediateKey", KeyType: "HASH" }], Projection: { ProjectionType: "KEYS_ONLY" } }] }));
    const q = createDynamoQueueStore({ table, doc }), job = await q.enqueue(spec(3));
    const fail = async () => { const c = await q.claim({ leaseMs: 60_000 }); await q.fail(c.id, c.leaseId, "boom"); };
    await fail();
    return { q, id: job.id, fail, table };
  };
  test("20 simultaneous presses make one restart; the rest join it", async () => {
    const { q, id } = await fresh();
    const out = await Promise.all(Array.from({ length: 20 }, () => q.enqueue(spec(3))));
    assert.ok(out.every((r) => r.id === id && r.state === "queued"));
    assert.equal(out.filter(r => !r.joinedExisting).length, 1);
    assert.equal((await q.get(id)).joinedExisting, undefined);
    assert.equal((await q.get(id)).restarts.length, 1); assert.equal((await q.list()).length, 1);
  });
  test("simultaneous presses at the last slot, with instant failures between them, never pass the limit", async () => {
    const { q, id } = await fresh();
    let runs = 0, refused = 0;
    for (let round = 0; round < 6; round += 1) {
      const out = await Promise.allSettled(Array.from({ length: 10 }, async () => {
        await q.enqueue(spec(3));
        const c = await q.claim({ leaseMs: 60_000 }); // a worker that fails at once
        if (c) { runs += 1; await q.fail(c.id, c.leaseId, "boom"); }
      }));
      for (const r of out) if (r.status === "rejected") { assert.equal(r.reason.code, "restart_limited"); refused += 1; }
    }
    assert.equal(runs, 3); assert.ok(refused > 0);
    const row = await q.get(id); assert.equal(row.restarts.length, 3); assert.equal(row.state, "failed"); assert.equal(row.attempts, 4);
  });
  test("a stale read cannot restart past the limit", async () => {
    const { q, id, fail, table } = await fresh();
    await q.enqueue(spec(3)); await fail(); await q.enqueue(spec(3)); await fail();
    const other = [];
    // Between our read and write, someone else uses the last restart and it fails.
    const racing = createDynamoQueueStore({ table, doc: { async send(c) {
      if (/^UpdateCommand\d*$/.test(c.constructor.name) && !other.length) { other.push(1); await q.enqueue(spec(3)); await fail(); }
      return doc.send(c);
    } } });
    await assert.rejects(racing.enqueue(spec(3)), { code: "restart_limited" });
    assert.equal((await q.get(id)).state, "failed"); assert.equal((await q.get(id)).restarts.length, 3);
  });
  test("joins never count, the limit clears after 24 hours, and a reset clears it at once", async () => {
    const { q, id, fail, table } = await fresh();
    await q.enqueue(spec(1)); for (let i = 0; i < 4; i += 1) await q.enqueue(spec(1));
    await fail(); await assert.rejects(q.enqueue(spec(1)), { code: "restart_limited" });
    await doc.send(new UpdateCommand({ TableName: table, Key: { id }, UpdateExpression: "SET restarts = :r", ExpressionAttributeValues: { ":r": [Date.now() - 24 * 3600_000 - 1] } }));
    assert.equal((await q.enqueue(spec(1))).restarts.length, 1); await fail();
    await assert.rejects(q.enqueue(spec(1)), { code: "restart_limited" });
    const reset = await q.resetRestarts(id); assert.equal(reset.state, "failed"); assert.equal(reset.restarts, undefined);
    assert.equal((await q.enqueue(spec(1))).state, "queued"); assert.equal(await q.resetRestarts("nope"), null);
  });
  test("callers without a limit behave as before, and leave the count alone", async () => {
    const { q, id, fail } = await fresh();
    await q.enqueue(spec(3)); await fail();
    for (let i = 0; i < 4; i += 1) { assert.equal((await q.enqueue(spec())).state, "queued"); await fail(); }
    assert.equal((await q.get(id)).restarts.length, 1);
  });
}
