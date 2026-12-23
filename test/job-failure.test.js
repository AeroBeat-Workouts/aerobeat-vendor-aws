// @ts-nocheck
// Reclaim cap and stored failure codes on DynamoDB Local (l18vb). See restart-limit.test.js for setup.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DynamoDBClient, CreateTableCommand } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { suite, test } from "../scripts/run-tests.js";

const { createDynamoQueueStore } = await import(process.env.QUEUE_MODULE ?? "../src/index.js");
const endpoint = process.env.DDB_ENDPOINT ?? "http://127.0.0.1:18000";
const up = await fetch(endpoint, { signal: AbortSignal.timeout(2000) }).then(() => true, () => false);
suite("reclaim cap and failure codes on DynamoDB");
if (!up) console.log(`  SKIP reclaim cap: DynamoDB Local not reachable at ${endpoint}`);
else {
  const db = new DynamoDBClient({ endpoint, region: "us-east-1", credentials: { accessKeyId: "test", secretAccessKey: "test" } });
  const doc = DynamoDBDocumentClient.from(db, { marshallOptions: { removeUndefinedValues: true } });
  const spec = (o = {}) => ({ intermediateKey: "k", provider: "beatsaver", mapId: "a1", inputDigest: "d", priority: 1, payload: { recipe: { seed: 1 } }, ...o });
  const fresh = async () => {
    const table = `queue-${randomUUID()}`;
    await db.send(new CreateTableCommand({ TableName: table, BillingMode: "PAY_PER_REQUEST", KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
      AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }, { AttributeName: "intermediateKey", AttributeType: "S" }],
      GlobalSecondaryIndexes: [{ IndexName: "byKey", KeySchema: [{ AttributeName: "intermediateKey", KeyType: "HASH" }], Projection: { ProjectionType: "KEYS_ONLY" } }] }));
    const q = createDynamoQueueStore({ table, doc });
    return { q, id: (await q.enqueue(spec())).id };
  };
  test("2 reclaims after expired leases, then worker_lost; a restart starts a fresh count", async () => {
    const { q, id } = await fresh();
    let now = Date.now();
    for (let i = 0; i < 3; i += 1) {
      const lease = await q.claim({ leaseMs: 1000, now });
      assert.deepEqual([lease.id, lease.leasedAt, lease.leaseExpiresAt], [id, now, now + 1000]);
      now += 2000;
    }
    assert.equal(await q.claim({ leaseMs: 1000, now }), null);
    let row = await q.get(id);
    assert.deepEqual([row.state, row.lastErrorCode, row.leaseId, row.reclaims, row.attempts], ["failed", "worker_lost", null, 2, 3]);
    row = await q.enqueue(spec({ restartLimit: async () => 3 }));
    assert.deepEqual([row.state, row.lastErrorCode, row.reclaims], ["queued", undefined, undefined]);
    assert.equal((await q.claim({ leaseMs: 1000, now })).reclaims, undefined, "first claim after a restart is not a reclaim");
  });
  test("a live third run is never failed while its heartbeat holds; it can still finish", async () => {
    const { q, id } = await fresh();
    let now = Date.now() - 10_000;
    for (let i = 0; i < 2; i += 1) { await q.claim({ leaseMs: 1000, now }); now += 2000; }
    const c = await q.claim({ leaseMs: 60_000 }); // third run, real live lease
    assert.ok(await q.heartbeat(id, 60_000));
    assert.equal(await q.claim({ leaseMs: 1000 }), null);
    assert.equal((await q.get(id)).state, "leased");
    await q.complete(id, c.leaseId); assert.equal((await q.get(id)).state, "done");
  });
  test("two claimers racing for one expired lease: one wins, the reclaim is counted once", async () => {
    const { q, id } = await fresh();
    const now = Date.now(); await q.claim({ leaseMs: 1000, now });
    const out = await Promise.all(Array.from({ length: 6 }, () => q.claim({ leaseMs: 60_000, now: now + 2000 })));
    assert.equal(out.filter(Boolean).length, 1); assert.equal((await q.get(id)).reclaims, 1);
  });
  test("fail stores a code, and a later failure without one removes it", async () => {
    const { q, id } = await fresh();
    let c = await q.claim({ leaseMs: 60_000 }); await q.fail(id, c.leaseId, "no audio", "audio_unavailable");
    assert.equal((await q.get(id)).lastErrorCode, "audio_unavailable");
    await q.enqueue(spec()); assert.equal((await q.get(id)).lastErrorCode, undefined, "a plain requeue clears it");
    c = await q.claim({ leaseMs: 60_000 }); await q.fail(id, c.leaseId, "audio again", "audio_unavailable");
    await q.enqueue(spec({ restartLimit: async () => 3 })); c = await q.claim({ leaseMs: 60_000 });
    await q.fail(id, c.leaseId, "mystery");
    const row = await q.get(id); assert.equal(row.lastError, "mystery"); assert.equal(row.lastErrorCode, undefined);
  });
  test("three-argument fail from an older worker still works", async () => {
    const { q, id } = await fresh();
    const c = await q.claim({ leaseMs: 60_000 }); await q.fail(id, c.leaseId, "old");
    assert.deepEqual([(await q.get(id)).state, (await q.get(id)).lastErrorCode], ["failed", undefined]);
  });
}
