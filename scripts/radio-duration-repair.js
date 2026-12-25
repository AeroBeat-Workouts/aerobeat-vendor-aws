// Standalone, one pass only. No args (or --dry-run) reads live data. Only
// --repair-radio-nulls writes, with RADIO_INVENTORY_SHA256 from a completed
// dry run. Use preset 1.2.3 with the corrected radioDuration, nice 19 and
// MemoryMax=1G. Never restart a stopped repair without review.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { loadavg } from 'node:os';
import { pathToFileURL } from 'node:url';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { normalizeRecipe } from '../../aerobeat-bsgen-service/src/domain/identity.js';
import { selectedMusicalProfilePresetVersion } from '../../aerobeat-bsgen-service/src/domain/selected-musical-profile.js';
import { radioFamilies, radioDuration } from '../../aerobeat-bsgen-service/src/domain/radio-ready.js';
import { buildSnapshot, scanSongInfo } from '../src/recs-job.js';
import { readRemoved, excludeBroken } from '../src/radio-job.js';

const hour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', hour: '2-digit' });
const HOUR = 3_600_000, BODY = 32 * 1024 * 1024, HEADERS = 16 * 1024, NULLS = 6834;
const positive = n => Number.isFinite(n) && n > 0;

// Counts alone cannot detect a positive and a NULL trading places between passes.
export function inventoryHash(families) {
  const entries = [...families.values()].map(r => JSON.stringify([r.chartKey, r.packageBlobKey,
    r.packageSha256, r.sourceVersionHash, r.radioDurationSeconds]));
  return createHash('sha256').update(entries.sort().join('\n')).digest('hex');
}

// --inspect-radio-blobs is inventory-only. Redirect its JSON lines to a private file.
// Only output BeatSaver identifiers and object names, never URLs or arbitrary values.
export function repairRows(families, onMismatch) {
  const rows = [], keys = new Set();
  for (const row of families.values()) {
    if (positive(row.radioDurationSeconds)) continue;
    if (row.radioDurationSeconds !== null) throw new Error('Inventory drift');
    const { chartKey, packageBlobKey, packageSha256, sourceVersionHash } = row;
    if (!/^[a-f0-9]{64}$/.test(chartKey) || keys.has(chartKey) ||
        !/^[a-f0-9]{64}$/.test(packageSha256) || !/^[a-f0-9]{40}$/i.test(sourceVersionHash)) {
      throw new Error('Package identity drift');
    }
    // Source association rewrites the manifest and includes the new byte digest in the key.
    const expected = [`converted/${chartKey}.json.gz`, `converted/${chartKey}.${packageSha256}.json.gz`,
      `converted/${chartKey}/${packageSha256}.json.gz`];
    if (!expected.includes(packageBlobKey)) {
      if (!onMismatch) throw new Error('Blob identity drift');
      const actual = typeof packageBlobKey === 'string' && /^converted\/[a-f0-9]{64}(?:[./][a-f0-9]{64})?\.json\.gz$/i.test(packageBlobKey)
        ? packageBlobKey : '[redacted]';
      const mapId = typeof row.mapId === 'string' && /^[a-f0-9]{1,16}$/i.test(row.mapId) ? row.mapId : '[redacted]';
      onMismatch({ mapId, chartKey, actual, expected });
    }
    keys.add(chartKey);
    rows.push(row);
  }
  if (rows.length !== NULLS || families.size !== NULLS + 2413) throw new Error('Inventory drift');
  return rows;
}

export async function repair({ apply = false, inspectBlobs = false, env, doc, s3, now = Date.now, load = loadavg,
  heap = () => process.memoryUsage().heapUsed, report = () => {} }) {
  const { TABLE_PREFIX: prefix, BUCKET: Bucket, STABLE_VERSION: bsgenVersion, STABLE_WEIGHTS: weightsHash,
    CONVERTER_VERSION: converterVersion, CONVERTER_PROFILE: profileHash } = env;
  if (typeof apply !== 'boolean' || prefix !== 'aerobeat-' || !Bucket || !bsgenVersion || !weightsHash ||
      !converterVersion || !profileHash || selectedMusicalProfilePresetVersion !== '1.2.3') throw new Error('Check configuration');
  if (typeof inspectBlobs !== 'boolean' || (inspectBlobs && apply)) throw new Error('Inspection is read-only');
  if (apply && !/^[a-f0-9]{64}$/.test(env.RADIO_INVENTORY_SHA256)) throw new Error('Dry inventory required');
  const table = `${prefix}catalog`, started = now(), localHour = Number(hour.format(started));
  if (localHour < 6) throw new Error('Nightly window');
  const midnight = Math.floor(started / HOUR) * HOUR + (24 - localHour) * HOUR;
  const deadline = Math.min(started + 2 * HOUR, midnight);
  const totals = { apply, reads: 0, writes: 0, bytes: 0, packages: 0, measured: 0, attempted: 0, updated: 0, verified: 0 };
  function check() {
    const time = now(), average = load()?.[0], used = heap();
    if (!(time >= started && time < deadline)) throw new Error('Time limit');
    if (!Number.isFinite(average) || average < 0 || average >= 20 || !positive(used) || used >= 2_800_000_000) {
      throw new Error('Host limit');
    }
    return deadline - time;
  }
  // Requests are serial. Reserve maximum response sizes and capacity before
  // sending; an update includes both ALL indexes plus its strong readback.
  function reserve(reads, writes, responses) {
    if (totals.reads + reads > (apply ? 75000 : 65000) || totals.writes + writes > (apply ? 50000 : 0) ||
        totals.bytes + responses * (BODY + HEADERS) > 5_000_000_000) throw new Error('Budget exhausted');
    return { abortSignal: AbortSignal.timeout(check()) };
  }
  function charge(bytes) {
    if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > BODY) throw new Error('Invalid response size');
    totals.bytes += bytes + HEADERS;
  }
  async function send(command) {
    const input = command.input, update = command instanceof UpdateCommand;
    if (command instanceof ScanCommand) {
      if (input.TableName === table) input.ProjectionExpression += ', packageSha256';
    } else if (!apply || input.TableName !== table || !(update || command instanceof GetCommand)) {
      throw new Error('Unexpected operation');
    }
    input.ReturnConsumedCapacity = 'TOTAL';
    const options = update ? reserve(512, 1203, 2) : reserve(512, 0, 1);
    if (update) totals.attempted++;
    const response = await doc.send(command, options);
    const units = response.ConsumedCapacity?.CapacityUnits;
    if (!positive(units) || units > (update ? 1203 : 512)) throw new Error('Invalid capacity');
    totals[update ? 'writes' : 'reads'] += units;
    charge(response.responseBytes);
    check();
    return response;
  }
  async function measure({ packageBlobKey: Key, packageSha256 }) {
    if (totals.packages >= NULLS) throw new Error('Package limit');
    const options = apply ? reserve(512, 1203, 3) : reserve(0, 0, 1);
    totals.packages++;
    const { Body, ContentLength: n, ContentRange } = await s3.send(new GetObjectCommand({ Bucket, Key,
      Range: `bytes=0-${BODY - 1}` }), options);
    const stop = () => Body?.destroy?.();
    options.abortSignal.addEventListener('abort', stop, { once: true });
    try {
      check();
      charge(n);
      if (ContentRange !== `bytes 0-${n - 1}/${n}`) throw new Error('Incomplete package');
      const bytes = await Body.transformToByteArray();
      check();
      if (bytes.byteLength !== n || createHash('sha256').update(bytes).digest('hex') !== packageSha256) throw new Error('Digest drift');
      // The new rule includes chartSanity and adds the audio lead exactly once.
      const seconds = radioDuration(JSON.parse(gunzipSync(bytes).toString('utf8')));
      if (!positive(seconds)) throw new Error('Duration rejected');
      totals.measured++;
      return seconds;
    } finally {
      options.abortSignal.removeEventListener('abort', stop);
      stop();
    }
  }
  async function write({ chartKey, packageBlobKey, packageSha256, sourceVersionHash }, seconds) {
    const Key = { chartKey };
    await send(new UpdateCommand({ TableName: table, Key,
      UpdateExpression: 'SET radioDurationSeconds = :seconds',
      ConditionExpression: 'attribute_type(radioDurationSeconds, :nullType) AND packageBlobKey = :blob AND packageSha256 = :sha AND sourceVersionHash = :version',
      ExpressionAttributeValues: { ':nullType': 'NULL', ':seconds': seconds, ':blob': packageBlobKey, ':sha': packageSha256, ':version': sourceVersionHash } }));
    totals.updated++;
    const { Item } = await send(new GetCommand({ TableName: table, Key, ConsistentRead: true,
      ProjectionExpression: 'chartKey, packageBlobKey, packageSha256, sourceVersionHash, radioDurationSeconds' }));
    if (Item?.chartKey !== chartKey || Item.packageBlobKey !== packageBlobKey || Item.packageSha256 !== packageSha256 ||
        Item.sourceVersionHash !== sourceVersionHash || Item.radioDurationSeconds !== seconds) throw new Error('Verification drift');
    totals.verified++;
  }
  try {
    const { catalog, snapshot, events } = await buildSnapshot({ doc: { send }, prefix, now: started }, scanSongInfo);
    const removed = await readRemoved({ send }, `${prefix}takedowns`);
    excludeBroken(removed, events, started);
    const families = radioFamilies({ catalog, snapshot, removed, recipe: normalizeRecipe({ bsgenVersion, weightsHash }),
      converter: { converterVersion, profileHash } });
    totals.families = families.size;
    if (inspectBlobs) {
      totals.mismatches = 0;
      const rows = repairRows(families, mismatch => {
        totals.mismatches++;
        report({ mismatch });
      });
      check();
      totals.nulls = rows.length;
      totals.positives = families.size - rows.length;
      report({ ...totals });
      return totals;
    }
    const rows = repairRows(families);
    const hash = inventoryHash(families);
    if (apply && hash !== env.RADIO_INVENTORY_SHA256) throw new Error('Inventory drift');
    totals.nulls = rows.length;
    totals.positives = families.size - rows.length;
    report({ ...totals });
    for (const row of rows) {
      const seconds = await measure(row);
      if (apply) await write(row, seconds);
      check();
      if (totals.measured === 10) report({ ...totals });
    }
    totals.inventorySha256 = hash;
    report({ ...totals });
    return totals;
  } catch (error) {
    // Never print SDK messages, identifiers or package contents.
    const reason = ['Inventory drift', 'Package identity drift', 'Blob identity drift',
      'Duration rejected', 'Digest drift', 'Verification drift', 'Budget exhausted',
      'Invalid capacity', 'Invalid response size', 'Time limit', 'Host limit'].includes(error?.message)
      ? error.message : 'Other failure';
    report({ ...totals, stopped: true, reason });
    throw error;
  }
}

export function repairMode(args) {
  if (!args.length || (args.length === 1 && args[0] === '--dry-run')) return false;
  if (args.length === 1 && args[0] === '--repair-radio-nulls') return true;
  throw new Error('Expected --dry-run or --repair-radio-nulls');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const inspectBlobs = args.length === 1 && args[0] === '--inspect-radio-blobs';
  const apply = !inspectBlobs && repairMode(args);
  const config = { region: 'us-east-1', maxAttempts: 1 };
  const ddb = new DynamoDBClient(config), s3 = new S3Client(config);
  const doc = DynamoDBDocumentClient.from(ddb);
  doc.middlewareStack.add(next => async args => {
    const result = await next(args);
    result.output.responseBytes = Number(result.response.headers['content-length']);
    return result;
  }, { step: 'initialize', name: 'repairResponseSize' });
  try { await repair({ apply, inspectBlobs, env: process.env, doc, s3, report: t => console.log(JSON.stringify(t)) }); }
  catch { console.error('Radio pass stopped; review aggregate totals before any further action.'); process.exitCode = 1; }
  finally { ddb.destroy(); s3.destroy(); }
}
