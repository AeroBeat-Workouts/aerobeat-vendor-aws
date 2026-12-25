// Standalone operator command. Never imported by the Lambda or nightly jobs.
import { pathToFileURL } from 'node:url';
import { loadavg } from 'node:os';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { normalizeRecipe } from '../../aerobeat-bsgen-service/src/domain/identity.js';
import { selectedMusicalProfilePresetVersion } from '../../aerobeat-bsgen-service/src/domain/selected-musical-profile.js';
import { radioFamilies } from '../../aerobeat-bsgen-service/src/domain/radio-ready.js';
import { buildSnapshot, scanSongInfo } from '../src/recs-job.js';
import { readRemoved, excludeBroken } from '../src/radio-job.js';
import { backfillRadioDurations } from '../src/radio-duration-backfill.js';

const hour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', hour: '2-digit' });
const HOUR = 3600000;
// Deduct both Dec 25 inventories, rounding each runtime up to whole minutes.
const MAX_BYTES = 12_000_000_000 - 202_289_996 - 202_882_057;
const MAX_READS = 200_000 - 56_549 - 56_716.5;
const MAX_TIME = 5 * HOUR - 3 * 60_000;
// Allow for DynamoDB JSON expansion of a 1 MiB scan, plus response headers.
const BODY = 32 * 1024 * 1024, HEADERS = 16 * 1024;
const converted = /^converted\/[a-f0-9]{64}(?:[./][a-f0-9]{64})?\.json\.gz$/;

export async function migrate({ apply, scanOnly = false, env, doc, s3, now = Date.now, load = loadavg, report = () => {} }) {
  if (!(scanOnly === true && apply === false) && !(scanOnly === false && apply === true)) {
    throw new Error('Explicit migration approval required');
  }
  const { TABLE_PREFIX: prefix, BUCKET: Bucket, STABLE_VERSION: bsgenVersion, STABLE_WEIGHTS: weightsHash,
    CONVERTER_VERSION: converterVersion, CONVERTER_PROFILE: profileHash = 'default' } = env;
  if (prefix !== 'aerobeat-' || !Bucket || !bsgenVersion || !weightsHash || !converterVersion || !profileHash) {
    throw new Error('Missing Radio configuration');
  }
  const table = `${prefix}catalog`, started = now(), localHour = Number(hour.format(started));
  if (localHour < 6) throw new Error('Nightly window');
  const midnight = Math.floor(started / HOUR) * HOUR + (24 - localHour) * HOUR;
  if (selectedMusicalProfilePresetVersion !== '1.2.3') throw new Error('Radio requires selection preset 1.2.3');
  const deadline = Math.min(started + MAX_TIME, midnight);
  const totals = { reads: 0, writes: 0, bytes: 0, packages: 0, updated: 0, verified: 0, measured: 0, unusable: 0 };
  function check() {
    if (scanOnly && !(load()[0] < 20)) throw new Error('Scan load limit');
    const time = now();
    if (!(time >= started && time < deadline)) throw new Error('Time budget exhausted');
    return deadline - time;
  }
  function reserve(reads, writes, responses) {
    if (totals.reads + reads > MAX_READS || totals.writes + writes > 150000 ||
        totals.bytes + responses * (BODY + HEADERS) > MAX_BYTES) throw new Error('Migration budget exhausted');
    return { abortSignal: AbortSignal.timeout(check()) };
  }
  function charge(bytes) {
    if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > BODY) throw new Error('Invalid response size');
    totals.bytes += bytes + HEADERS;
  }
  async function send(command) {
    if (scanOnly && !(command instanceof ScanCommand)) throw new Error('Scan only');
    const update = command instanceof UpdateCommand;
    const input = command.input;
    if (command instanceof ScanCommand) {
      if (input.TableName === table) input.ProjectionExpression += ', packageSha256';
    } else if ((!update && !(command instanceof GetCommand)) || input.TableName !== table) {
      throw new Error('Unexpected migration operation');
    }
    // TOTAL includes both ALL-projection indexes. Reserve for a maximum-size
    // item and both copies, and leave room for strong verification after SET.
    input.ReturnConsumedCapacity = 'TOTAL';
    const response = await doc.send(command, update ? reserve(512, 1203, 2) : reserve(512, 0, 1));
    const units = response.ConsumedCapacity?.CapacityUnits;
    if (!Number.isFinite(units) || units <= 0) throw new Error('Missing capacity telemetry');
    totals[update ? 'writes' : 'reads'] += units;
    charge(response.responseBytes);
    check();
    if (units > (update ? 1203 : 512)) throw new Error('Unexpected capacity');
    return response;
  }
  const blobs = { async get(Key) {
    const options = reserve(512, 1203, 3); // package, update and strong readback
    const result = await s3.send(new GetObjectCommand({ Bucket, Key, Range: `bytes=0-${BODY - 1}` }), options);
    const { Body, ContentLength: length, ContentRange } = result;
    // GetObject resolves at headers. Keep the deadline on the body too.
    const stop = () => Body?.destroy?.();
    options.abortSignal.addEventListener('abort', stop, { once: true });
    try {
      check();
      charge(length);
      if (ContentRange !== `bytes 0-${length - 1}/${length}`) throw new Error('Incomplete package');
      const bytes = await Body.transformToByteArray();
      if (bytes.byteLength !== length) throw new Error('Package length drift');
      totals.packages++;
      check();
      return bytes;
    } finally {
      options.abortSignal.removeEventListener('abort', stop);
      stop();
    }
  } };
  const writer = { async send(command) {
    await send(command);
    totals.updated++;
    const { Key, ExpressionAttributeValues: values } = command.input;
    const { Item } = await send(new GetCommand({ TableName: table, Key, ConsistentRead: true,
      ProjectionExpression: 'chartKey, packageBlobKey, packageSha256, sourceVersionHash, radioDurationSeconds' }));
    if (Item?.chartKey !== Key.chartKey || Item.packageBlobKey !== values[':blob'] ||
        Item.packageSha256 !== values[':sha'] || Item.sourceVersionHash !== values[':version'] ||
        Item.radioDurationSeconds !== values[':seconds']) throw new Error('Verification drift');
    totals.verified++;
    totals[values[':seconds'] === null ? 'unusable' : 'measured']++;
    if (totals.verified === 10 || totals.verified % 500 === 0) report({ ...totals });
  } };
  try {
    const { catalog, snapshot, events } = await buildSnapshot({ doc: { send }, prefix, now: started }, scanSongInfo);
    const removed = await readRemoved({ send }, `${prefix}takedowns`);
    excludeBroken(removed, events, started);
    const families = radioFamilies({ catalog, snapshot, removed, recipe: normalizeRecipe({ bsgenVersion, weightsHash }),
      converter: { converterVersion, profileHash } });
    const rows = [...families.values()].filter(row => row.radioDurationSeconds === undefined && row.packageSha256);
    totals.families = families.size;
    totals.eligible = rows.length;
    if (!rows.length) throw new Error('Empty Radio inventory');
    if (rows.length > 9247) throw new Error('Row budget exceeded');
    const keys = new Set();
    for (const row of rows) {
      if (!converted.test(row.packageBlobKey) || keys.has(row.packageBlobKey) || !/^[a-f0-9]{64}$/.test(row.packageSha256)) {
        throw new Error('Unexpected package identity');
      }
      keys.add(row.packageBlobKey);
    }
    if (scanOnly) {
      check();
      return { ...totals, sampleIds: rows.slice(0, 10).map(row => row.mapId) };
    }
    // The reusable helper normally skips digest drift. Stop this pass instead.
    for (const row of rows) {
      const result = await backfillRadioDurations({ families: [row], blobs, table, writer });
      if (result.updated !== 1) throw new Error('Package digest drift');
    }
    check();
    return totals;
  } catch (error) {
    report({ ...totals, stopped: true });
    throw error;
  }
}

async function main(args) {
  const scanOnly = args[0] === '--scan-radio-duration';
  const apply = args[0] === '--apply-radio-duration';
  if (args.length !== 1 || (!apply && !scanOnly)) throw new Error('Explicit migration approval required');
  const config = { region: 'us-east-1', maxAttempts: 1 };
  const ddb = new DynamoDBClient(config), s3 = apply ? new S3Client(config) : undefined;
  const doc = DynamoDBDocumentClient.from(ddb);
  // Use HTTP body length, not re-serialized DocumentClient objects (which
  // omit DynamoDB's attribute types). Fail closed if telemetry is absent.
  doc.middlewareStack.add(next => async args => {
    const result = await next(args);
    result.output.responseBytes = Number(result.response.headers['content-length']);
    return result;
  }, { step: 'initialize', name: 'migrationResponseSize' });
  const report = totals => console.log(JSON.stringify(totals));
  try { report(await migrate({ apply, scanOnly, env: process.env, doc, s3, report })); }
  finally { ddb.destroy(); s3?.destroy(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.name === 'Error' ? error.message : error.name);
    process.exitCode = 1;
  });
}
