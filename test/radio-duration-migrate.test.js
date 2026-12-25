import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { bsIntermediateKey, chartKey, normalizeRecipe, recipeConverterFingerprint } from '../../aerobeat-bsgen-service/src/domain/identity.js';
import { migrate } from '../scripts/radio-duration-migrate.js';

const env = { BUCKET: 'synthetic-radio', TABLE_PREFIX: 'aerobeat-', STABLE_VERSION: '1', STABLE_WEIGHTS: 'abc',
  CONVERTER_VERSION: 'web-content-authoring@0.1.0+src.105a65b55f8c', CONVERTER_PROFILE: 'default' };
const recipe = normalizeRecipe({ bsgenVersion: env.STABLE_VERSION, weightsHash: env.STABLE_WEIGHTS, musicalAnalysisVersion: '1.0.0' });
const converter = { converterVersion: env.CONVERTER_VERSION, profileHash: env.CONVERTER_PROFILE };
const selections = [undefined];
for (const knees of [true, false]) for (const lane of ['360', '90', 'off']) for (const mode of ['mixed', 'flow', 'boxing']) {
  selections.push({ profile: 'selected-v1', lane, knees, mode });
}

function fixture(count, { unusable, drift, mismatch, throttle, missingCapacity, writeUnits = 1 } = {}) {
  const catalog = [], meta = [], bases = [], takedowns = [], activity = [], calls = [];
  const packages = new Map(), stored = new Map();
  for (let i = 0; i < count; i++) {
    const mapId = i.toString(16);
    const row = { provider: 'beatsaver', mapId, inputDigest: mapId.padStart(64, '0'),
      sourceVersionHash: 'a'.repeat(40), difficulties: ['Hard'] };
    meta.push({ pk: `songinfo#beatsaver:${mapId}`, info: { ...row, available: true, explicit: 'unknown',
      artist: 'Artist', title: `Song ${i}`, tags: ['rock'], seconds: 190, nps: 2, npsDifficulty: 'Hard' } });
    const bytes = gzipSync(JSON.stringify({ packages: [{ package: { song: { durationSec: 170 }, charts: [{ beats: [{ start: 340 }] }] } }],
      audioManifest: i === unusable ? undefined : { sourceDurationSeconds: 178.75, edits: { leadSeconds: 1.25 } } }));
    const packageSha256 = createHash('sha256').update(bytes).digest('hex');
    const intermediate = bsIntermediateKey(recipe, row, row.inputDigest);
    for (const musicalVariants of selections) {
      const r = normalizeRecipe({ ...recipe, musicalVariants });
      // Anchor one required variant to the installed Radio bundle, not the sibling checkout.
      const fingerprint = musicalVariants?.mode === 'flow' && musicalVariants.lane === 'off' && !musicalVariants.knees
        ? '0d472f467ce70cfb55121571a8edc0b55f602bb5df8de0d5f0da96b27d5c43f9'
        : recipeConverterFingerprint(converter, r);
      const key = chartKey(intermediate, fingerprint);
      const entry = { ...row, recipe: r, chartKey: key, packageBlobKey: `converted/${key}.json.gz`, packageSha256 };
      catalog.push(entry);
      if (!musicalVariants) {
        bases.push(entry);
        packages.set(entry.packageBlobKey, i === drift ? gzipSync('{}') : bytes);
      }
    }
  }
  const tables = { 'aerobeat-catalog': catalog, 'aerobeat-meta': meta, 'aerobeat-activity': activity, 'aerobeat-takedowns': takedowns };
  const doc = { async send({ constructor, input }) {
    const op = constructor.name;
    calls.push([op, input.Key?.chartKey ?? input.TableName]);
    assert.equal(input.ReturnConsumedCapacity, 'TOTAL');
    if (op === throttle) throw Object.assign(new Error('throttled'), { name: 'ThrottlingException' });
    const response = { responseBytes: 100, ConsumedCapacity: { CapacityUnits: op === 'UpdateCommand' ? writeUnits : 1 } };
    if (op === missingCapacity) delete response.ConsumedCapacity;
    if (op === 'ScanCommand') {
      assert.ok(Object.hasOwn(tables, input.TableName));
      if (input.TableName === 'aerobeat-catalog' && input.ProjectionExpression) {
        assert.match(input.ProjectionExpression, /\bpackageSha256\b/);
        assert.match(input.ProjectionExpression, /\bradioDurationSeconds\b/);
      }
      // A single artificial 175,712-row page exceeds Node's argument limit
      // in readCatalog before the migration's family ceiling can be tested.
      const start = input.ExclusiveStartKey?.offset ?? 0;
      const rows = tables[input.TableName];
      return { ...response, Items: rows.slice(start, start + 500),
        LastEvaluatedKey: start + 500 < rows.length ? { offset: start + 500 } : undefined };
    }
    assert.equal(input.TableName, 'aerobeat-catalog');
    const base = bases.find(row => row.chartKey === input.Key.chartKey);
    assert.ok(base);
    if (op === 'GetCommand') {
      assert.equal(input.ConsistentRead, true);
      const Item = { ...stored.get(base.chartKey) };
      if (base === bases[mismatch]) Item.radioDurationSeconds = 999;
      return { ...response, Item };
    }
    assert.equal(op, 'UpdateCommand');
    assert.equal(input.UpdateExpression, 'SET radioDurationSeconds = :seconds');
    assert.equal(input.ConditionExpression, 'attribute_not_exists(radioDurationSeconds) AND packageBlobKey = :blob AND packageSha256 = :sha AND sourceVersionHash = :version');
    const seconds = base === bases[unusable] ? null : 180;
    assert.deepEqual(input.ExpressionAttributeValues, { ':seconds': seconds, ':blob': base.packageBlobKey,
      ':sha': base.packageSha256, ':version': base.sourceVersionHash });
    stored.set(base.chartKey, { ...base, radioDurationSeconds: seconds });
    return response;
  } };
  const s3 = { async send({ constructor, input }) {
    calls.push([constructor.name, input.Key]);
    assert.equal(constructor.name, 'GetObjectCommand');
    assert.equal(input.Bucket, env.BUCKET);
    assert.match(input.Range, /^bytes=0-\d+$/);
    const bytes = packages.get(input.Key);
    assert.ok(bytes);
    return { ContentLength: bytes.length, ContentRange: `bytes 0-${bytes.length - 1}/${bytes.length}`,
      Body: { transformToByteArray: async () => bytes } };
  } };
  const reports = [];
  const run = (scanOnly = false, load = () => [1]) => migrate({ apply: !scanOnly, scanOnly, load, env, doc, s3, now: () => Date.parse('2026-12-25T17:00:00Z'),
    report(totals) {
      reports.push(totals);
      if (!totals.stopped) calls.push(['report', totals.verified]);
    } });
  return { run, bases, catalog, meta, takedowns, activity, calls, reports, operations: () => calls.filter(([op]) => op !== 'ScanCommand') };
}

function steps(row, verify = true) {
  const actions = [['GetObjectCommand', row.packageBlobKey], ['UpdateCommand', row.chartKey]];
  if (verify) actions.push(['GetCommand', row.chartKey]);
  return actions;
}

test('only missing durations on complete, matched and eligible base charts are migrated', async () => {
  const f = fixture(7);
  f.bases[1].radioDurationSeconds = 180;
  f.bases[2].radioDurationSeconds = null;
  f.takedowns.push({ mapRef: 'beatsaver#3' });
  f.meta[4].info.sourceVersionHash = 'b'.repeat(40);
  for (const day of ['2026-12-22', '2026-12-23']) f.activity.push({ kind: 'song_play', context: 'radio',
    song: 'beatsaver:5', stationDate: day, at: `${day}T12:00:00Z`, loadFailed: true, failReason: 'decode' });
  f.catalog.pop(); // Sixth index has only 17 current variants.
  const result = await f.run();
  assert.equal(result.updated, 1);
  assert.deepEqual(f.operations(), steps(f.bases[0]));
});

test('empty selections stop before any package or write, including a complete but indexed family', async () => {
  for (const indexed of [false, true]) {
    const f = fixture(1);
    if (indexed) f.bases[0].radioDurationSeconds = 180;
    else f.catalog.pop();
    await assert.rejects(f.run(), /Empty Radio inventory/);
    assert.equal(f.reports[0].families, Number(indexed));
    assert.equal(f.reports[0].eligible, 0);
    assert.equal(f.reports[0].stopped, true);
    assert.deepEqual(f.operations(), []);
  }
});

test('scan returns only the first ten eligible IDs without any package or write', async () => {
  const f = fixture(12);
  f.bases[0].radioDurationSeconds = 180;
  const result = await f.run(true);
  assert.equal(result.eligible, 11);
  assert.deepEqual(result.sampleIds, f.bases.slice(1, 11).map(row => row.mapId));
  assert.deepEqual(f.operations(), []);
  const empty = fixture(1);
  empty.catalog.pop();
  await assert.rejects(empty.run(true), /Empty Radio inventory/);
  assert.deepEqual(empty.operations(), []);
  const busy = fixture(1);
  await assert.rejects(busy.run(true, () => [20]), /Scan load limit/);
  assert.deepEqual(busy.calls, []);
});

test('a 9,248th eligible family stops the entire pass before any package or write', async () => {
  const f = fixture(9248);
  await assert.rejects(f.run(), /Row budget/);
  assert.equal(f.reports.at(-1).eligible, 9248);
  assert.deepEqual(f.operations(), []);
});

test('reserve write capacity for both indexes and stop before update 125', async () => {
  const f = fixture(125, { writeUnits: 1200 });
  await assert.rejects(f.run(), /budget exhausted/i);
  const stopped = f.reports.at(-1);
  assert.equal(stopped.stopped, true);
  assert.equal(stopped.writes, 148800);
  assert.equal(stopped.updated, 124);
  assert.equal(stopped.verified, 124);
  const writesAndReads = f.calls.filter(([op]) => op === 'UpdateCommand' || op === 'GetCommand');
  assert.deepEqual(writesAndReads, f.bases.slice(0, 124).flatMap(row => steps(row).slice(1)));
});

test('strongly read back all eleven writes immediately, including null, and report after ten', async () => {
  const f = fixture(11, { unusable: 1 });
  const result = await f.run();
  assert.deepEqual(f.operations(), [...f.bases.slice(0, 10).flatMap(row => steps(row)), ['report', 10], ...steps(f.bases[10])]);
  assert.equal(result.updated, 11);
  assert.equal(result.verified, 11);
  assert.equal(result.measured, 10);
  assert.equal(result.unusable, 1);
});

test('a mismatched readback stops before another package is fetched', async () => {
  const f = fixture(3, { mismatch: 1 });
  await assert.rejects(f.run(), /verif|mismatch|readback/i);
  assert.deepEqual(f.operations(), [...steps(f.bases[0]), ...steps(f.bases[1])]);
});

test('package digest drift stops before writing the changed row or reading the next package', async () => {
  const f = fixture(3, { drift: 1 });
  await assert.rejects(f.run(), /digest|sha|mismatch|changed/i);
  assert.deepEqual(f.operations(), [...steps(f.bases[0]), ['GetObjectCommand', f.bases[1].packageBlobKey]]);
});

test('a throttled write is never retried and stops the migration', async () => {
  const f = fixture(2, { throttle: 'UpdateCommand' });
  await assert.rejects(f.run(), /throttl/i);
  assert.deepEqual(f.operations(), steps(f.bases[0], false));
});

test('missing scan capacity stops on the first response', async () => {
  const f = fixture(2, { missingCapacity: 'ScanCommand' });
  await assert.rejects(f.run(), /capacity/i);
  assert.deepEqual(f.calls, [['ScanCommand', 'aerobeat-catalog']]);
});
