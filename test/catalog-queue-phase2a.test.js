// Offline adapter checks: fake SDK transport only, no AWS or provider requests.
import assert from "node:assert/strict";
import { suite, test } from "../scripts/run-tests.js";
import { createDynamoCatalogStore, createDynamoQueueStore, createDynamoTakedownStore } from "../src/index.js";

const conflict = () => Object.assign(new Error("conditional race"), { name: "ConditionalCheckFailedException" });
const record = () => ({ chartKey: "chart", intermediateKey: "raw", provider: "beatsaver", mapId: "aBcD", inputDigest: "digest", packageBlobKey: "converted/chart.gz", packageSha256: "sha", rawChartsKey: "raw/raw.zip", recipe: { seed: 42 } });
const makeCatalog = send => createDynamoCatalogStore({ table: "synthetic-catalog", doc: { send } });
const makeQueue = send => createDynamoQueueStore({ table: "synthetic-queue", doc: { send } });
const job = (overrides = {}) => ({ id: "job", intermediateKey: "raw", provider: "beatsaver", mapId: "abcd", inputDigest: "original", priority: 0, state: "queued", leaseId: null, leaseExpiresAt: 0, enqueuedAt: "2026-12-10", attempts: 0, payload: { purpose: "backfill", recipe: { seed: 42 } }, ...overrides });
const spec = (priority = 1) => ({ intermediateKey: "raw", provider: "beatsaver", mapId: "abcd", inputDigest: "must-not-overwrite", priority, payload: { purpose: "cold", recipe: { seed: 99 } } });

suite("Phase2A canonical catalog adapter");
test("writes canonical mapRef only; preserves legacy identity and private provider case", async () => {
  const inputs = [];
  const catalog = makeCatalog(async c => { inputs.push(c.input); return {}; });
  const legacy = record(), before = structuredClone(legacy);
  await catalog.putChart(legacy);
  assert.deepEqual(legacy, before);
  assert.deepEqual(inputs[0].Item, { ...before, mapRef: "beatsaver#abcd" });
  for (const [provider, mapId] of [["youtube", "AbCdEfGhIjK"], ["upload", "AbCd"], ["beatsaver", "NotHex"]]) {
    await catalog.putChart({ ...legacy, provider, mapId });
    assert.equal(inputs.at(-1).Item.mapRef, `${provider}#${mapId}`);
  }
});
test("both catalog GSIs drain empty/intermediate pages and strip only index attribute", async () => {
  for (const [method, index, value] of [["listByMap", "byMap", "beatsaver#ABCD"], ["listByIntermediate", "byIntermediate", "raw"]]) {
    let page = 0; const calls = [], cursor = { chartKey: "cursor", [index === "byMap" ? "mapRef" : "intermediateKey"]: value };
    const r = record();
    const catalog = makeCatalog(async c => {
      calls.push(c.input); page++;
      if (page === 1) return { Items: [], LastEvaluatedKey: cursor };
      if (page === 2) return { Items: [{ ...r, mapRef: "beatsaver#abcd" }], LastEvaluatedKey: { ...cursor, chartKey: "second" } };
      return { Items: [{ ...r, chartKey: "second", mapRef: "beatsaver#abcd" }] };
    });
    const rows = method === "listByMap" ? await catalog[method]("beatsaver", "ABCD") : await catalog[method]("raw");
    assert.equal(rows.length, 2); assert.deepEqual(rows[0], r);
    assert.equal(calls[0].IndexName, index);
    assert.equal(Object.values(calls[0].ExpressionAttributeValues)[0], value);
    assert.deepEqual(calls[1].ExclusiveStartKey, cursor);
    assert.equal(calls[2].ExclusiveStartKey.chartKey, "second");
    assert.ok(calls.every(c => c.TableName === "synthetic-catalog" && !c.ConsistentRead));
  }
});
test("legacy catalog probes and tombstone reads/writes/lifts keep exact index spelling", async () => {
  const probes = [];
  const catalog = makeCatalog(async c => { probes.push(c.input.ExpressionAttributeValues[":m"]); return { Items: [] }; });
  for (const spelling of ["abcd", "ABCD", "aBcD"]) await catalog.listByMap("beatsaver", spelling);
  assert.deepEqual(probes, ["beatsaver#abcd", "beatsaver#ABCD", "beatsaver#aBcD"]);
  const calls = [], stone = { provider: "beatsaver", mapId: "aBcD", actor: "admin", reason: "removed", createdAt: "2026-12-10" };
  const takedowns = createDynamoTakedownStore({ table: "synthetic-takedowns", doc: { async send(c) {
    calls.push(c.input);
    if (c.constructor.name === "GetCommand") return { Item: { ...stone, mapRef: "beatsaver#aBcD", sk: "tombstone" } };
    if (c.constructor.name === "DeleteCommand") return { Attributes: stone };
    return {};
  } } });
  assert.deepEqual(await takedowns.get("beatsaver", "aBcD"), stone);
  await takedowns.put(stone);
  assert.equal(await takedowns.lift("beatsaver", "aBcD", "admin", "restored"), true);
  for (const call of calls) assert.equal((call.Key ?? call.Item).mapRef, "beatsaver#aBcD");
});
test("source association conditionally updates ONLY three metadata fields", async () => {
  const r = record(), before = structuredClone(r);
  const association = { inputDigest: r.inputDigest, sourceVersionHash: "published-hash", sourceDownloadUrl: "https://synthetic.invalid/archive.zip", sourceVersionVerifiedAt: "2026-12-11T03:00:00Z" };
  let input;
  const catalog = makeCatalog(async c => {
    input = c.input;
    return { Attributes: { ...r, mapRef: "beatsaver#abcd", sourceVersionHash: association.sourceVersionHash, sourceDownloadUrl: association.sourceDownloadUrl, sourceVersionVerifiedAt: association.sourceVersionVerifiedAt } };
  });
  const saved = await catalog.associateSourceVersion(r.chartKey, association);
  assert.deepEqual(r, before); assert.equal(saved.mapId, "aBcD");
  assert.deepEqual(input.Key, { chartKey: "chart" });
  assert.equal(input.ConditionExpression, "attribute_exists(chartKey) AND inputDigest = :digest");
  assert.equal(input.UpdateExpression, "SET sourceVersionHash = :hash, sourceDownloadUrl = :url, sourceVersionVerifiedAt = :at");
  assert.equal(input.ExpressionAttributeValues[":digest"], r.inputDigest);
  assert.equal(input.ReturnValues, "ALL_NEW");
  for (const key of Object.keys(before)) assert.deepEqual(saved[key], before[key]);
  assert.equal(saved.sourceVersionHash, "published-hash"); assert.equal(saved.mapRef, undefined);
});
test("source digest race/deletion returns null; provider failure propagates", async () => {
  const args = { inputDigest: "d", sourceVersionHash: "h", sourceDownloadUrl: "u", sourceVersionVerifiedAt: "t" };
  assert.equal(await makeCatalog(async () => { throw conflict(); }).associateSourceVersion("gone", args), null);
  await assert.rejects(makeCatalog(async () => { throw new Error("offline"); }).associateSourceVersion("chart", args), /offline/);
});

suite("Phase2A fenced queue promotion");
for (const state of ["done", "failed"]) {
  test(`restarting ${state} uses requested priority0 instead of an earlier athlete's priority1`, async () => {
    const original = job({ state, priority: 1, lastError: "old failure" });
    let update;
    const queue = makeQueue(async command => {
      if (command.constructor.name === "QueryCommand") return { Items: [original] };
      if (command.constructor.name === "GetCommand") return { Item: original };
      assert.equal(command.constructor.name, "UpdateCommand");
      update = command.input;
      return { Attributes: { ...original, state: update.ExpressionAttributeValues[":q"],
        priority: update.ExpressionAttributeValues[":p"], payload: update.ExpressionAttributeValues[":pl"],
        leaseId: update.ExpressionAttributeValues[":n"], leaseExpiresAt: update.ExpressionAttributeValues[":z"] } };
    });
    const backfill = { ...spec(0), payload: { purpose: "backfill", recipe: { seed: 99 } } };
    const out = await queue.enqueue(backfill);
    assert.equal(out.priority, 0, "restarted Spark work must remain below the EC2 floor1");
    assert.equal(out.state, "queued"); assert.deepEqual(out.payload, backfill.payload);
    assert.equal(out.leaseId, null); assert.equal(out.leaseExpiresAt, 0);
    assert.equal(update.ConditionExpression, "#s IN (:done, :failed)");
    assert.equal(update.ExpressionAttributeValues[":p"], backfill.priority);
  });
}
function enqueueHarness(initial, update) {
  let current = structuredClone(initial); const commands = [];
  const queue = makeQueue(async c => {
    commands.push(c);
    switch (c.constructor.name) {
      case "QueryCommand": return { Items: [{ id: current.id }] };
      case "GetCommand": return { Item: structuredClone(current) };
      case "UpdateCommand": {
        const result = await update?.(c.input, current);
        if (result) current = result;
        else current.priority = c.input.ExpressionAttributeValues[":p"];
        return { Attributes: structuredClone(current) };
      }
      default: throw new Error(`unexpected ${c.constructor.name}`);
    }
  });
  return { queue, commands };
}
test("athlete promotion changes priority only, retaining source, recipe, purpose and lease fields", async () => {
  const original = job(), h = enqueueHarness(original);
  const out = await h.queue.enqueue(spec(2));
  assert.deepEqual(out, { ...original, priority: 2, joinedExisting: true });
  const updates = h.commands.filter(c => c.constructor.name === "UpdateCommand");
  assert.equal(updates.length, 1);
  assert.equal(updates[0].input.UpdateExpression, "SET priority = :p");
  const condition = updates[0].input.ConditionExpression;
  assert.match(condition, /#s = :q/); assert.match(condition, /priority < :p/); assert.match(condition, /leaseId = :nil/);
});
test("same/lower priority and inconsistent queued work join without mutation", async () => {
  for (const original of [job({ priority: 3 }), job({ priority: 1, state: "leased", leaseId: "worker-fence", leaseExpiresAt: Date.now() + 100000 }), job({ leaseId: "not-unleased" })]) {
    const h = enqueueHarness(original);
    assert.deepEqual(await h.queue.enqueue(spec()), { ...original, joinedExisting: true });
    assert.equal(h.commands.filter(c => c.constructor.name === "UpdateCommand").length, 0);
  }
});
test("promotion losing to lease or higher promotion joins authoritative winner", async () => {
  for (const kind of ["lease", "promotion"]) {
    const h = enqueueHarness(job(), (input, current) => {
      if (kind === "lease") Object.assign(current, { state: "leased", leaseId: "winning-fence", leaseExpiresAt: 999999 });
      else current.priority = 5;
      throw conflict();
    });
    const out = await h.queue.enqueue(spec());
    if (kind === "lease") { assert.equal(out.leaseId, "winning-fence"); assert.equal(out.state, "leased"); }
    else assert.equal(out.priority, 5);
    assert.equal(out.payload.purpose, "backfill"); assert.equal(out.inputDigest, "original");
  }
});
test("promotion nonconditional errors propagate", async () => {
  const h = enqueueHarness(job(), () => { throw new Error("offline"); });
  await assert.rejects(h.queue.enqueue(spec()), /offline/);
});
test("racing BeatSaver insert promotes the winner without deleting a job", async () => {
  const winner = job({ id: "bs-raw" });
  const queue = makeQueue(async c => {
    switch (c.constructor.name) {
      case "QueryCommand": return { Items: [] };
      case "PutCommand":
        assert.equal(c.input.Item.id, winner.id);
        assert.equal(c.input.ConditionExpression, "attribute_not_exists(id)");
        throw conflict();
      case "GetCommand":
        assert.equal(c.input.ConsistentRead, true);
        assert.equal(c.input.Key.id, winner.id);
        return { Item: structuredClone(winner) };
      case "UpdateCommand":
        assert.equal(c.input.Key.id, winner.id);
        assert.equal(c.input.UpdateExpression, "SET priority = :p");
        return { Attributes: { ...winner, priority: c.input.ExpressionAttributeValues[":p"] } };
      default: throw new Error(`unexpected ${c.constructor.name}`);
    }
  });
  assert.deepEqual(await queue.enqueue(spec(3)), { ...winner, priority: 3, joinedExisting: true });
});
test("racing upload enqueue joins and promotes the existing winner, deleting only its own duplicate", async () => {
  const winner = job({ provider: "upload" }), calls = []; let queries = 0, inserted;
  const queue = makeQueue(async c => {
    calls.push(c);
    switch (c.constructor.name) {
      case "QueryCommand": return ++queries === 1 ? { Items: [] } : { Items: [{ id: winner.id }] };
      case "GetCommand": return { Item: structuredClone(winner) };
      case "PutCommand": inserted = c.input.Item; return {};
      case "DeleteCommand": assert.deepEqual(c.input.Key, { id: inserted.id }); assert.notEqual(inserted.id, winner.id); return {};
      case "UpdateCommand":
        assert.deepEqual(c.input.Key, { id: winner.id });
        assert.equal(c.input.UpdateExpression, "SET priority = :p");
        return { Attributes: { ...winner, priority: c.input.ExpressionAttributeValues[":p"] } };
      default: throw new Error(`unexpected ${c.constructor.name}`);
    }
  });
  assert.deepEqual(await queue.enqueue({ ...spec(3), provider: "upload" }), { ...winner, priority: 3 });
  assert.equal(calls.filter(c => c.constructor.name === "DeleteCommand").length, 1);
});

suite("Phase2A Spark claim isolation");
const spark = { provider: "beatsaver", purpose: "backfill", minPriority: 0, maxPriority: 0, now: 100, leaseMs: 1000 };
test("claims only BeatSaver payload backfill priority0 across pages, not upload/youtube/cold/live lease", async () => {
  const calls = [], candidates = [job({ id: "upload", provider: "upload" }), job({ id: "youtube", provider: "youtube" }), job({ id: "cold", payload: { purpose: "cold" } }), job({ id: "athlete", priority: 1 }), job({ id: "live", state: "leased", leaseExpiresAt: 101, leaseId: "fence" }), job({ id: "missing-purpose", payload: {} }), job({ id: "done", state: "done" })];
  const chosen = job({ id: "eligible" }); let pages = 0;
  const queue = makeQueue(async c => {
    calls.push(c.input);
    if (c.constructor.name === "ScanCommand") return ++pages === 1 ? { Items: candidates, LastEvaluatedKey: { id: "cursor" } } : { Items: [chosen] };
    assert.deepEqual(c.input.Key, { id: "eligible" });
    return { Attributes: { ...chosen, state: "leased", leaseId: c.input.ExpressionAttributeValues[":lid"] } };
  });
  const out = await queue.claim(spark); assert.equal(out.id, "eligible"); assert.ok(out.leaseId);
  assert.deepEqual(calls[1].ExclusiveStartKey, { id: "cursor" });
  const scan = calls[0], claim = calls.at(-1);
  assert.equal(claim.ConditionExpression, `${scan.FilterExpression} AND #s = :q`);
  assert.match(claim.ConditionExpression, /priority >= :minp/); assert.match(claim.ConditionExpression, /priority <= :maxp/);
  assert.match(claim.ConditionExpression, /#provider = :provider/); assert.match(claim.ConditionExpression, /#payload\.#purpose = :purpose/);
  assert.equal(claim.ExpressionAttributeNames["#payload"], "payload");
  assert.equal(claim.ExpressionAttributeValues[":purpose"], "backfill");
  assert.equal(claim.ExpressionAttributeValues[":maxp"], 0);
});
test("claim race after priority promotion fails fence and moves to next eligible row", async () => {
  const claims = [], first = job({ id: "raced" }), second = job({ id: "next", enqueuedAt: "2026-12-11" });
  const queue = makeQueue(async c => {
    if (c.constructor.name === "ScanCommand") return { Items: [first, second] };
    claims.push(c.input);
    assert.equal(c.input.ExpressionAttributeValues[":maxp"], 0);
    assert.match(c.input.ConditionExpression, /priority <= :maxp/);
    if (c.input.Key.id === "raced") throw conflict();
    return { Attributes: { ...second, state: "leased", leaseId: c.input.ExpressionAttributeValues[":lid"] } };
  });
  assert.equal((await queue.claim(spark)).id, "next"); assert.equal(claims.length, 2);
});
test("expired eligible lease is reclaimed; EC2 minimum1 excludes priority0", async () => {
  const old = job({ state: "leased", leaseExpiresAt: 99, leaseId: "old-fence" });
  const queue = makeQueue(async c => c.constructor.name === "ScanCommand" ? { Items: [old] } : { Attributes: { ...old, leaseId: c.input.ExpressionAttributeValues[":lid"] } });
  const out = await queue.claim(spark); assert.notEqual(out.leaseId, "old-fence");
  assert.equal(await queue.claim({ minPriority: 1, now: 100 }), null);
});
test("claim provider errors propagate, not treated as empty queue", async () => {
  const queue = makeQueue(async () => { throw new Error("offline"); });
  await assert.rejects(queue.claim(spark), /offline/);
});
test("claim losing its only eligible row returns null, never steals the winning lease", async () => {
  const queue = makeQueue(async c => {
    if (c.constructor.name === "ScanCommand") return { Items: [job()] };
    assert.equal(c.input.ExpressionAttributeValues[":maxp"], 0);
    assert.match(c.input.ConditionExpression, /leaseExpiresAt <= :now/);
    throw conflict();
  });
  assert.equal(await queue.claim(spark), null);
});
test("completion and failure still reject stale leaseId after a reclaim", async () => {
  for (const method of ["complete", "fail"]) {
    const current = job({ state: "leased", leaseId: "winning-fence", leaseExpiresAt: 999999 });
    const queue = makeQueue(async c => {
      if (c.constructor.name === "GetCommand") return { Item: structuredClone(current) };
      assert.equal(c.input.ConditionExpression, "leaseId = :mine");
      if (c.input.ExpressionAttributeValues[":mine"] !== current.leaseId) throw conflict();
      return {};
    });
    await assert.rejects(queue[method](current.id, "stale-fence", "failure"), { code: "stale_lease" });
    await queue[method](current.id, "winning-fence", "failure");
  }
});
