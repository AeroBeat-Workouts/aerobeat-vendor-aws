// One inventory, aggregate results only. No write client or nightly invocation.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { loadavg } from 'node:os';
import { pathToFileURL } from 'node:url';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { normalizeRecipe } from '../../aerobeat-bsgen-service/src/domain/identity.js';
import { selectedMusicalProfilePresetVersion } from '../../aerobeat-bsgen-service/src/domain/selected-musical-profile.js';
import { radioFamilies, radioDuration } from '../../aerobeat-bsgen-service/src/domain/radio-ready.js';
import { chartSanity } from '../../aerobeat-bsgen-service/src/domain/chart-sanity.js';
import { buildSnapshot, scanSongInfo } from '../src/recs-job.js';
import { readRemoved, excludeBroken } from '../src/radio-job.js';

const positive = n => Number.isFinite(n) && n > 0;
export function classify(bundle) {
  const errors = [];
  const entries = bundle?.packages;
  if (!Array.isArray(entries) || !entries.length) errors.push('emptyCharts');
  else {
    const lengths = entries.map(e => e?.package?.song?.durationSec);
    if (!lengths.every(positive)) errors.push('invalidChartLength');
    if (new Set(lengths.filter(positive)).size > 1) errors.push('unequalCharts');
  }
  const source = bundle?.audioManifest?.sourceDurationSeconds;
  const lead = bundle?.audioManifest?.edits?.leadSeconds;
  if (!positive(source)) errors.push(source == null ? 'missingSource' : 'invalidSource');
  if (!Number.isFinite(lead) || lead < 0) errors.push(lead == null ? 'missingLead' : 'invalidLead');
  if (positive(source) && Number.isFinite(lead) && lead >= 0 && !Number.isFinite(source + lead)) errors.push('overflow');
  if (!errors.length || radioDuration(bundle) !== null) throw new Error('Indexed null drift');
  const result = { errors };
  if (errors.length === 1 && errors[0] === 'unequalCharts') {
    const { problems } = chartSanity(bundle);
    const missing = problems.some(p => /: no (charts|notes)$/.test(p));
    const late = problems.some(p => p.includes(': notes end at '));
    result.sanity = !problems.length ? 'pass' : missing && late ? 'both' : missing ? 'missing' : late ? 'late' : 'other';
  }
  return result;
}

const bodyLimit = 32 * 1024 * 1024, headers = 16384;
const eastern = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', hour: '2-digit' });
const count = (obj, key) => { obj[key] = (obj[key] ?? 0) + 1; };
export async function diagnose({ doc, s3, env, report = console.log }) {
  const { TABLE_PREFIX: prefix, BUCKET: Bucket, STABLE_VERSION: bsgenVersion, STABLE_WEIGHTS: weightsHash,
    CONVERTER_VERSION: converterVersion, CONVERTER_PROFILE: profileHash } = env;
  if (prefix !== 'aerobeat-' || !Bucket || !bsgenVersion || !weightsHash || !converterVersion || !profileHash ||
      selectedMusicalProfilePresetVersion !== '1.2.3') throw new Error('Check configuration');
  const started = Date.now();
  const totals = { reads: 0, writes: 0, bytes: 0, packages: 0, classified: 0, reasons: {}, combinations: {}, disagreementOnlySanity: {} };
  function reserve(units) {
    const now = Date.now(), left = started + 7200000 - now;
    if (now < started || left <= 0 || Number(eastern.format(now)) < 6 || loadavg()[0] >= 20 ||
        totals.reads + units > 65000 || totals.bytes + bodyLimit + headers > 5000000000) throw new Error('Diagnostic limit');
    return { abortSignal: AbortSignal.timeout(left) };
  }
  function charge(n) {
    if (!Number.isSafeInteger(n) || n <= 0 || n > bodyLimit) throw new Error('Invalid size');
    totals.bytes += n + headers;
  }
  async function send(command) {
    if (!(command instanceof ScanCommand)) throw new Error('Scan only');
    const input = command.input;
    if (input.TableName === `${prefix}catalog`) input.ProjectionExpression += ', packageSha256';
    input.ReturnConsumedCapacity = 'TOTAL';
    const response = await doc.send(command, reserve(512));
    const units = response.ConsumedCapacity?.CapacityUnits;
    if (!positive(units) || units > 512) throw new Error('Invalid capacity');
    totals.reads += units;
    charge(response.responseBytes);
    return response;
  }
  try {
    const { catalog, snapshot, events } = await buildSnapshot({ doc: { send }, prefix, now: started }, scanSongInfo);
    const removed = await readRemoved({ send }, `${prefix}takedowns`);
    excludeBroken(removed, events, started);
    const families = radioFamilies({ catalog, snapshot, removed, recipe: normalizeRecipe({ bsgenVersion, weightsHash }),
      converter: { converterVersion, profileHash } });
    const rows = [...families.values()].filter(r => r.radioDurationSeconds === null);
    totals.families = families.size;
    totals.nulls = rows.length;
    if (rows.length !== 6834 || families.size !== 9247) throw new Error('Inventory drift');
    const keys = new Set();
    for (const row of rows) {
      if (!/^converted\/[a-f0-9]{64}(?:[./][a-f0-9]{64})?\.json\.gz$/.test(row.packageBlobKey) ||
          keys.has(row.packageBlobKey) || !/^[a-f0-9]{64}$/.test(row.packageSha256)) throw new Error('Package identity');
      keys.add(row.packageBlobKey);
    }
    report(totals);
    for (const { packageBlobKey: Key, packageSha256 } of rows) {
      const options = reserve(0);
      totals.packages++;
      const { Body, ContentLength: n, ContentRange } = await s3.send(new GetObjectCommand({ Bucket, Key,
        Range: `bytes=0-${bodyLimit - 1}` }), options);
      const abort = () => Body?.destroy?.();
      options.abortSignal.addEventListener('abort', abort, { once: true });
      try {
        options.abortSignal.throwIfAborted();
        charge(n);
        if (ContentRange !== `bytes 0-${n - 1}/${n}`) throw new Error('Incomplete package');
        const bytes = await Body.transformToByteArray();
        if (bytes.length !== n || createHash('sha256').update(bytes).digest('hex') !== packageSha256) throw new Error('Digest drift');
        const { errors, sanity } = classify(JSON.parse(gunzipSync(bytes).toString('utf8')));
        errors.forEach(key => count(totals.reasons, key));
        count(totals.combinations, errors.join('+'));
        if (sanity) count(totals.disagreementOnlySanity, sanity);
        totals.classified++;
      } finally {
        options.abortSignal.removeEventListener('abort', abort);
        abort();
      }
      if (totals.classified === 10 || totals.classified % 500 === 0) report(totals);
    }
    report(totals);
  } catch (error) {
    report({ ...totals, stopped: true });
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3 || process.argv[2] !== '--diagnose-radio-nulls') throw new Error('Explicit diagnostic required');
  const config = { region: 'us-east-1', maxAttempts: 1 };
  const ddb = new DynamoDBClient(config), s3 = new S3Client(config);
  const doc = DynamoDBDocumentClient.from(ddb);
  doc.middlewareStack.add(next => async args => {
    const result = await next(args);
    result.output.responseBytes = Number(result.response.headers['content-length']);
    return result;
  }, { step: 'initialize', name: 'diagnosticResponseSize' });
  try { await diagnose({ doc, s3, env: process.env, report: t => console.log(JSON.stringify(t)) }); }
  catch (error) { console.error(error.name === 'Error' ? error.message : error.name); process.exitCode = 1; }
  finally { ddb.destroy(); s3.destroy(); }
}
