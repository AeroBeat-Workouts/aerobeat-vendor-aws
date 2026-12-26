import { ScanCommand } from '@aws-sdk/lib-dynamodb';
import { createDynamoActivityStore } from './index.js';
import { runRadioJob } from './radio-job.js';
import { snapshotFromMatches, catalogVersions, completedAthleteCounts, measureRecsCoverage } from '../../aerobeat-bsgen-service/src/domain/recs-snapshot.js';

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

async function buildSnapshot({ doc, prefix, now }) {
  const builtAt = new Date(now).toISOString();
  const date = builtAt.slice(0, 10);
  const catalog = await readCatalog(doc, `${prefix}catalog`);
  const versions = catalogVersions(catalog);
  const meta = `${prefix}meta`;
  const ids = [...versions.keys()].filter(id => versions.get(id).size);
  const songInfo = await scanSongInfo(doc, meta, ids);
  const { coverage, matched } = measureRecsCoverage(versions, songInfo);
  if (!coverage.matched) throw new Error('No matched songs; refusing to replace snapshot');
  const activity = createDynamoActivityStore({ doc, table: `${prefix}activity`, meta });
  const events = await activity.since(new Date(now - 30 * 86400000).toISOString());
  const athleteCounts = completedAthleteCounts(events.filter(event => event.at <= builtAt));
  const snapshot = snapshotFromMatches({ date, builtAt, matched, athleteCounts });
  return { catalog, snapshot, events };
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
    const { catalog, snapshot, events } = await buildSnapshot({ doc, prefix, now });
    timings.snapshotMs = Date.now() - started;
    return await runRadioJob({ doc, prefix, blobs, recipe, converter, yearFile, now, catalog, snapshot, events, timings });
  } finally {
    console.log(JSON.stringify({ radioTiming: { ...timings, totalMs: Date.now() - started } }));
  }
}
