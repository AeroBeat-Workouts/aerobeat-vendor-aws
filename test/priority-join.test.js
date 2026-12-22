// @ts-nocheck
// Promoting leased background work (xyquq.5). Offline: a stateful fake table that
// evaluates the adapter's real condition and update expressions.
import assert from "node:assert/strict";
import { suite, test } from "../scripts/run-tests.js";
import { createDynamoQueueStore } from "../src/index.js";

function matches(expr, input, row) {
  const js = expr.replace(/attribute_not_exists\((\w+)\)/g, "(row.$1 === undefined)")
    .replace(/#\w+(\.#\w+)*/g, (m) => "row" + m.split(".").map((n) => "?." + input.ExpressionAttributeNames[n]).join(""))
    .replace(/(?<![\w.:?])(priority|leaseId|leaseExpiresAt|enqueuedAt)(?= [<>=])/g, "row.$1")
    .replace(/ = /g, " === ").replace(/ <> /g, " !== ").replace(/\bAND\b/g, "&&").replace(/\bOR\b/g, "||")
    .replace(/:(\w+)/g, 'v[":$1"]');
  return Function("row", "v", `return ${js}`)(row, input.ExpressionAttributeValues);
}
function table(row, before = () => {}) {
  const updates = [], puts = [];
  const doc = { async send(c) {
    const i = c.input;
    switch (c.constructor.name) {
      case "QueryCommand": return { Items: [{ id: row.id }] };
      case "GetCommand": return { Item: structuredClone(row) };
      case "PutCommand": puts.push(i); return {};
      case "ScanCommand": return { Items: matches(i.FilterExpression, i, row) ? [structuredClone(row)] : [] };
      case "UpdateCommand": {
        before(i, row);
        if (!matches(i.ConditionExpression, i, row)) throw Object.assign(new Error("race"), { name: "ConditionalCheckFailedException" });
        updates.push(i.UpdateExpression);
        const [set, add] = i.UpdateExpression.replace("SET ", "").split(" ADD ");
        for (const part of set.split(", ")) { const [k, v] = part.split(" = "); row[i.ExpressionAttributeNames?.[k] ?? k] = i.ExpressionAttributeValues[v]; }
        for (const part of add ? add.split(", ") : []) { const [k, v] = part.split(" "); row[k] = (row[k] ?? 0) + i.ExpressionAttributeValues[v]; }
        return { Attributes: structuredClone(row) };
      }
      default: throw new Error(`unexpected ${c.constructor.name}`);
    }
  } };
  return { queue: createDynamoQueueStore({ table: "t", doc }), updates, puts, row };
}
const NOW = 1_000_000;
const leased = (o = {}) => ({ id: "job", intermediateKey: "raw", provider: "beatsaver", mapId: "abcd", inputDigest: "original", priority: 0, state: "leased",
  leaseId: "spark-fence", leaseExpiresAt: NOW + 1000, leasedAt: NOW - 500, enqueuedAt: "2026-12-10", attempts: 1, lastError: null, payload: { purpose: "backfill", recipe: { seed: 42 } }, ...o });
const athlete = { minPriority: 1, leaseMs: 5000 };
const backfill = { provider: "beatsaver", purpose: "backfill", minPriority: 0, maxPriority: 0, leaseMs: 5000 };

suite("priority join of leased work");
test("promotes live and expired leases, changing priority only", async () => {
  for (const leaseExpiresAt of [NOW + 1000, NOW - 1]) {
    const original = leased({ leaseExpiresAt }), t = table(structuredClone(original));
    assert.deepEqual(await t.queue.joinLive(structuredClone(original), 1), { ...original, priority: 1 });
    assert.deepEqual(t.row, { ...original, priority: 1 }); assert.deepEqual(t.updates, ["SET priority = :p"]); assert.equal(t.puts.length, 0);
  }
});
test("enqueue promotes a leased row without replacing its recipe or adding a row", async () => {
  const t = table(leased());
  const out = await t.queue.enqueue({ intermediateKey: "raw", provider: "beatsaver", mapId: "abcd", inputDigest: "new", priority: 2, payload: { purpose: "cold" } });
  assert.deepEqual(out, leased({ priority: 2 })); assert.equal(t.puts.length, 0);
});
test("never lowers priority or changes finished work", async () => {
  for (const [row, p] of [[leased({ priority: 2 }), 1], [leased({ priority: 1 }), 1], [leased({ state: "done", leaseId: null }), 1], [leased({ state: "failed", leaseId: null }), 1]]) {
    const t = table(structuredClone(row)); assert.deepEqual(await t.queue.joinLive(structuredClone(row), p), row); assert.equal(t.updates.length, 0);
  }
});
test("athlete pools reclaim promoted work only after its lease expires", async () => {
  const t = table(leased());
  await t.queue.joinLive(leased(), 1);
  assert.equal(await t.queue.claim({ ...athlete, now: NOW + 999 }), null, "live lease is safe");
  assert.equal(await t.queue.claim({ ...backfill, now: NOW + 1000 }), null, "backfill pool no longer takes it");
  const won = await t.queue.claim({ ...athlete, now: NOW + 1000 });
  assert.equal(won.id, "job"); assert.notEqual(won.leaseId, "spark-fence"); assert.equal(won.attempts, 2);
  await assert.rejects(t.queue.complete("job", "spark-fence"), { code: "stale_lease" });
  await t.queue.complete("job", won.leaseId); assert.equal(t.row.state, "done");
});
test("without promotion, athlete pools cannot reclaim the expired row (the gap)", async () => {
  assert.equal(await table(leased()).queue.claim({ ...athlete, now: NOW + 1000 }), null);
});
test("the original worker still heartbeats and completes with its own lease", async () => {
  const t = table(leased());
  await t.queue.joinLive(leased(), 1);
  assert.equal((await t.queue.heartbeat("job", 5000, NOW)).leaseExpiresAt, NOW + 5000);
  await t.queue.complete("job", "spark-fence");
  assert.equal(t.row.state, "done"); assert.equal(t.row.priority, 1);
});
test("losing a race to done or failed returns that row and never re-enqueues", async () => {
  for (const state of ["done", "failed"]) {
    const t = table(leased(), (i, row) => Object.assign(row, { state, leaseId: null, leaseExpiresAt: 0 }));
    const out = await t.queue.joinLive(leased(), 1);
    assert.equal(out.state, state); assert.equal(out.priority, 0); assert.equal(t.updates.length, 0); assert.equal(t.puts.length, 0);
  }
});
test("queued work claimed during the join is promoted under the new lease", async () => {
  const queued = leased({ state: "queued", leaseId: null, leaseExpiresAt: 0 });
  const t = table(structuredClone(queued), (i, row) => Object.assign(row, { state: "leased", leaseId: "new-fence", leaseExpiresAt: NOW + 1000 }));
  const out = await t.queue.joinLive(queued, 1);
  assert.equal(out.priority, 1); assert.equal(out.leaseId, "new-fence"); assert.equal(out.state, "leased");
});
