// @ts-nocheck
// Promoting leased background work (xyquq.5). Offline: a stateful fake table that
// evaluates the adapter's real condition and update expressions.
import assert from "node:assert/strict";
import { suite, test } from "../scripts/run-tests.js";
import { createDynamoQueueStore } from "../src/index.js";

function matches(expr, input, row) {
  const js = expr.replace(/attribute_not_exists\(#payload\.#purpose\)/g, '(#payload.#purpose === undefined)').replace(/attribute_not_exists\((\w+)\)/g, "(row.$1 === undefined)")
    .replace(/#\w+(\.#\w+)*/g, (m) => "row" + m.split(".").map((n) => "?." + input.ExpressionAttributeNames[n]).join(""))
    .replace(/(?<![\w.:?])(priority|leaseId|leaseExpiresAt|enqueuedAt)(?= [<>=])/g, "row.$1")
    .replace(/ = /g, " === ").replace(/ <> /g, " !== ").replace(/\bAND\b/g, "&&").replace(/\bOR\b/g, "||")
    .replace(/:(\w+)/g, 'v[":$1"]');
  return Function("row", "v", `return ${js}`)(row, input.ExpressionAttributeValues);
}
function table(row, before = () => {}) {
  const updates = [], puts = [], commands = [];
  const doc = { async send(c) {
    commands.push(c.constructor.name);
    const i = c.input;
    switch (c.constructor.name) {
      case "QueryCommand": return { Items: [{ id: row.id }] };
      case "GetCommand":
        assert.equal(i.ConsistentRead, true);
        assert.equal(i.Key.id, row.id);
        return { Item: structuredClone(row) };
      case "PutCommand": puts.push(i); return {};
      case "ScanCommand": return { Items: matches(i.FilterExpression, i, row) ? [structuredClone(row)] : [] };
      case "UpdateCommand": {
        before(i, row);
        if (!matches(i.ConditionExpression, i, row)) throw Object.assign(new Error("race"), { name: "ConditionalCheckFailedException" });
        updates.push(i.UpdateExpression);
        const [set, add] = i.UpdateExpression.replace("SET ", "").split(" ADD ");
        for (const part of set.split(", ")) {
          const [k, v] = part.split(" = ");
          const path = k.split(".").map(name => i.ExpressionAttributeNames?.[name] ?? name);
          const field = path.pop();
          path.reduce((obj, name) => obj[name], row)[field] = i.ExpressionAttributeValues[v];
        }
        for (const part of add ? add.split(", ") : []) { const [k, v] = part.split(" "); row[k] = (row[k] ?? 0) + i.ExpressionAttributeValues[v]; }
        return { Attributes: structuredClone(row) };
      }
      default: throw new Error(`unexpected ${c.constructor.name}`);
    }
  } };
  return { queue: createDynamoQueueStore({ table: "t", doc }), updates, puts, row, commands };
}
suite('Stored-family isolation');
test('claimFamily leases only a fresh family by exact key in one update', async () => {
  const id = 'family:pinned';
  const fresh = { id, state: 'queued', attempts: 0, priority: 0, provider: 'beatsaver', payload: { purpose: 'family' } };
  const t = table({ ...fresh }, input => {
    assert.deepEqual(input.Key, { id });
    assert.equal(input.ReturnValues, 'ALL_NEW');
  });
  const start = Date.now();
  const job = await t.queue.claimFamily(id, 4321);
  assert.deepEqual(t.commands, ['UpdateCommand']);
  assert.deepEqual(job, t.row);
  assert.equal(job.state, 'leased');
  assert.equal(job.attempts, 1);
  assert.ok(job.leaseId);
  assert.ok(job.leasedAt >= start && job.leasedAt <= Date.now());
  assert.equal(job.leaseExpiresAt, job.leasedAt + 4321);
  for (const change of [
    { state: 'leased', leaseExpiresAt: 0 }, { state: 'failed' }, { attempts: 1 },
    { priority: 1 }, { provider: 'upload' }, { payload: {} },
  ]) {
    const miss = table({ ...fresh, ...change });
    assert.equal(await miss.queue.claimFamily(id), null);
    assert.deepEqual(miss.commands, ['UpdateCommand']);
    assert.deepEqual(miss.updates, []);
  }
  const broken = table(fresh, () => { throw new Error('offline'); });
  await assert.rejects(broken.queue.claimFamily(id), /offline/);
});
test('generic claim excludes family at scan and lease; legacy jobs still run', async () => {
  const row = leased({ state: 'queued', leaseId: null, payload: { purpose: 'family' } });
  const t = table(row);
  assert.equal(await t.queue.claim(), null);
  assert.equal((await t.queue.claim({ purpose: 'family', maxPriority: 0 })).id, row.id);
  const legacy = { ...row, state: 'queued', leaseId: null, payload: {} };
  const race = table(structuredClone(legacy), (_, item) => { item.payload.purpose = 'family'; });
  assert.equal(await race.queue.claim(), null);
  assert.equal((await table(legacy).queue.claim()).id, row.id);
});
test('generic workers cannot reclaim or fail expired family leases', async () => {
  for (const reclaims of [0, 2]) {
    const family = leased({ leaseExpiresAt: NOW, reclaims, payload: { purpose: 'family' } });
    const t = table(structuredClone(family));
    assert.equal(await t.queue.claim({ now: NOW }), null);
    assert.deepEqual(t.row, family);
    const race = table(leased({ leaseExpiresAt: NOW, reclaims }), (_, row) => { row.payload.purpose = 'family'; });
    assert.equal(await race.queue.claim({ now: NOW }), null);
    assert.deepEqual(race.updates, []);
  }
});
test('racing family deliveries cannot duplicate or reopen terminal work', async () => {
  let row;
  const doc = { async send(command) {
    const input = command.input;
    if (command.constructor.name === 'GetCommand') {
      assert.equal(input.ConsistentRead, true);
      assert.equal(input.Key.id, row.id);
      return {Item: structuredClone(row)};
    }
    assert.equal(command.constructor.name, 'PutCommand');
    assert.equal(input.ConditionExpression, 'attribute_not_exists(id)');
    if (row && row.id === input.Item.id) throw Object.assign(new Error('duplicate'), {name:'ConditionalCheckFailedException'});
    row = structuredClone(input.Item);
    return {};
  }};
  const q = createDynamoQueueStore({table:'t', doc});
  const spec = {intermediateKey:'family:pinned', provider:'beatsaver', mapId:'abcd', inputDigest:'original', priority:0, payload:{purpose:'family'}};
  const [first, second] = await Promise.all([q.enqueue(spec), q.enqueue(spec)]);
  assert.deepEqual(first, second);
  for (const state of ['leased','failed','done']) {
    row.state = state;
    assert.equal((await q.enqueue({ ...spec, restartLimit: async () => assert.fail('family cannot restart') })).state, state);
  }
});
test('concurrent BeatSaver misses share a single job even before the index catches up', async () => {
  const rows = new Map();
  const doc = { async send({constructor, input}) {
    if (constructor.name === 'QueryCommand') return {Items:[]};
    if (constructor.name === 'GetCommand') {
      assert.equal(input.ConsistentRead,true);
      return {Item:structuredClone(rows.get(input.Key.id))};
    }
    assert.equal(constructor.name,'PutCommand');
    assert.equal(input.ConditionExpression,'attribute_not_exists(id)');
    if (rows.has(input.Item.id)) throw Object.assign(new Error('duplicate'),{name:'ConditionalCheckFailedException'});
    rows.set(input.Item.id,structuredClone(input.Item));
    return {};
  }};
  const q = createDynamoQueueStore({table:'t',doc});
  const spec = {intermediateKey:'a'.repeat(64),provider:'beatsaver',mapId:'abcd',inputDigest:'original',priority:1,payload:{purpose:'cold'}};
  const [guest,selected] = await Promise.all([q.enqueue(spec),q.enqueue(spec)]);
  assert.equal(guest.id,selected.id);
  assert.equal([guest,selected].filter(item=>!item.joinedExisting).length,1);
  assert.equal(rows.get(guest.id).joinedExisting,undefined);
  assert.equal(rows.size,1);
});
const NOW = 1_000_000;
const leased = (o = {}) => ({ id: "job", intermediateKey: "raw", provider: "beatsaver", mapId: "abcd", inputDigest: "original", priority: 0, state: "leased",
  leaseId: "spark-fence", leaseExpiresAt: NOW + 1000, leasedAt: NOW - 500, enqueuedAt: "2026-12-10", attempts: 1, lastError: null, payload: { purpose: "backfill", recipe: { seed: 42 } }, ...o });
const athlete = { minPriority: 1, leaseMs: 5000 };
const backfill = { provider: "beatsaver", purpose: "backfill", minPriority: 0, maxPriority: 0, leaseMs: 5000 };

suite("priority join of leased work");
test("selection joins retain both profiles and leave terminal jobs untouched", async () => {
  const a = "a".repeat(64), b = "b".repeat(64);
  const first = { mode: "flow" }, second = { mode: "boxing" };
  for (const original of [leased({ state: "queued", leaseId: null, leaseExpiresAt: 0 }), leased()]) {
    const t = table(structuredClone(original), input => {
      assert.deepEqual(input.Key, { id: original.id });
      assert.equal(input.ReturnValues, "ALL_NEW");
    });
    await t.queue.requestSelection(original.id, a, first);
    const expected = { ...original, payload: { ...original.payload, [`requested_${a}`]: first, [`requested_${b}`]: second } };
    assert.deepEqual(await t.queue.requestSelection(original.id, b, second), expected);
    assert.deepEqual(t.row, expected);
  }
  for (const state of ["done", "failed"]) {
    const terminal = leased({ state, leaseId: null, leaseExpiresAt: 0 });
    const t = table(leased(), (_, row) => Object.assign(row, terminal));
    assert.deepEqual(await t.queue.requestSelection(terminal.id, a, first), terminal);
    assert.equal(t.updates.length, 0);
  }
});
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
  assert.deepEqual(out, leased({ priority: 2, joinedExisting: true })); assert.equal(t.puts.length, 0);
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
