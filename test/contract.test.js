// @ts-check
// Seam contract: the same scenarios run against the service's local stores and the
// AWS stores here, so the AWS adapter cannot quietly diverge.
//
// AWS runs against local emulators only, never a real account:
//   S3:       docker run -d -p 19090:9090 -e initialBuckets=aerobeat-test adobe/s3mock
//   DynamoDB: docker run -d -p 18000:8000 amazon/dynamodb-local
// If they are not reachable the AWS half is skipped loudly, not silently passed.

import assert from "node:assert/strict";
import { suite, test, expectCode } from "../scripts/run-tests.js";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createAwsStores } from "../src/index.js";

const S = (p) => new URL(`../../aerobeat-bsgen-service/src/${p}`, import.meta.url).href;
const { createLocalBlobStore } = await import(S("local/blob-store.js"));
const { createLocalCatalogStore } = await import(S("local/catalog-store.js"));
const { createLocalQueueStore } = await import(S("local/queue-store.js"));
const { createLocalTakedownStore } = await import(S("local/takedown-store.js"));
const { createLocalUsageStore } = await import(S("local/usage-store.js"));
const { createLocalAthleteStore } = await import(S("local/athlete-store.js"));
const { createLocalSettingsStore, createLocalPickStore, createLocalPlaylistStore, createLocalActivityStore, createLocalRatingStore } = await import(S("local/settings-picks.js"));
const { SEAM_METHODS, assertSeamBundle } = await import(S("seams/contracts.js"));

const EMU = { s3: process.env.S3_ENDPOINT ?? "http://127.0.0.1:19090", ddb: process.env.DDB_ENDPOINT ?? "http://127.0.0.1:18000" };
const fake = { accessKeyId: "test", secretAccessKey: "test" };

async function reachable(url) {
  try { await fetch(url, { signal: AbortSignal.timeout(2000) }); return true; } catch { return false; }
}

async function localStores() {
  const root = await mkdtemp(join(tmpdir(), "seam-local-"));
  return {
    blobs: createLocalBlobStore({ root: join(root, "b") }),
    catalog: createLocalCatalogStore({ root: join(root, "c") }),
    queue: createLocalQueueStore({ root: join(root, "q") }),
    takedowns: createLocalTakedownStore({ root: join(root, "t") }),
    usage: createLocalUsageStore({ root: join(root, "u") }),
    athletes: createLocalAthleteStore({ root: join(root, "a") }),
    settings: createLocalSettingsStore({ root: join(root, "s") }),
    picks: createLocalPickStore({ root: join(root, "p") }),
    playlistStore: createLocalPlaylistStore({ root: join(root, "pl") }),
    activity: createLocalActivityStore({ root: join(root, "act") }),
    ratings: createLocalRatingStore({ root: join(root, "rt") }),
  };
}

async function awsStores() {
  const run = randomUUID().slice(0, 8);
  return createAwsStores({
    bucket: "aerobeat-test",
    tables: { catalog: `catalog-${run}`, queue: `queue-${run}`, takedowns: `takedowns-${run}`, usage: `usage-${run}`, athletes: `athletes-${run}`, meta: `meta-${run}`, activity: `activity-${run}` },
    s3: { endpoint: EMU.s3, region: "us-east-1", forcePathStyle: true, credentials: fake },
    dynamo: { endpoint: EMU.ddb, region: "us-east-1", credentials: fake },
  });
}

const awsUp = (await reachable(EMU.s3)) && (await reachable(EMU.ddb));
if (awsUp) {
  const { S3Client, CreateBucketCommand } = await import("@aws-sdk/client-s3");
  const s3 = new S3Client({ endpoint: EMU.s3, region: "us-east-1", forcePathStyle: true, credentials: fake });
  await s3.send(new CreateBucketCommand({ Bucket: "aerobeat-test" })).catch(() => {});
}
if (!awsUp) console.log(`  SKIP aws: emulators not reachable at ${EMU.s3} / ${EMU.ddb}`);
const targets = /** @type {[string, () => Promise<any>][]} */ ([["local", localStores], ...(awsUp ? [["aws", awsStores]] : [])]);

const spec = { intermediateKey: "k", provider: "beatsaver", mapId: "a", inputDigest: "d", priority: 1 };

for (const [name, make] of targets) {
  suite(`seam contract (${name})`);

  test("implements every seam method", async () => {
    const s = await make();
    assertSeamBundle({ BlobStore: s.blobs, CatalogStore: s.catalog, QueueStore: s.queue, ComputeRunner: { run() {}, capacity() {}, weightsHash() {} } });
    void SEAM_METHODS;
  });

  test("blobs: put/get/has/list/delete round-trip and traversal is refused", async () => {
    const { blobs } = await make();
    const p = `t-${randomUUID()}/`;
    const ref = await blobs.put(`${p}a.zip`, new Uint8Array([1, 2, 3]));
    assert.equal(ref.bytes, 3);
    assert.deepEqual(Array.from(/** @type {Uint8Array} */ (await blobs.get(`${p}a.zip`))), [1, 2, 3]);
    assert.equal(await blobs.has(`${p}a.zip`), true);
    assert.equal(await blobs.get(`${p}missing.zip`), null);
    await blobs.put(`${p}b.zip`, new Uint8Array([4]));
    assert.equal((await blobs.list(p)).length, 2);
    await blobs.delete(`${p}a.zip`);
    assert.equal(await blobs.has(`${p}a.zip`), false);
    await assert.rejects(() => blobs.put("../escape", new Uint8Array([1])), /escapes the store root/);
  });

  test("catalog: get, list by map and by intermediate, delete", async () => {
    const { catalog } = await make();
    await catalog.putChart({ chartKey: "c1", intermediateKey: "i1", provider: "beatsaver", mapId: "m", packageBlobKey: "x" });
    await catalog.putChart({ chartKey: "c2", intermediateKey: "i1", provider: "beatsaver", mapId: "m", packageBlobKey: "y" });
    assert.equal((await catalog.getChart("c1"))?.packageBlobKey, "x");
    assert.equal((await catalog.listByMap("beatsaver", "m")).length, 2);
    assert.equal((await catalog.listByIntermediate("i1")).length, 2);
    await catalog.deleteChart("c1");
    assert.equal(await catalog.getChart("c1"), null);
  });

  test("queue: idempotent enqueue, priority then age", async () => {
    const { queue } = await make();
    const a = await queue.enqueue(spec);
    assert.equal((await queue.enqueue(spec)).id, a.id);
    await new Promise((r) => setTimeout(r, 5));
    await queue.enqueue({ ...spec, intermediateKey: "hi", priority: 3 });
    assert.equal((await queue.claim({ leaseMs: 60_000 }))?.intermediateKey, "hi");
    assert.equal((await queue.claim({ leaseMs: 60_000 }))?.intermediateKey, "k");
    assert.equal(await queue.claim({ leaseMs: 60_000 }), null, "live leases block further claims");
  });

  test("queue: a stale lease cannot complete or fail (the fence)", async () => {
    const { queue } = await make();
    await queue.enqueue(spec);
    const t0 = Date.now();
    const first = await queue.claim({ leaseMs: 1000, now: t0 });
    const second = await queue.claim({ leaseMs: 1000, now: t0 + 5000 });
    assert.ok(first && second && first.id === second.id && first.leaseId !== second.leaseId);
    assert.equal(second.attempts, 2);
    await expectCode(() => queue.complete(first.id, first.leaseId), "stale_lease", "late complete");
    await expectCode(() => queue.fail(first.id, first.leaseId, "x"), "stale_lease", "late fail");
    await queue.complete(second.id, second.leaseId);
    assert.equal((await queue.get(second.id))?.state, "done");
  });

  test("queue: heartbeat extends a live lease and never resurrects a lapsed one", async () => {
    const { queue } = await make();
    await queue.enqueue(spec);
    const t0 = Date.now();
    const c = await queue.claim({ leaseMs: 1000, now: t0 });
    assert.ok(await queue.heartbeat(c.id, 5000, t0 + 500));
    assert.equal(await queue.claim({ leaseMs: 1000, now: t0 + 3000 }), null);
    assert.equal(await queue.heartbeat(c.id, 5000, t0 + 60_000), null);
  });

  test("queue: a failed item is re-queued on a new request, keeping attempts", async () => {
    const { queue } = await make();
    const item = await queue.enqueue(spec);
    const c = await queue.claim({ leaseMs: 1000 });
    await queue.fail(item.id, c.leaseId, "transient");
    const again = await queue.enqueue(spec);
    assert.equal(again.id, item.id);
    assert.equal(again.state, "queued");
    assert.equal((await queue.claim({ leaseMs: 1000 }))?.attempts, 2);
  });

  test("takedowns: tombstone, lift, and an ordered audit trail", async () => {
    const { takedowns } = await make();
    await takedowns.put({ provider: "beatsaver", mapId: "m", reason: "dmca", actor: "admin", createdAt: new Date().toISOString() }, { removedCharts: ["c1"] });
    assert.equal((await takedowns.get("beatsaver", "m"))?.reason, "dmca");
    assert.equal(await takedowns.lift("beatsaver", "m", "admin", "counter-notice"), true);
    assert.equal(await takedowns.get("beatsaver", "m"), null);
    assert.equal(await takedowns.lift("beatsaver", "m", "admin", "again"), false);
    const log = await takedowns.auditLog();
    assert.deepEqual(log.map((e) => [e.action, e.reason]), [["takedown", "dmca"], ["lift", "counter-notice"]]);
  });

  test("usage: charges accumulate per subject and youtube counts per hour", async () => {
    const { usage } = await make();
    await usage.charge("a", { cold: 1, youtube: 1 });
    await usage.charge("a", { cold: 1, youtube: 0 });
    assert.deepEqual(await usage.read("a"), { coldToday: 2, youtubeThisHour: 1 });
    assert.deepEqual(await usage.read("b"), { coldToday: 0, youtubeThisHour: 0 });
  });

  test("athletes: identity maps to one athlete; tier, billing ref and email lookup", async () => {
    const { athletes } = await make();
    const a = await athletes.findOrCreateByIdentity("test:amy", "Amy@X.y");
    assert.equal(a.tier, "free");
    assert.equal((await athletes.findOrCreateByIdentity("test:amy")).athleteId, a.athleteId);
    await athletes.setTier(a.athleteId, "paid");
    await athletes.setBillingRef(a.athleteId, "cus_1");
    await athletes.setSubscription(a.athleteId, { subscriptionId: "sub_1", status: "active", currentPeriodEnd: "2027-01-01T00:00:00.000Z", cancelAtPeriodEnd: false, priceId: "price_1", eventAt: 1 });
    const g = await athletes.get(a.athleteId);
    assert.equal(g?.tier, "paid"); assert.equal(g?.billingRef, "cus_1");
    assert.deepEqual(g?.subscription, { subscriptionId: "sub_1", status: "active", currentPeriodEnd: "2027-01-01T00:00:00.000Z", cancelAtPeriodEnd: false, priceId: "price_1", eventAt: 1 });
    assert.equal((await athletes.findByEmail("amy@x.y"))?.athleteId, a.athleteId);
    assert.equal(await athletes.get("nope"), null);
    await assert.rejects(() => athletes.setTier("nope", "paid"));
  });

  test("settings and picks: defaults, overrides, first-pick counting", async () => {
    const { settings, picks } = await make();
    assert.equal((await settings.all())["tiers.paid.dailyNewSongs"], 12);
    await settings.set({ "tiers.paid.dailyNewSongs": 15 });
    assert.equal((await settings.all())["tiers.paid.dailyNewSongs"], 15);
    assert.equal(await picks.add("a", "beatsaver:1", "pick"), true);
    assert.equal(await picks.add("a", "beatsaver:1", "pick"), false, "second pick of the same song is not new");
    await picks.add("a", "beatsaver:2", "daily");
    assert.equal(await picks.countedToday("a"), 1, "only counted picks");
    assert.equal(await picks.has("a", "beatsaver:2"), true);
  });

  test("playlist store and library: put/get/all, day slots, library list", async () => {
    const { playlistStore: st, picks } = await make();
    await st.put({ id: "p1", title: "P", songs: [{ provider: "beatsaver", mapId: "a" }], status: "draft", log: [] });
    assert.equal((await st.get("p1"))?.title, "P");
    assert.equal((await st.all()).length, 1);
    await st.setDay("2026-12-10", "p1"); assert.equal(await st.getDay("2026-12-10"), "p1");
    await st.setDay("2026-12-10", null); assert.equal(await st.getDay("2026-12-10"), null);
    await picks.add("lib", "beatsaver:z", "pick");
    assert.deepEqual((await picks.list("lib")).map((x) => x.song), ["beatsaver:z"]);
  });

  test("activity store: add, per-athlete recent, all since, caches", async () => {
    const { activity: a } = await make();
    await a.add({ athleteId: "x", at: "2026-12-01T00:00:00.000Z", id: "2026-12-01T00:00:00.000Z#a", kind: "song_play", song: "beatsaver:1" });
    await a.add({ athleteId: "y", at: "2026-12-01T01:00:00.000Z", id: "2026-12-01T01:00:00.000Z#b", kind: "playlist_play", playlist: "p" });
    assert.equal((await a.recent("x", "2026-11-01")).length, 1);
    assert.equal((await a.since("2026-11-01")).length, 2);
    await a.putPopularity("30d", [{ kind: "playlist", id: "p", athletes: 1 }]);
    assert.equal((await a.getPopularity("30d")).rows[0].id, "p");
    await a.putSongInfo("beatsaver:1", { bpm: 120 }); assert.equal((await a.getSongInfo("beatsaver:1")).bpm, 120);
    // bfbg.50: removing one history run touches only the named events of that athlete.
    await a.add({ athleteId: "x", at: "2026-12-02T00:00:00.000Z", id: "2026-12-02T00:00:00.000Z#c", kind: "song_play", song: "beatsaver:2" });
    await a.removeEvents("y", ["2026-12-01T00:00:00.000Z#a"]);
    await a.removeEvents("x", ["2026-12-01T00:00:00.000Z#a"]);
    assert.deepEqual((await a.recent("x", "2026-11-01")).map((e) => e.id), ["2026-12-02T00:00:00.000Z#c"]);
    assert.equal((await a.recent("y", "2026-11-01")).length, 1);
  });

  test("rating store: get/put round trip", async () => {
    const { ratings } = await make();
    assert.equal(await ratings.get("x"), null);
    await ratings.put("x", { ratings: { "flow-vr": { R: 3.1, sigma: 1.2, sections: 4 } }, playSeconds30d: { "flow-vr": 200 } });
    assert.equal((await ratings.get("x")).ratings["flow-vr"].R, 3.1);
  });
}
