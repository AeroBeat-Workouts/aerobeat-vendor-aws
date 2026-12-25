import { setTimeout as delay } from 'node:timers/promises';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, BatchGetCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { createDynamoActivityStore, createS3BlobStore } from './index.js';
import { runRadioJob } from './radio-job.js';
import { createRecsStorage } from './recs-storage.js';
import { snapshotFromMatches, catalogVersions, completedAthleteCounts, measureRecsCoverage } from '../../aerobeat-bsgen-service/src/domain/recs-snapshot.js';

export { buildSnapshot, scanSongInfo };

async function readCatalog(doc, table) {
  const rows = [];
  let start;
  do {
    const page = await doc.send(new ScanCommand({ TableName: table, ExclusiveStartKey: start,
      ProjectionExpression: '#provider, mapId, sourceVersionHash, packageBlobKey, difficulties, recipe.musicalVariants, chartKey, inputDigest, radioDurationSeconds',
      ExpressionAttributeNames: { '#provider': 'provider' } }));
    rows.push(...(page.Items ?? []));
    start = page.LastEvaluatedKey;
  } while (start);
  return rows;
}

async function readSongInfo(doc, table, ids) {
  const info = new Map();
  for (let i = 0; i < ids.length; i += 100) {
    let keys = ids.slice(i, i + 100).map(id => ({ pk: `songinfo#${id}` }));
    for (let attempt = 0; keys.length; attempt++) {
      if (attempt === 5) throw new Error('Incomplete song details read');
      if (attempt) await delay(50 * 2 ** (attempt - 1));
      const result = await doc.send(new BatchGetCommand({ RequestItems: { [table]: { Keys: keys } } }));
      for (const row of result.Responses?.[table] ?? []) info.set(row.pk.slice('songinfo#'.length), row.info);
      keys = result.UnprocessedKeys?.[table]?.Keys ?? [];
    }
  }
  return info;
}

// The API role has Scan but not BatchGetItem. Keep that choice local to Radio.
async function scanSongInfo(doc, table, ids) {
  const wanted = new Set(ids);
  const info = new Map();
  let start;
  do {
    const page = await doc.send(new ScanCommand({ TableName: table, ExclusiveStartKey: start,
      FilterExpression: 'begins_with(pk, :prefix)', ExpressionAttributeValues: { ':prefix': 'songinfo#' },
      ProjectionExpression: 'pk, #info', ExpressionAttributeNames: { '#info': 'info' } }));
    for (const row of page.Items ?? []) {
      const id = row.pk.slice('songinfo#'.length);
      if (wanted.has(id)) info.set(id, row.info);
    }
    start = page.LastEvaluatedKey;
  } while (start);
  return info;
}

async function buildSnapshot({ doc, prefix, now, coverageOnly }, loadSongInfo) {
  const builtAt = new Date(now).toISOString();
  const date = builtAt.slice(0, 10);
  const catalog = await readCatalog(doc, `${prefix}catalog`);
  const versions = catalogVersions(catalog);
  const meta = `${prefix}meta`;
  const ids = [...versions.keys()].filter(id => versions.get(id).size);
  const songInfo = await loadSongInfo(doc, meta, ids);
  const { coverage, matched } = measureRecsCoverage(versions, songInfo);
  if (coverageOnly) return { date, coverage };
  if (!coverage.matched) throw new Error('No matched songs; refusing to replace snapshot');
  const activity = createDynamoActivityStore({ doc, table: `${prefix}activity`, meta });
  const events = await activity.since(new Date(now - 30 * 86400000).toISOString());
  const athleteCounts = completedAthleteCounts(events.filter(event => event.at <= builtAt));
  const snapshot = snapshotFromMatches({ date, builtAt, matched, athleteCounts });
  return { date, coverage, catalog, snapshot, events };
}

export async function runRadioNightly({ doc: client, prefix, blobs: store, recipe, converter, yearFile, now = Date.now(), remaining }) {
  // Leave time to return the existing nightly results even on a slow inventory scan.
  function checkTime() {
    if (remaining && remaining() < 15000) throw new DOMException('Radio budget exhausted', 'TimeoutError');
  }
  const doc = { send(command) { checkTime(); return client.send(command); } };
  const blobs = {
    get(key) { checkTime(); return store.get(key); },
    put(...args) { checkTime(); return store.put(...args); },
  };
  const started = Date.now();
  const timings = { stage: 'snapshot' };
  try {
    const { catalog, snapshot, events } = await buildSnapshot({ doc, prefix, now }, scanSongInfo);
    timings.snapshotMs = Date.now() - started;
    return await runRadioJob({ doc, prefix, blobs, recipe, converter, yearFile, now, catalog, snapshot, events, timings });
  } finally {
    console.log(JSON.stringify({ radioTiming: { ...timings, totalMs: Date.now() - started } }));
  }
}

export async function runRecsJob({ doc, storage, prefix, now = Date.now(), coverageOnly = false, radio }) {
  const { date, coverage, catalog, snapshot, events } = await buildSnapshot({ doc, prefix, now, coverageOnly }, readSongInfo);
  if (coverageOnly) return { date, coverage };
  await storage.writeRecsSnapshot(snapshot);
  const result = { date, coverage };
  if (radio) result.radio = await runRadioJob({ ...radio, doc, prefix, now, catalog, snapshot, events });
  return result;
}

export async function handler(event) {
  if (event?.job !== 'recs') throw new Error('Expected recs job');
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const client = new S3Client({}), bucket = process.env.BUCKET;
  const storage = createRecsStorage({ s3: client, bucket });
  const radio = {
    blobs: createS3BlobStore({ client, bucket }),
    yearFile: process.env.RADIO_YEARS_FILE,
    recipe: { bsgenVersion: process.env.STABLE_VERSION, weightsHash: process.env.STABLE_WEIGHTS },
    converter: { converterVersion: process.env.CONVERTER_VERSION, profileHash: process.env.CONVERTER_PROFILE ?? 'default' },
  };
  return runRecsJob({ doc, storage, radio, prefix: process.env.TABLE_PREFIX ?? 'aerobeat-', coverageOnly: event.coverageOnly === true });
}
