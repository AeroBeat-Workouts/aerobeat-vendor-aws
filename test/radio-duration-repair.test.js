import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { bsIntermediateKey, chartKey, normalizeRecipe, recipeConverterFingerprint } from '../../aerobeat-bsgen-service/src/domain/identity.js';
import { repair, repairMode, repairRows, inventoryHash } from '../scripts/radio-duration-repair.js';

const env = { BUCKET: 'synthetic-radio', TABLE_PREFIX: 'aerobeat-', STABLE_VERSION: '1', STABLE_WEIGHTS: 'abc',
  CONVERTER_VERSION: 'web-content-authoring@0.1.0+src.105a65b55f8c', CONVERTER_PROFILE: 'default' };
const now = () => Date.parse('2026-12-25T17:00:00Z');
const options = { env, now, heap: () => 123456, load: () => [1] };
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const bundle = (start = 200) => gzipSync(JSON.stringify({ packages: [118, 119].map(durationSec => ({
  package: { song: { durationSec }, charts: [{ beats: [{ start }] }] } })),
  audioManifest: { sourceDurationSeconds: 120, edits: { leadSeconds: 1.25 } } }));
const good = bundle();

// Real snapshot and family selection, synthetic paged DocumentClient responses.
function inventory() {
  const recipe = normalizeRecipe({ bsgenVersion: env.STABLE_VERSION, weightsHash: env.STABLE_WEIGHTS, musicalAnalysisVersion: '1.0.0' });
  const converter = { converterVersion: env.CONVERTER_VERSION, profileHash: env.CONVERTER_PROFILE };
  const recipes = [recipe];
  for (const knees of [true, false]) for (const lane of ['360', '90', 'off']) for (const mode of ['mixed', 'flow', 'boxing']) {
    recipes.push(normalizeRecipe({ ...recipe, musicalVariants: { profile: 'selected-v1', lane, knees, mode } }));
  }
  const fingerprints = recipes.map(r => recipeConverterFingerprint(converter, r));
  const catalog = [], meta = [], bases = [], packageSha256 = digest(good);
  for (let i = 0; i < 9247; i++) {
    const mapId = i.toString(16);
    const row = { provider: 'beatsaver', mapId, inputDigest: mapId.padStart(64, '0'),
      sourceVersionHash: 'a'.repeat(40), difficulties: ['Hard'] };
    meta.push({ pk: `songinfo#beatsaver:${mapId}`, info: { ...row, available: true, explicit: 'unknown',
      artist: 'Artist', title: `Song ${i}`, tags: ['rock'], seconds: 190, nps: 2, npsDifficulty: 'Hard' } });
    const intermediate = bsIntermediateKey(recipe, row, row.inputDigest);
    fingerprints.forEach((fp, j) => {
      const key = chartKey(intermediate, fp);
      const entry = { ...row, recipe: recipes[j], chartKey: key, packageBlobKey: `converted/${key}.json.gz`, packageSha256 };
      if (!j) {
        entry.radioDurationSeconds = i < 6834 ? null : 180;
        if (i === 1) entry.packageBlobKey = `converted/${key}.${packageSha256}.json.gz`;
        if (i === 2) entry.packageBlobKey = `converted/${key}/${packageSha256}.json.gz`;
        bases.push(entry);
      }
      catalog.push(entry);
    });
  }
  return { bases, tables: { 'aerobeat-catalog': catalog, 'aerobeat-meta': meta, 'aerobeat-activity': [], 'aerobeat-takedowns': [] } };
}
let data;
function fixture({ mismatch, bytes = good, drift, throttle, writeUnits = 6, inspectBlobs, substitutions } = {}) {
  const { bases, tables } = data ??= inventory();
  let packages = 0, updates = 0, reads = 0;
  const reports = [];
  const doc = { async send({ constructor, input }) {
    assert.equal(input.ReturnConsumedCapacity, 'TOTAL');
    const response = { responseBytes: 100, ConsumedCapacity: { CapacityUnits: 1 } };
    if (constructor.name === 'ScanCommand') {
      const rows = tables[input.TableName], start = input.ExclusiveStartKey?.offset ?? 0;
      if (input.TableName === 'aerobeat-catalog') {
        assert.match(input.ProjectionExpression, /packageSha256/);
        assert.match(input.ProjectionExpression, /radioDurationSeconds/);
      }
      const Items = rows.slice(start, start + 500);
      if (substitutions) Items.forEach((r, i) => {
        if (substitutions.has(r)) Items[i] = { ...r, packageBlobKey: substitutions.get(r) };
      });
      if (Items[0] === bases[0] && bytes !== good && !drift) Items[0] = { ...bases[0], packageSha256: digest(bytes) };
      return { ...response, Items, LastEvaluatedKey: start + 500 < rows.length ? { offset: start + 500 } : undefined };
    }
    const row = bases[reads];
    assert.equal(input.TableName, 'aerobeat-catalog');
    assert.deepEqual(input.Key, { chartKey: row.chartKey });
    if (constructor.name === 'UpdateCommand') {
      assert.equal(updates++, reads);
      assert.equal(input.UpdateExpression, 'SET radioDurationSeconds = :seconds');
      assert.equal(input.ConditionExpression, 'attribute_type(radioDurationSeconds, :nullType) AND packageBlobKey = :blob AND packageSha256 = :sha AND sourceVersionHash = :version');
      assert.deepEqual(input.ExpressionAttributeValues, { ':nullType': 'NULL', ':seconds': 121.25,
        ':blob': row.packageBlobKey, ':sha': row.packageSha256, ':version': row.sourceVersionHash });
      if (throttle) throw new Error('Throttled');
      response.ConsumedCapacity.CapacityUnits = writeUnits;
      return response;
    }
    assert.equal(constructor.name, 'GetCommand');
    assert.equal(input.ConsistentRead, true);
    assert.equal(++reads, updates);
    return { ...response, Item: { ...row, radioDurationSeconds: reads === mismatch ? 121 : 121.25 } };
  } };
  const s3 = { async send({ input }) {
    assert.equal(updates, reads);
    if (packages === 10) assert.equal(reports.at(-1).measured, 10);
    assert.equal(input.Key, bases[packages++].packageBlobKey);
    assert.equal(input.Range, 'bytes=0-33554431');
    return { ContentLength: bytes.length, ContentRange: `bytes 0-${bytes.length - 1}/${bytes.length}`,
      Body: { transformToByteArray: async () => bytes } };
  } };
  const expected = bases.slice();
  if (bytes !== good && !drift) expected[0] = { ...bases[0], packageSha256: digest(bytes) };
  return { run: (apply, hash = inventoryHash(expected)) => repair({ ...options, env: { ...env, RADIO_INVENTORY_SHA256: hash },
    doc, s3, apply, inspectBlobs, report: t => reports.push(t) }), reports,
    counts: () => [packages, updates, reads] };
}

test('inspection collects every mismatched null without package access, writes or a repair hash', async () => {
  const { bases } = data ??= inventory();
  const substitutions = new Map([[bases[0], bases[1].packageBlobKey], [bases[50], 'https://secret.invalid/?token=private'],
    [bases[6833], `converted/${bases[6833].chartKey}/${'0'.repeat(64)}.json.gz`]]);
  const f = fixture({ inspectBlobs: true, substitutions });
  await assert.rejects(f.run(true), /read-only/);
  const result = await f.run(false);
  assert.equal(result.mismatches, 3);
  assert.equal(result.inventorySha256, undefined);
  assert.equal(result.nulls, 6834);
  assert.deepEqual(f.counts(), [0, 0, 0]);
  assert.equal(f.reports.length, 4);
  for (const [i, [row, actual]] of [...substitutions].entries()) {
    assert.deepEqual(f.reports[i].mismatch, { mapId: row.mapId, chartKey: row.chartKey,
      actual: i === 1 ? '[redacted]' : actual, expected: [`converted/${row.chartKey}.json.gz`,
        `converted/${row.chartKey}.${row.packageSha256}.json.gz`, `converted/${row.chartKey}/${row.packageSha256}.json.gz`] });
  }
  assert.throws(() => repairMode(['--inspect-radio-blobs', '--repair-radio-nulls']));
});

test('only the single repair flag enables writes', () => {
  assert.equal(repairMode([]), false);
  assert.equal(repairMode(['--dry-run']), false);
  assert.equal(repairMode(['--repair-radio-nulls']), true);
  for (const args of [['--apply-radio-duration'], ['--repair-radio-nulls', '--dry-run']]) assert.throws(() => repairMode(args));
});

test('fresh dry run and separate repair measure only NULLs; every write verified before next package', async () => {
  let hash;
  for (const apply of [undefined, true]) {
    const f = fixture(), result = await f.run(apply, hash);
    hash = result.inventorySha256;
    assert.match(hash, /^[a-f0-9]{64}$/);
    assert.deepEqual(f.counts(), [6834, apply ? 6834 : 0, apply ? 6834 : 0]);
    assert.equal(result.writes, apply ? 41004 : 0);
    assert.equal(result.positives, 2413);
    assert.deepEqual(f.reports.map(r => r.measured), [0, 10, 6834]);
    assert.equal(f.reports[1].verified, apply ? 10 : 0);
    assert.doesNotMatch(JSON.stringify(f.reports), /converted|chartKey|mapId|sourceVersionHash/);
  }
});

test('missing, malformed, shifted inventory or mismatched blob fails preflight', () => {
  const rows = new Map((data ??= inventory()).bases.entries());
  const first = rows.get(0);
  for (const radioDurationSeconds of [undefined, 0, 1, '120']) {
    rows.set(0, { ...first, radioDurationSeconds });
    assert.throws(() => repairRows(rows), /Inventory/);
  }
  for (const packageBlobKey of [rows.get(1).packageBlobKey, `converted/${first.chartKey}.${'0'.repeat(64)}.json.gz`,
    rows.get(2).packageBlobKey, `converted/${first.chartKey}/${'0'.repeat(64)}.json.gz`]) {
    rows.set(0, { ...first, packageBlobKey });
    assert.throws(() => repairRows(rows), /Blob identity drift/);
  }
});

test('repair rejects equal-count swaps before fetching packages', async () => {
  const f = fixture(), swapped = data.bases.slice();
  swapped[0] = { ...swapped[0], radioDurationSeconds: 180 };
  swapped[6834] = { ...swapped[6834], radioDurationSeconds: null };
  await assert.rejects(f.run(true, inventoryHash(swapped)), /Inventory drift/);
  assert.deepEqual(f.counts(), [0, 0, 0]);
});

test('tenth verification mismatch blocks package eleven', async () => {
  const f = fixture({ mismatch: 10 });
  await assert.rejects(f.run(true), /Verification drift/);
  assert.deepEqual(f.counts(), [10, 10, 10]);
  assert.equal(f.reports.at(-1).verified, 9);
  assert.equal(f.reports.at(-1).stopped, true);
});

test('digest drift, late notes, throttle and write reservation stop without retry', async () => {
  for (const [setup, error, counts] of [
    [{ bytes: bundle(400), drift: true }, /Digest drift/, [1, 0, 0]],
    [{ bytes: bundle(400) }, /Duration rejected/, [1, 0, 0]],
    [{ throttle: true }, /Throttled/, [1, 1, 0]],
    [{ writeUnits: 1203 }, /Budget exhausted/, [41, 41, 41]],
  ]) {
    const f = fixture(setup);
    await assert.rejects(f.run(true), error);
    assert.deepEqual(f.counts(), counts);
    assert.equal(f.reports.at(-1).reason, setup.throttle ? 'Other failure' : error.source);
  }
});

test('host, nightly and time gates reject before calls', async () => {
  for (const extra of [{ load: () => [20] }, { load: () => [] }, { heap: () => 2.8e9 },
    { now: () => Date.parse('2026-12-25T05:00:00Z') }, { now: (() => { let n = now(); return () => (n += 7200000); })() }]) {
    await assert.rejects(repair({ ...options, ...extra, doc: { send: () => assert.fail('unexpected request') } }), /Host limit|Time limit|Nightly window/);
  }
});

test('missing telemetry and scan read/byte caps fail closed before the next page', async () => {
  for (const [units, responseBytes, limit, error] of [[undefined, 100, 1, /capacity/], [1, undefined, 1, /size/],
    [512, 100, 126, /Budget/], [1, 33554432, 148, /Budget/]]) {
    let calls = 0;
    const doc = { async send() {
      calls++;
      return { Items: [], LastEvaluatedKey: { offset: calls }, responseBytes, ConsumedCapacity: { CapacityUnits: units } };
    } };
    await assert.rejects(repair({ ...options, doc }), error);
    assert.equal(calls, limit);
  }
});
