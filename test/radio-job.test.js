import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bsIntermediateKey, chartKey, normalizeRecipe, recipeConverterFingerprint } from '../../aerobeat-bsgen-service/src/domain/identity.js';
import { runRadioJob } from '../src/radio-job.js';
import { runRadioNightly } from '../src/recs-job.js';

function fixture() {
  const recipe = normalizeRecipe({ bsgenVersion: '1', weightsHash: 'abc', musicalAnalysisVersion: '1.0.0' });
  const converter = { converterVersion: '1', profileHash: 'test' };
  const catalog = [], songs = {}, reads = [];
  const selections = [undefined];
  for (const knees of [true, false]) for (const lane of ['360', '90', 'off']) for (const mode of ['mixed', 'flow', 'boxing']) {
    selections.push({ profile: 'selected-v1', lane, knees, mode });
  }
  for (let i = 0; i < 64; i++) {
    const mapId = i.toString(16);
    const row = { provider: 'beatsaver', mapId, sourceVersionHash: 'a'.repeat(40), inputDigest: mapId.padStart(64, '0'), difficulties: ['Hard'] };
    songs[`beatsaver:${mapId}`] = { ...row, title: 'Song', artist: `Artist ${i}`, artistKeys: [], popularity: 1, nps: 2, tags: [], genres: [], seconds: 999 };
    const intermediate = bsIntermediateKey(recipe, row, row.inputDigest);
    for (const musicalVariants of selections) {
      const r = normalizeRecipe({ ...recipe, musicalVariants });
      const key = chartKey(intermediate, recipeConverterFingerprint(converter, r));
      catalog.push({ ...row, chartKey: key, recipe: r, packageBlobKey: musicalVariants ? 'variant' : mapId });
    }
  }
  catalog.pop(); // One incomplete family.
  const meta = new Map(), metaReads = [];
  const doc = { async send({ input }) {
    if (input.TableName === 'qa-meta') {
      assert.equal(input.ConsistentRead, true);
      metaReads.push(input.Key.pk);
      return { Item: meta.get(input.Key.pk) };
    }
    assert.equal(input.TableName, 'qa-takedowns');
    assert.equal(input.ConsistentRead, true);
    assert.equal(input.ExpressionAttributeValues[':stone'], 'tombstone');
    return input.ExclusiveStartKey ? { Items: [{ mapRef: 'beatsaver#0' }] } : { Items: [], LastEvaluatedKey: { mapRef: 'audit' } };
  } };
  const bundle = gzipSync(JSON.stringify({
    packages: [{ package: { song: { durationSec: 173 } } }],
    audioManifest: { sourceDurationSeconds: 178.75, edits: { leadSeconds: 1.25 } },
  }));
  const days = new Map();
  const blobs = {
    async get(key) {
      if (key.startsWith('stations/')) return days.get(key);
      reads.push(key);
      return key === '1' ? null : key === '2' ? Buffer.from('bad') : bundle;
    },
    async put(key, bytes, options) {
      assert.deepEqual(options, { ifAbsent: true, contentType: 'application/json' });
      assert.ok(!days.has(key)); days.set(key, bytes);
    },
  };
  return { doc, meta, metaReads, prefix: 'qa-', blobs, catalog, snapshot: { songs, artists: {} }, recipe, converter, now: Date.parse('2026-12-23T04:59:00Z'), reads, days };
}

test('Radio starts read 33 while the first is held, caps reads at 32 and preserves schedule bytes', async () => {
  const original = fixture(), f = fixture(), timings = {};
  await runRadioJob(original);
  const get = f.blobs.get;
  let active = 0, peak = 0, started = 0, release;
  const held = new Promise(resolve => { release = resolve; });
  f.blobs.get = async key => {
    if (key.startsWith('stations/')) return get(key);
    peak = Math.max(peak, ++active);
    started++;
    const bytes = await get(key);
    // Hold the first read and a playable song so completion order affects the schedule if unsorted.
    if (key === '1' || key === '3') await held;
    active--;
    return bytes;
  };
  const job = runRadioJob({ ...f, timings });
  await new Promise(resolve => setImmediate(resolve));
  const beforeRelease = started;
  release();
  await job;
  assert.ok(beforeRelease >= 33, `only ${beforeRelease} reads started`);
  assert.equal(peak, 32);
  assert.equal(timings.reads, 62);
  assert.deepEqual(f.reads, original.reads);
  assert.deepEqual(f.days, original.days);
});

test('Radio stops claims on package failure and drains outstanding reads before rejecting', async () => {
  const f = fixture(), timings = {};
  const get = f.blobs.get, fatal = new Error('package denied');
  let started = 0, release, settled = false;
  const held = new Promise(resolve => { release = resolve; });
  f.blobs.get = async key => {
    if (key.startsWith('stations/')) return get(key);
    if (++started === 1) throw fatal;
    await held;
    return get(key);
  };
  const job = runRadioJob({ ...f, timings }).catch(error => { settled = true; return error; });
  await new Promise(resolve => setImmediate(resolve));
  const rejectedEarly = settled;
  release();
  assert.equal(await job, fatal);
  assert.equal(rejectedEarly, false);
  assert.equal(started, 32);
  assert.equal(timings.stage, 'packages');
  assert.equal(timings.reads, 31);
  assert.ok(timings.packagesMs >= 0);
  assert.equal(f.days.size, 0);
});

test('Radio stops before scanning when existing nightly tasks used the budget', async () => {
  const f = fixture();
  await assert.rejects(runRadioNightly({ ...f, remaining: () => 14000 }), { name: 'TimeoutError' });
  assert.equal(f.days.size, 0);
  assert.equal(f.reads.length, 0);
});

test('Radio nightly scans through an empty filtered page and writes only missing station days', async () => {
  const f = fixture();
  const send = f.doc.send;
  const cursor = { pk: 'other' };
  const items = Object.entries(f.snapshot.songs).map(([id, song]) => ({ pk: `songinfo#${id}`,
    info: { ...song, available: true, explicit: 'unknown', tags: ['rock'], seconds: 180, npsDifficulty: 'Hard' } }));
  f.doc.send = command => {
    const { input, constructor } = command;
    assert.ok(['ScanCommand', 'GetCommand'].includes(constructor.name), constructor.name);
    if (input.TableName === 'qa-catalog') return { Items: f.catalog };
    if (input.TableName === 'qa-activity') return { Items: [] };
    if (input.TableName !== 'qa-meta' || input.Key) return send(command);
    assert.equal(input.FilterExpression, 'begins_with(pk, :prefix)');
    assert.deepEqual(input.ExpressionAttributeValues, { ':prefix': 'songinfo#' });
    assert.equal(input.ProjectionExpression, 'pk, #info');
    assert.equal(input.ExpressionAttributeNames['#info'], 'info');
    if (!input.ExclusiveStartKey) return { Items: [], LastEvaluatedKey: cursor };
    assert.deepEqual(input.ExclusiveStartKey, cursor);
    return { Items: items };
  };
  // Exhaust the budget on the first refill, before another storage request starts.
  await assert.rejects(runRadioNightly({ ...f, remaining: () => f.reads.length < 32 ? 20000 : 14000 }),
    { name: 'TimeoutError' });
  assert.equal(f.reads.length, 32);
  assert.equal(f.days.size, 0);
  f.reads.length = 0;
  const result = await runRadioNightly(f);
  assert.equal(result.playable, 60);
  assert.deepEqual([...f.days.keys()], ['stations/2026-12-23.json', 'stations/2026-12-24.json']);
  assert.deepEqual(await runRadioNightly(f), { built: {} });
  assert.equal(f.reads.length, 62);
  items.length = 0;
  f.now += 86400000;
  await assert.rejects(runRadioNightly(f), /No matched songs/);
  assert.equal(f.days.size, 2);
});

test('scheduled hours use measured packages after paginated removals and exact family checks', async () => {
  const f = fixture();
  const result = await runRadioJob(f);
  assert.equal(result.families, 62);
  assert.equal(result.playable, 60);
  assert.equal(f.reads.length, 62);
  assert.ok(!f.reads.some(key => ['0', '3f', 'variant'].includes(key)));
  assert.deepEqual(Object.keys(result.built), ['2026-12-23', '2026-12-24']);
  const day = JSON.parse(f.days.get('stations/2026-12-23.json'));
  const warm = result.built[day.date]['warm-up-wave'];
  assert.equal(warm.eligibleSec, 10800);
  assert.equal(warm.poolSec, 10800);
  assert.equal(day.stations['warm-up-wave'][0].endSec, 180);
  assert.deepEqual(day.stations['chill-flow'], []);
  assert.equal(Object.keys(result.built[day.date]).length, 16);
  assert.deepEqual(await runRadioJob(f), { built: {} });
  assert.equal(f.reads.length, 62);
  f.now += 60000;
  assert.deepEqual(Object.keys((await runRadioJob(f)).built), ['2026-12-25']);
});

test('Radio schedules the five Dec 23 media tails and skips missing or invalid timing', async () => {
  const f = fixture();
  // Captured slot and media.duration pairs. Lead values are test inputs, not captured metadata.
  const samples = new Map([
    ['f538', [91, 92.992]], ['1957', [279, 280.899546]], ['756e', [115, 118.2395]],
    ['1c9eb', [271, 277.363016]], ['17883', [126, 134.223356]],
  ]);
  const expected = new Map();
  let key = 3;
  for (const [id, [chart, source]] of samples) {
    const lead = key === 3 ? 0 : 1.25;
    expected.set(String(key++), { id, chart, source, lead });
  }
  const get = f.blobs.get;
  f.blobs.get = async k => {
    if (k.startsWith('stations/')) return get(k);
    const sample = expected.get(k);
    return gzipSync(JSON.stringify({ packages: [{ package: { song: { durationSec: sample?.chart ?? 180 } } }],
      audioManifest: sample ? { sourceDurationSeconds: sample.source, edits: { leadSeconds: sample.lead } }
        : k === '8' ? { sourceDurationSeconds: 180, edits: { leadSeconds: -1 } } : undefined }));
  };
  const result = await runRadioJob(f);
  assert.equal(result.playable, samples.size);
  const slots = JSON.parse(f.days.get('stations/2026-12-23.json')).stations['warm-up-wave'];
  assert.equal(new Set(slots.map(slot => slot.mapId)).size, samples.size);
  for (const slot of slots) {
    const { id, source, lead } = expected.get(slot.mapId);
    assert.ok(Math.abs(slot.endSec - slot.startSec - lead - source) < 1e-8, id);
  }
});

test('Eras joins the local year table to the current snapshot before scheduling', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'radio-years-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const f = fixture();
  f.yearFile = join(dir, 'years.json');
  const rows = Object.values(f.snapshot.songs).map(song => {
    song.nps = 4;
    return { artist: song.artist.toLowerCase(), title: song.title, year: 1989 };
  });
  await writeFile(f.yearFile, JSON.stringify(rows));
  const result = await runRadioJob(f);
  assert.deepEqual(Object.keys(result.built), ['2026-12-23', '2026-12-24']);
  for (const [date, coverage] of Object.entries(result.built)) {
    assert.equal(coverage['eras-80s'].eligibleSec, 10800);
    assert.ok(JSON.parse(f.days.get(`stations/${date}.json`)).stations['eras-80s'].length);
  }
  const short = fixture();
  short.snapshot = f.snapshot;
  short.yearFile = f.yearFile;
  rows[3].title += ' (Remix)';
  await writeFile(f.yearFile, JSON.stringify(rows));
  const era = (await runRadioJob(short)).built['2026-12-23']['eras-80s'];
  assert.equal(era.eligibleSec, 10620);
  assert.ok(era.slots > 0);
});

test('exclude repeated failed broadcast days before package reads, not outages or recovered songs', async () => {
  const f = fixture();
  const failure = (id, day, failReason = 'fetch') => ({ kind: 'song_play', context: 'radio', song: `beatsaver:${id}`,
    stationDate: `2026-12-${day}`, at: `2026-12-${day}T14:30:00Z`, loadFailed: true, failReason });
  f.events = [failure(3, 21, 'decode'), failure(3, 22, 'refused'),
    failure(4, 22), failure(4, 22), failure(4, 21, 'version'),
    { ...failure(5, 22), loadFailed: false, durationSec: 15 }, failure(5, 20), failure(5, 21),
    failure(6, 12), failure(6, 22), failure(7, 21), { ...failure(7, 22), testAccount: true }];
  const result = await runRadioJob(f);
  assert.equal(result.playable, 59);
  assert.ok(!f.reads.includes('3'));
  for (const id of ['4', '5', '6', '7']) assert.ok(f.reads.includes(id));
  assert.ok(result.built['2026-12-23']['warm-up-wave'].slots > 0);
});

test('both future broadcasts mix only scheduled dailies released by the configured cutoff', async () => {
  const f = fixture();
  f.now = Date.parse('2026-12-23T06:00:00Z');
  f.meta.set('settings', { values: { 'daily.releaseHourUtc': 7 } });
  for (const [day, mapId] of [[20, '4'], [21, '5'], [22, 'A'], [23, '6']]) {
    f.meta.set(`daily#2026-12-${day}`, { playlistId: `p${day}` });
    f.meta.set(`playlist#p${day}`, { date: `2026-12-${day === 20 ? 24 : day}`, status: day === 21 ? 'draft' : 'scheduled',
      songs: [{ provider: 'beatsaver', mapId }] });
  }
  await runRadioJob(f);
  assert.deepEqual(f.metaReads.filter(key => key.startsWith('daily#')), ['daily#2026-12-22', 'daily#2026-12-21', 'daily#2026-12-20']);
  for (const date of ['2026-12-23', '2026-12-24']) {
    const day = JSON.parse(f.days.get(`stations/${date}.json`));
    const featured = day.stations['warm-up-wave'].filter(slot => slot.source === 'potd');
    assert.deepEqual([...new Set(featured.map(slot => slot.mapId))], ['a']);
  }
});

test('storage failures do not silently produce an off-air schedule', async () => {
  const f = fixture();
  f.blobs.get = async () => { throw new Error('denied'); };
  await assert.rejects(runRadioJob(f), /denied/);
});
