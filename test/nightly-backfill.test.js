import assert from 'node:assert/strict';
import { suite, test } from '../scripts/run-tests.js';
import { createNightlyBackfill, preserveTerminalJobs, reserveNightlyAdmission, createNightlyAlert, runNightly, STATE_KEY } from '../src/nightly-backfill.js';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalQueueStore } from '../../aerobeat-bsgen-service/src/local/queue-store.js';
import { createNightlySongEligibility } from '../src/nightly-song-eligibility.js';

suite('nightly default reconciliation (offline source fixtures only)');
const g = 'a'.repeat(64), c = 'b'.repeat(64);
const identity = { generatorFingerprint: g, converterFingerprint: c };
const ref = mapId => ({ provider: 'beatsaver', mapId });
function fixture({ count = 1, ready = false, stored = null, jobs = [], incompatible = false, badPackage = false, blocked = [], privateIds = [], inspectCap = 128, clock } = {}) {
  const rows = Array.from({ length: count }, (_, i) => ({ ...ref(String(i).padStart(3, '0')), inputDigest: 'digest', createdAt: '2026-12-01' }));
  const records = new Map(), calls = [], gets = [], alerts = [], writes = [];
  let state = stored, launched = 0;
  const admissions = new Map();
  const chartKey = r => r.mapId.padEnd(64, 'c');
  function putReady(r) { records.set(chartKey(r), { ...r, chartKey: chartKey(r), packageBlobKey: `converted/${r.mapId}`, generatorFingerprint: g, converterFingerprint: c }); }
  if (ready) rows.forEach(putReady);
  const queue = { list: async () => jobs, findByKey: async k => jobs.find(j => j.intermediateKey === k) ?? null };
  const deps = {
    identity, workerIdentity: incompatible ? {} : { ...identity, minPriority: 0 },
    reserveAdmission: async (day, cap) => { const n = admissions.get(day) ?? 0; if (n >= cap) return false; admissions.set(day, n + 1); return true; },
    keysFor: r => ({ chartKey: chartKey(r), intermediateKey: `i-${r.mapId}` }),
    catalogRows: async () => rows, catalog: { getChart: async k => records.get(k) ?? null }, blobs: { has: async () => true }, queue,
    pipeline: { submit: async (r, recipe, options) => {
      calls.push({ r, recipe, options });
      const job = { id: `job-${r.mapId}`, intermediateKey: `i-${r.mapId}`, state: 'queued', enqueuedAt: '2026-12-08T07:30:00Z' };
      jobs.push(job); return { state: 'queued', fresh: true, jobId: job.id };
    } },
    playlists: { today: async () => '2026-12-08', store: {
      getDay: async d => `custom-${d}`, get: async id => ({ id, status: 'scheduled', date: id.slice(7), songs: [ref('000')] }), all: async () => [] } },
    settings: { all: async () => ({ 'daily.releaseHourUtc': 5 }) },
    kv: { get: async () => state, put: async (k, v) => { assert.equal(k, STATE_KEY); writes.push(v); state = v; } },
    eligible: async r => !privateIds.includes(r.mapId), takenDown: async r => blocked.includes(r.mapId),
    getJson: async path => {
      gets.push(path);
      if (path.endsWith('/package')) { if (badPackage) throw new Error(`${path}: HTTP 404`); return { schema: 'aerobeat/generated-converted-charts', version: 1, packages: [{ package: {} }] }; }
      return { cache: 'hit', ...ref('000'), chartKey: chartKey(ref('000')), packageSha256: 'd'.repeat(64) };
    },
    launch: async () => { launched++; return { launched: true, live: 0 }; }, alert: async r => alerts.push(r),
    inspectCap, now: clock ?? (() => Date.parse('2026-12-08T07:30:00Z')),
  };
  return { run: createNightlyBackfill(deps), deps, rows, calls, gets, alerts, records, writes, putReady, jobs,
    get state() { return state; }, get launched() { return launched; } };
}

test('completed unchanged default does not submit or sweep general catalog', async () => {
  const f = fixture({ count: 12, ready: true, stored: { target: JSON.stringify(identity), reconciled: true } });
  const r = await f.run();
  assert.equal(f.calls.length, 0); assert.equal(r.inspected, 1); assert.equal(r.reconciled, true);
  assert.equal(f.gets.length, 2); assert.equal(f.launched, 0);
});

test('new default admits missing only once and caps first batch at eight', async () => {
  const f = fixture({ count: 20 });
  const r = await f.run();
  assert.equal(f.calls.length, 8); assert.equal(r.queued, 8); assert.equal(r.remainingCatalog, 12);
  assert.equal(r.reconciled, false); assert.equal(f.state.reconciled, false);
  assert.equal(f.launched, 1);
  for (const call of f.calls) { assert.deepEqual(call.recipe, {}); assert.deepEqual(call.options, { priority: 0, purpose: 'backfill' }); }
  assert.equal(new Set(f.calls.map(x => x.r.mapId)).size, 8);
});

test('repeat invocations cannot exceed eight reservations per release-calendar night; next night resumes', async () => {
  const f = fixture({ count: 20 }); await f.run();
  const repeated = await f.run();
  assert.equal(f.calls.length, 8); assert.equal(repeated.submitted, 0); assert.equal(repeated.nightlyBudgetExhausted, true);
  assert.equal(repeated.reconciled, false);
  f.deps.playlists.today = async () => '2026-12-09';
  const next = await f.run(); assert.equal(f.calls.length, 16); assert.equal(next.submitted, 8);
});

test('nightly reservation uses one conditional native update and only cap conflicts return false', async () => {
  let command;
  assert.equal(await reserveNightlyAdmission({ send: async c => { command = c; } }, 'existing-meta', '2026-12-08', 8), true);
  assert.equal(command.constructor.name, 'UpdateCommand');
  assert.equal(command.input.TableName, 'existing-meta');
  assert.deepEqual(command.input.Key, { pk: 'kv#nightly-default-backfill-budget#2026-12-08' });
  assert.equal(command.input.ConditionExpression, 'attribute_not_exists(#n) OR #n < :cap');
  assert.equal(command.input.ExpressionAttributeValues[':cap'], 8);
  assert.equal(command.input.ExpressionAttributeValues[':one'], 1);
  assert.equal(await reserveNightlyAdmission({ send: async () => { throw Object.assign(new Error(), { name: 'ConditionalCheckFailedException' }); } }, 'existing-meta', '2026-12-08', 8), false);
  await assert.rejects(() => reserveNightlyAdmission({ send: async () => { throw new Error('access denied'); } }, 'existing-meta', '2026-12-08', 8), /access denied/);
});

test('repeat tick joins existing queued work instead of duplicating jobs', async () => {
  const f = fixture({ count: 2 });
  await f.run(); const r = await f.run();
  assert.equal(f.calls.length, 2); assert.equal(r.queued, 0); assert.equal(r.joined, 2); assert.equal(r.reconciled, false);
});

test('unfinished scan resumes and only marks reconciled after ready packages across a complete pass', async () => {
  const f = fixture({ count: 6, ready: true, inspectCap: 3 });
  assert.equal((await f.run()).reconciled, false);
  assert.equal((await f.run()).reconciled, false);
  assert.equal((await f.run()).reconciled, true);
  assert.deepEqual(f.state.lastReconciledIdentity, identity); assert.equal(f.calls.length, 0);
});

test('public only; private, unavailable and tombstoned references excluded', async () => {
  const f = fixture({ count: 4, blocked: ['001'], privateIds: ['002'] });
  f.rows.push({ provider: 'upload', mapId: 'private', inputDigest: 'digest' });
  const r = await f.run();
  assert.equal(r.excluded, 3); assert.deepEqual(f.calls.map(c => c.r.mapId), ['000', '003']);
});

test('terminal or unknown jobs never resubmitted; queued and healthy leased jobs join', async () => {
  const jobs = ['done', 'failed', 'unknown', 'queued', 'leased'].map((state, i) => ({ id: `j${i}`, state, intermediateKey: `i-${String(i).padStart(3, '0')}`, enqueuedAt: '2026-12-08T07:30:00Z', leaseExpiresAt: Date.parse('2026-12-08T07:40:00Z') }));
  const f = fixture({ count: 5, jobs }); const r = await f.run();
  assert.equal(f.calls.length, 0); assert.equal(r.joined, 2);
  assert.equal(r.failures.filter(s => s.includes('operator action')).length, 3);
  assert(!r.failures.some(s => s.includes('stale')));
});

test('terminal preservation applies even if a terminal row appears during submit', async () => {
  for (const state of ['done', 'failed', 'unknown', 'leased', 'queued']) {
    let writes = 0; const old = { state };
    const queue = preserveTerminalJobs({ findByKey: async () => old, enqueue: async () => { writes++; } });
    assert.equal(await queue.enqueue({ intermediateKey: 'i' }), old); assert.equal(writes, 0);
  }
});

test('Daily checks both public BeatSaver defaults but rejects other generators and converters', async () => {
  const analyzed = '1'.repeat(64);
  for (const [generator, converter, valid] of [[g, c, true], [analyzed, c, true], ['2'.repeat(64), c, false], [analyzed, g, false]]) {
    const f = fixture({ ready: true });
    const record = f.records.values().next().value;
    Object.assign(record, { generatorFingerprint: generator, converterFingerprint: converter });
    const run = createNightlyBackfill({ ...f.deps, analyzedFingerprint: analyzed });
    const result = await run({ dryRun: true });
    assert.equal(result.failures.some(s => s.includes('metadata default identity mismatch')), !valid);
    assert.equal(f.gets.some(path => path.endsWith('/package')), valid);
    assert.deepEqual(result.identity, identity);
  }
});

test('tomorrow package 404 is an operational alert, not ready', async () => {
  const f = fixture({ ready: true, badPackage: true }); const r = await f.run();
  assert.equal(r.reconciled, false); assert(r.failures.some(s => s.includes('/package: HTTP 404')));
  assert.equal(f.alerts.length, 1); assert.equal(f.calls.length, 0);
  assert.deepEqual(r.calendar, { current: '2026-12-08', next: '2026-12-09', currentRelease: '2026-12-08T05:00:00.000Z', nextRelease: '2026-12-09T05:00:00.000Z' });
});

test('readiness uses exact calendar owner and alerts a missing current day, no archive fallback', async () => {
  const f = fixture({ ready: true }); f.deps.playlists.store.getDay = async d => d === '2026-12-08' ? null : 'custom-2026-12-09';
  const r = await f.run(); assert(r.failures.some(s => s.includes('current release missed'))); assert.equal(r.reconciled, false);
});

test('incompatible worker does not admit and reports concrete failure', async () => {
  const f = fixture({ incompatible: true }); const r = await f.run();
  assert.equal(f.calls.length, 0); assert.equal(f.launched, 0); assert(r.failures.some(s => s.includes('incompatible')));
});

test('dry/readiness makes no enqueue, metastore, notification or launcher writes', async () => {
  const f = fixture(); const r = await f.run({ dryRun: true });
  assert.equal(r.dryRun, true); assert.equal(f.calls.length + f.writes.length + f.alerts.length + f.launched, 0);
});

test('stale queue, expired lease and launch failure are visible', async () => {
  const f = fixture({ jobs: [{ id: 'stale', state: 'queued', enqueuedAt: '2026-12-07T07:00:00Z' }, { id: 'dead', state: 'leased', leaseExpiresAt: 0 }] });
  f.deps.launch = async () => ({ error: 'capacity unavailable' });
  const r = await createNightlyBackfill(f.deps)();
  for (const word of ['stale queued stale', 'stale worker lease dead', 'worker launch failed']) assert(r.failures.some(s => s.includes(word)));
});

test('missing catalog blob alerts without submit falsely reporting a cached done record', async () => {
  const f = fixture({ count: 2, ready: true }); f.deps.blobs.has = async () => false;
  const r = await createNightlyBackfill(f.deps)();
  assert.equal(f.calls.length, 0); assert.equal(r.ready, 0); assert.equal(r.reconciled, false);
  assert(r.failures.some(s => s.includes('missing package blob'))); assert.equal(f.alerts.length, 1);
});

test('launch failure cannot advance successful reconciliation state', async () => {
  const f = fixture({ ready: true, jobs: [{ id: 'other', state: 'queued', enqueuedAt: '2026-12-08T07:30:00Z' }] });
  f.deps.launch = async () => ({ error: 'capacity unavailable' });
  const r = await createNightlyBackfill(f.deps)();
  assert.equal(r.reconciled, false); assert.equal(f.state.reconciled, false); assert.equal(f.state.lastReconciledIdentity, null);
});

test('incompatible new default preserves prior target and progress', async () => {
  const old = { target: 'old-target', cursor: 13, reconciled: true, lastReconciledIdentity: { old: true } };
  const f = fixture({ incompatible: true, stored: old }); await f.run();
  assert.equal(f.state.target, old.target); assert.equal(f.state.cursor, 13); assert.deepEqual(f.state.lastReconciledIdentity, { old: true });
  assert(f.state.lastCheckedAt); assert.equal(f.state.lastReport.reconciled, false);
});

for (const failureAt of ['store', 'fetch setup', 'fetch']) {
  test(`${failureAt} failure notifies configured recipient once then delivers; dry run emits/writes nothing`, async () => {
    for (const dryRun of [false, true]) {
      const f = fixture({ ready: true }); const effects = [];
      const notify = { opsNightly: async m => { effects.push(['queue', m]); }, deliver: async () => { effects.push(['deliver']); } };
      const alert = createNightlyAlert({ notify, log: () => effects.push(['log']) });
      f.deps.alert = alert;
      if (failureAt === 'store') f.deps.settings.all = async () => { throw new Error('store unavailable'); };
      if (failureAt === 'fetch setup') f.deps.catalogRows = async () => { throw new Error('fetch setup unavailable'); };
      if (failureAt === 'fetch') f.deps.getJson = async () => { throw new Error('fetch unavailable'); };
      const result = await runNightly({ reconcile: createNightlyBackfill(f.deps), alert, notify,
        referrals: { run: async () => effects.push(['referrals']) }, dmca: { run: async () => effects.push(['dmca']) } }, { dryRun });
      assert.equal(result.backfill.reconciled, false);
      if (dryRun) { assert.deepEqual(effects, []); assert.equal(f.writes.length + f.calls.length + f.launched, 0); }
      else {
        assert.equal(effects.filter(e => e[0] === 'queue').length, 1);
        assert.deepEqual(Object.keys(effects.find(e => e[0] === 'queue')[1]), ['text'], 'nightly cannot supply a recipient or subject');
        assert.match(effects.find(e => e[0] === 'queue')[1].text, /unavailable/);
        assert.deepEqual(effects.map(e => e[0]), ['log', 'queue', 'referrals', 'dmca', 'deliver']);
      }
    }
  });
}

async function alertText(f, options) {
  let text;
  const alert = createNightlyAlert({ notify: { opsNightly: async m => { text = m.text; } }, log: () => {} });
  await createNightlyBackfill({ ...f.deps, alert })(options);
  return text;
}

test('queue findings are counted beyond the diagnostic sample, not reported as daily failures', async () => {
  const jobs = Array.from({ length: 15125 }, (_, i) => ({ id: `raw-${i}`, state: 'queued', enqueuedAt: 'invalid' }));
  jobs.push({ id: 'expired', state: 'leased', leaseExpiresAt: 0 });
  const text = await alertText(fixture({ ready: true, jobs }));
  const [summary, details] = text.split('\n\nTechnical details:\n');
  assert.match(summary, /^AT RISK/);
  assert.match(summary, /Affected dates: none identified \(checked: 2026-12-08, 2026-12-09\)/);
  assert.match(summary, /Default daily song checks passed/);
  assert.match(summary, /backend team: Check queue/);
  assert.match(summary, /15,126.*\n.*15,125.*\nExpired worker leases: 1/);
  assert.doesNotMatch(summary, /raw-/);
  assert.match(details, /^First 16 findings:/);
  assert.equal(details.match(/raw-/g).length, 16);
  assert.match(details, /raw-15$/);
});

test('distinguish missing schedule, unverified songs, and a silent clean run', async () => {
  const f = fixture({ ready: true });
  f.deps.playlists.store.getDay = async date => date.endsWith('09') ? null : `custom-${date}`;
  assert.match(await alertText(f), /^BROKEN.*\nAffected dates: 2026-12-09 \(checked:/);
  for (const text of [await alertText(fixture({ ready: true, badPackage: true })), await alertText(fixture({ ready: true }), { budgetMs: 0 })]) {
    assert.match(text, /^AT RISK.*\nAffected dates: 2026-12-08, 2026-12-09/);
    assert.match(text, /Some daily songs may not load/);
  }
  assert.equal(await alertText(fixture({ ready: true })), undefined);
});

test('shared alert handles an exception without calendar fields', async () => {
  const messages = [];
  const alert = createNightlyAlert({ notify: { opsNightly: async m => messages.push(m) }, log: () => {} });
  await alert(new Error('unexpected store failure'));
  assert.equal(messages.length, 1); assert.match(messages[0].text, /unexpected store failure/);
});

test('source worker template drains priority zero while athlete priority one is still claimed first', async () => {
  const template = await readFile(new URL('../ops/worker-template.sh', import.meta.url), 'utf8');
  const minPriority = Number(template.match(/^MIN_PRIORITY=(\d+)$/m)?.[1]);
  assert.equal(minPriority, 0);
  const root = await mkdtemp(join(tmpdir(), 'nightly-priority-'));
  try {
    const queue = createLocalQueueStore({ root });
    const backfill = await queue.enqueue({ intermediateKey: 'backfill', provider: 'beatsaver', mapId: 'backfill', inputDigest: 'x', priority: 0 });
    const athlete = await queue.enqueue({ intermediateKey: 'athlete', provider: 'beatsaver', mapId: 'athlete', inputDigest: 'x', priority: 1 });
    const first = await queue.claim({ minPriority }); assert.equal(first.id, athlete.id);
    await queue.complete(first.id, first.leaseId);
    const second = await queue.claim({ minPriority }); assert.equal(second.id, backfill.id);
  } finally { await rm(root, { recursive: true, force: true }); }
});

// Stub only HTTP/store boundaries: the production helper calls actual fetchSongInfo.
async function withProvider(options, check) {
  const original = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    assert(init.signal instanceof AbortSignal, 'existing provider timeout required');
    if (options.timeout) throw Object.assign(new Error('provider timeout'), { name: 'TimeoutError' });
    if (String(url).startsWith('https://api.beatsaver.com/')) {
      if (options.metadata404) return new Response('', { status: 404 });
      return new Response(JSON.stringify({ metadata: { bpm: 120, songName: 'public fixture' }, nsfw: options.nsfw,
        versions: options.noVersion ? [] : [{ downloadURL: 'https://fixture.invalid/archive.zip', diffs: [] }] }));
    }
    assert.equal(init.headers.range, 'bytes=0-0');
    return new Response('x', { status: options.archive404 ? 404 : 206 });
  };
  try { await check(calls); } finally { globalThis.fetch = original; }
}

const legacyInfo = { title: 'legacy fixture', bpm: 120, tags: ['electronic'], nsfw: false };

test('nightly allows unknown ratings cold and warm but rejects explicit cache flags', async () => {
  await withProvider({}, async calls => {
    for (const cached of [null, { available: true, explicit: 'unknown' }, { available: true, explicit: true, nsfw: false }]) {
      const eligible = createNightlySongEligibility({ activity: { getSongInfo: async () => cached }, now: () => 0 });
      assert.equal(await eligible(ref('abc'), 9000), cached?.explicit !== true);
    }
    assert.equal(calls.length, 2);
  });
});

test('nightly actual eligibility resolves missing legacy availability only through fresh verified metadata AND archive', async () => {
  await withProvider({}, async calls => {
    const cached = structuredClone(legacyInfo);
    const eligible = createNightlySongEligibility({ activity: { getSongInfo: async song => { assert.equal(song, 'beatsaver:abc'); return cached; } }, now: () => 0 });
    assert.equal(await eligible(ref('ABC'), 8000), true);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, 'https://api.beatsaver.com/maps/id/abc');
    assert.deepEqual(cached, legacyInfo, 'legacy cache is not mutated');
  });
});

test('B2 cold cache null for beatsaver:15c6 is UNKNOWN and requires actual fresh provider verification', async () => {
  for (const options of [{}, { metadata404: true }, { timeout: true }]) {
    await withProvider(options, async calls => {
      const eligible = createNightlySongEligibility({ activity: {
        getSongInfo: async song => { assert.equal(song, 'beatsaver:15c6'); return null; },
        putSongInfo: async () => assert.fail('cold-cache dry check must not write metadata'),
      }, now: () => 0 });
      assert.equal(await eligible(ref('15c6'), 9000), !options.metadata404 && !options.timeout);
      assert.equal(calls[0].url, 'https://api.beatsaver.com/maps/id/15c6');
      assert.equal(calls.length, options.metadata404 || options.timeout ? 1 : 2);
    });
  }
});

test('nightly explicit unavailable/NSFW and malformed availability reject without fresh probes; known public stays eligible', async () => {
  await withProvider({}, async calls => {
    for (const info of [{ available: false }, { available: false, nsfw: false }, { nsfw: true }, { available: true, nsfw: true }, { available: 'true' }]) {
      const eligible = createNightlySongEligibility({ activity: { getSongInfo: async () => info }, now: () => 0 });
      assert.equal(await eligible(ref('abc'), 9000), false);
    }
    const eligible = createNightlySongEligibility({ activity: { getSongInfo: async () => ({ available: true, nsfw: false }) } });
    assert.equal(await eligible(ref('abc'), 0), true);
    assert.equal(calls.length, 0);
  });
});

for (const options of [{ metadata404: true }, { archive404: true }, { timeout: true }, { nsfw: true }, { noVersion: true }]) {
  test(`nightly actual fresh provider fails closed: ${JSON.stringify(options)}`, async () => {
    await withProvider(options, async () => {
      const eligible = createNightlySongEligibility({ activity: { getSongInfo: async () => legacyInfo }, now: () => 0 });
      assert.equal(await eligible(ref('abc'), 9000), false);
    });
  });
}

test('nightly fresh checks require full existing two-probe budget and reject private providers without reads', async () => {
  await withProvider({}, async calls => {
    let reads = 0;
    const eligible = createNightlySongEligibility({ activity: { getSongInfo: async () => { reads++; return legacyInfo; } }, now: () => 1000 });
    for (const deadline of [undefined, NaN, 1000, 8999]) assert.equal(await eligible(ref('abc'), deadline), false);
    const before = reads;
    for (const provider of ['upload', 'youtube']) assert.equal(await eligible({ provider, mapId: 'private' }, 9000), false);
    assert.equal(reads, before); assert.equal(calls.length, 0);
  });
});

test('eight ready cold-cache null current/NEXT songs pass actual-helper nightly dry with no writes, delivery, reservations or launch', async () => {
  await withProvider({}, async calls => {
    const f = fixture({ count: 8, ready: true });
    let reads = 0;
    const activity = { getSongInfo: async () => { reads++; return null; }, putSongInfo: async () => assert.fail('cache write') };
    f.deps.eligible = createNightlySongEligibility({ activity, now: f.deps.now });
    f.deps.playlists.store.get = async id => ({ id, status: 'scheduled', date: id.slice(7), songs: f.rows.map(({ provider, mapId }) => ({ provider, mapId })) });
    f.deps.getJson = async path => {
      f.gets.push(path);
      if (path.endsWith('/package')) return { schema: 'aerobeat/generated-converted-charts', version: 1, packages: [{ package: {} }] };
      const r = ref(path.split('/').at(-1));
      return { cache: 'hit', ...r, chartKey: r.mapId.padEnd(64, 'c'), packageSha256: 'd'.repeat(64) };
    };
    f.deps.reserveAdmission = async () => assert.fail('reservation write');
    const notify = { deliver: async () => assert.fail('delivery'), opsNightly: async () => assert.fail('alert') };
    const result = await runNightly({ reconcile: createNightlyBackfill(f.deps), notify,
      referrals: { run: async () => assert.fail('referral write') }, dmca: { run: async () => assert.fail('DMCA write') } }, { dryRun: true });
    assert.equal(result.backfill.failureCount, 0); assert.equal(result.backfill.ready, 8);
    assert.equal(result.backfill.reconciled, true); assert.equal(result.backfill.submitted, 0); assert.equal(result.backfill.queued, 0);
    assert.equal(f.gets.length, 16, 'eight actual default metadata/package reads');
    assert.equal(reads, 8, 'daily/admission deduplicated per run'); assert.equal(calls.length, 16, 'two existing HTTP probes per song');
    assert.equal(f.calls.length + f.writes.length + f.alerts.length + f.launched, 0);
    await createNightlyBackfill(f.deps)({ dryRun: true });
    assert.equal(calls.length, 32, 'no provider-result cache survives into next run');
  });
});

test('slow ready tomorrow/current GET pairs preserve all eight uncached provider checks within the 60-second readiness budget', async () => {
  await withProvider({}, async calls => {
    const started = Date.parse('2026-12-08T07:30:00Z');
    let clock = started, reads = 0, inFlight = 0, maxInFlight = 0;
    const f = fixture({ count: 8, ready: true, clock: () => clock });
    const activity = { getSongInfo: async () => { reads++; return null; }, putSongInfo: async () => assert.fail('cache write') };
    f.deps.eligible = createNightlySongEligibility({ activity, now: f.deps.now });
    f.deps.playlists.store.get = async id => ({ id, status: 'scheduled', date: id.slice(7),
      songs: f.rows.slice(id === 'custom-2026-12-09' ? 0 : 4, id === 'custom-2026-12-09' ? 4 : 8).map(({ provider, mapId }) => ({ provider, mapId })) });
    f.deps.getJson = async path => {
      f.gets.push(path);
      const requestStarted = clock, isPackage = path.endsWith('/package');
      maxInFlight = Math.max(maxInFlight, ++inFlight);
      try {
        // Concurrent requests share wall time, not a sum of per-request durations.
        await new Promise(resolve => setImmediate(resolve));
        clock = Math.max(clock, requestStarted + (isPackage ? 500 : 17500));
        if (isPackage) return { schema: 'aerobeat/generated-converted-charts', version: 1, packages: [{ package: {} }] };
        const r = ref(path.split('/').at(-1));
        return { cache: 'hit', ...r, chartKey: r.mapId.padEnd(64, 'c'), packageSha256: 'd'.repeat(64) };
      } finally { inFlight--; }
    };
    f.deps.reserveAdmission = async () => assert.fail('reservation write');
    const notify = { deliver: async () => assert.fail('delivery'), opsNightly: async () => assert.fail('notification') };
    const result = await runNightly({ reconcile: createNightlyBackfill(f.deps), notify,
      accountRemoval: { resume: async () => assert.fail('account removal write') },
      referrals: { run: async () => assert.fail('referral write') }, dmca: { run: async () => assert.fail('DMCA write') } }, { dryRun: true, budgetMs: 60000 });
    assert.equal(result.backfill.failureCount, 0, JSON.stringify(result.backfill.failures));
    assert.equal(result.backfill.excluded, 0); assert.equal(result.backfill.ready, 8);
    assert.equal(result.backfill.reconciled, true); assert.equal(result.backfill.bounded, false);
    assert.equal(result.backfill.pending + result.backfill.submitted + result.backfill.queued + result.backfill.joined, 0);
    assert.equal(reads, 8, 'all eight null activity entries receive the actual eligibility helper');
    assert.equal(calls.length, 16, 'metadata and archive provider probes for every distinct song');
    assert.equal(f.gets.length, 16, 'default metadata and package read for every calendar song');
    assert.equal(maxInFlight, 4, 'readiness overlaps exactly four GETs, never an unbounded batch');
    assert.equal(inFlight, 0); assert(clock - started <= 60000, 'all eight finish before the readiness deadline');
    assert.equal(f.calls.length + f.writes.length + f.alerts.length + f.launched, 0);
  });
});

test('tombstone/private gates stop before actual nightly helper/provider and budget bounds slow unknown probes', async () => {
  await withProvider({}, async calls => {
    const f = fixture({ count: 2, ready: true, blocked: ['000', '001'] });
    let reads = 0;
    f.deps.eligible = createNightlySongEligibility({ activity: { getSongInfo: async () => { reads++; return legacyInfo; } }, now: f.deps.now });
    f.rows.push({ provider: 'upload', mapId: 'private' });
    const report = await createNightlyBackfill(f.deps)({ dryRun: true });
    assert.equal(report.excluded, 3); assert.equal(reads, 0); assert.equal(calls.length, 0);
    assert.match(report.failures[0], /not an available public song/);
  });
  await withProvider({}, async calls => {
    let clock = Date.parse('2026-12-08T07:30:00Z');
    const f = fixture({ count: 8, ready: true, clock: () => clock });
    const underlying = globalThis.fetch;
    globalThis.fetch = async (...args) => { const response = await underlying(...args); clock += 4000; return response; };
    f.deps.eligible = createNightlySongEligibility({ activity: { getSongInfo: async () => legacyInfo }, now: f.deps.now });
    const report = await createNightlyBackfill(f.deps)({ dryRun: true, budgetMs: 16000 });
    assert.equal(calls.length, 4, 'only two complete provider probes fit the run budget');
    assert.equal(report.bounded, true); assert.equal(report.reconciled, false);
  });
});

test('lambda composes nightly helper without replacing unrelated cached Save/API predicate', async () => {
  const source = await readFile(new URL('../src/lambda.js', import.meta.url), 'utf8');
  assert.match(source, /eligible: createNightlySongEligibility\(\{ activity: meta\.activity \}\)/);
  assert.match(source, /return info\?\.available === true && info\.nsfw !== true;/);
});

test('deadline stops admission and leaves state unfinished', async () => {
  const f = fixture({ count: 12, ready: true }); const r = await f.run({ budgetMs: 0 });
  assert.equal(f.calls.length, 0); assert.equal(r.reconciled, false); assert.equal(r.bounded, true);
});
