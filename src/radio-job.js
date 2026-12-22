import { gunzipSync } from 'node:zlib';
import { ScanCommand } from '@aws-sdk/lib-dynamodb';
import { radioDuration, radioFamilies } from '../../aerobeat-bsgen-service/src/domain/radio-ready.js';
import { buildStation } from '../../aerobeat-bsgen-service/src/domain/radio-pool.js';
import { createRadioStorage } from './radio-storage.js';
import { currentDay } from '../../aerobeat-bsgen-service/src/domain/radio-read.js';

async function readRemoved(doc, table) {
  const removed = new Set();
  let start;
  do {
    const page = await doc.send(new ScanCommand({ TableName: table, ExclusiveStartKey: start,
      ConsistentRead: true, FilterExpression: 'sk = :stone', ExpressionAttributeValues: { ':stone': 'tombstone' },
      ProjectionExpression: 'mapRef' }));
    for (const { mapRef } of page.Items ?? []) removed.add(mapRef.replace('#', ':'));
    start = page.LastEvaluatedKey;
  } while (start);
  return removed;
}

async function readReady({ doc, prefix, catalog, snapshot, blobs, recipe, converter, years }) {
  const removed = await readRemoved(doc, `${prefix}takedowns`);
  const families = radioFamilies({ catalog, snapshot, recipe, converter, removed });
  const ready = new Map();
  for (const [id, row] of families) {
    // Missing or malformed packages exclude that family. Storage errors abort the build.
    const bytes = await blobs.get(row.packageBlobKey);
    if (!bytes) continue;
    let bundle;
    try { bundle = JSON.parse(gunzipSync(bytes).toString('utf8')); } catch { continue; }
    const durationSec = radioDuration(bundle);
    if (!durationSec) continue;
    const versionHash = row.sourceVersionHash;
    ready.set(id, { versionHash, durationSec, year: years?.get(id), cover: `https://cdn.beatsaver.com/${versionHash}.jpg` });
  }
  return { ready, families: families.size };
}

function buildDay({ radio, date, snapshot, ready, previous, released }) {
  const stations = {}, coverage = {};
  for (const station of radio.stations) {
    const { slots, eligibleSec, poolSec } = buildStation({ station, date, snapshot, ready, released,
      previous: previous?.stations[station.id] });
    stations[station.id] = slots;
    coverage[station.id] = { eligibleSec, poolSec, slots: slots.length };
  }
  return { day: { date, stations }, coverage };
}

export async function runRadioJob(input) {
  const { now, releaseHourUtc, blobs, snapshot, released } = input;
  const radio = createRadioStorage(blobs);
  const date = offset => currentDay(now + offset * 86400000, releaseHourUtc).date;
  const tomorrow = await radio.readDay(date(1));
  const later = await radio.readDay(date(2));
  if (tomorrow && later) return { built: {} };
  const { ready, families } = await readReady(input);
  if (!ready.size) throw new Error('No playable Radio families');
  const built = {};
  let previous = tomorrow ?? await radio.readDay(date(0));
  for (const offset of [1, 2]) {
    if (offset === 1 ? tomorrow : later) continue;
    const { day, coverage } = buildDay({ radio, date: date(offset), snapshot, ready, previous, released });
    await blobs.put(`stations/${day.date}.json`, Buffer.from(JSON.stringify(day)));
    built[day.date] = coverage;
    previous = day;
  }
  return { built, families, playable: ready.size };
}
