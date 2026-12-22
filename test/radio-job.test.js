import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { bsIntermediateKey, chartKey, normalizeRecipe, recipeConverterFingerprint } from '../../aerobeat-bsgen-service/src/domain/identity.js';
import { runRadioJob } from '../src/radio-job.js';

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
  const doc = { async send({ input }) {
    assert.equal(input.TableName, 'qa-takedowns');
    assert.equal(input.ConsistentRead, true);
    assert.equal(input.ExpressionAttributeValues[':stone'], 'tombstone');
    return input.ExclusiveStartKey ? { Items: [{ mapRef: 'beatsaver#0' }] } : { Items: [], LastEvaluatedKey: { mapRef: 'audit' } };
  } };
  const bundle = gzipSync(JSON.stringify({ packages: [{ package: { song: { durationSec: 180 } } }] }));
  const days = new Map();
  const blobs = {
    async get(key) {
      if (key.startsWith('stations/')) return days.get(key);
      reads.push(key);
      return key === '1' ? null : key === '2' ? Buffer.from('bad') : bundle;
    },
    async put(key, bytes) { assert.ok(!days.has(key)); days.set(key, bytes); },
  };
  return { doc, prefix: 'qa-', blobs, catalog, snapshot: { songs, artists: {} }, recipe, converter, now: Date.parse('2026-12-23T04:59:00Z'), reads, days };
}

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
  assert.equal(result.built['2026-12-23']['warm-up-wave'].slots, 0);
});

test('storage failures do not silently produce an off-air schedule', async () => {
  const f = fixture();
  f.blobs.get = async () => { throw new Error('denied'); };
  await assert.rejects(runRadioJob(f), /denied/);
});
