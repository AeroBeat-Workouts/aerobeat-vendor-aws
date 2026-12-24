import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { stationYears } from './radio-years.js';
import { ScanCommand } from '@aws-sdk/lib-dynamodb';
import { radioDuration, radioFamilies } from '../../aerobeat-bsgen-service/src/domain/radio-ready.js';
import { buildStation } from '../../aerobeat-bsgen-service/src/domain/radio-pool.js';
import { createRadioStorage } from './radio-storage.js';
import { createDynamoMetaStores } from './index.js';
import { songKey } from '../../aerobeat-bsgen-service/src/domain/playlists.js';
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

// Count broadcast days, not retries or listeners caught in the same outage.
// A subsequent successful play clears earlier failures. Reconsider after a week.
function excludeBroken(removed, events, now) {
  const history = new Map();
  for (const event of events) {
    if (event.kind !== 'song_play' || event.context !== 'radio' || event.testAccount || !event.stationDate) continue;
    const at = Date.parse(event.at);
    if (!(at <= now && at > now - 7 * 86400000)) continue;
    const row = history.get(event.song) ?? { lastSuccess: 0, failures: new Map() };
    if (event.loadFailed && ['refused', 'fetch', 'decode'].includes(event.failReason)) {
      row.failures.set(event.stationDate, Math.max(at, row.failures.get(event.stationDate) ?? 0));
    } else if (!event.loadFailed && event.durationSec > 0) row.lastSuccess = Math.max(at, row.lastSuccess);
    history.set(event.song, row);
  }
  for (const [song, row] of history) {
    if ([...row.failures.values()].filter(at => at > row.lastSuccess).length >= 2) removed.add(song);
  }
}

async function readReady({ doc, prefix, catalog, snapshot, blobs, recipe, converter, years, events = [], now, timings, inventoryStart }) {
  const removed = await readRemoved(doc, `${prefix}takedowns`);
  excludeBroken(removed, events, now);
  const families = radioFamilies({ catalog, snapshot, recipe, converter, removed });
  const ready = new Map();
  const entries = [...families];
  const packageStart = Date.now();
  Object.assign(timings, { stage: 'packages', inventoryMs: packageStart - inventoryStart, families: entries.length, reads: 0 });
  const durations = new Array(entries.length);
  let next = 0, failed = false, failure;
  async function worker() {
    try {
      while (!failed && next < entries.length) {
        const i = next++;
        const bytes = await blobs.get(entries[i][1].packageBlobKey);
        timings.reads++;
        // Missing or malformed packages exclude only that family.
        if (!bytes) continue;
        let bundle;
        try { bundle = JSON.parse(gunzipSync(bytes).toString('utf8')); } catch { continue; }
        durations[i] = radioDuration(bundle);
      }
    } catch (error) {
      // Stop claiming work, but let other workers drain before reporting the first error.
      if (!failed) failure = error;
      failed = true;
    }
  }
  await Promise.all(Array.from({ length: Math.min(32, entries.length) }, worker));
  timings.packagesMs = Date.now() - packageStart;
  if (failed) throw failure;
  // Build in catalog order, not response order.
  for (const [i, [id, row]] of entries.entries()) {
    const durationSec = durations[i];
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
  const { now, blobs, snapshot, doc, prefix, timings = {} } = input;
  timings.stage = 'inventory';
  const inventoryStart = Date.now();
  const { settings, playlistStore } = createDynamoMetaStores({ table: `${prefix}meta`, doc });
  const releaseHourUtc = Number((await settings.all())['daily.releaseHourUtc'] ?? 5);
  const radio = createRadioStorage(blobs);
  const date = offset => currentDay(now + offset * 86400000, releaseHourUtc).date;
  const tomorrow = await radio.readDay(date(1));
  const later = await radio.readDay(date(2));
  if (tomorrow && later) return { built: {} };
  const years = input.yearFile ? stationYears(snapshot.songs, JSON.parse(await readFile(input.yearFile, 'utf8'))) : input.years;
  const { ready, families } = await readReady({ ...input, years, timings, inventoryStart });
  timings.stage = 'schedule';
  const scheduleStart = Date.now();
  if (!ready.size) throw new Error('No playable Radio families');
  // Anchor to the day of the build, not either future broadcast date.
  const released = new Set();
  for (const offset of [0, -1, -2]) {
    const day = date(offset);
    const id = await playlistStore.getDay(day);
    if (!id) continue;
    const playlist = await playlistStore.get(id);
    if (playlist?.status !== 'scheduled' || playlist.date !== day) continue;
    for (const song of playlist.songs) if (song.provider === 'beatsaver') released.add(songKey(song));
  }
  const built = {};
  let previous = tomorrow ?? await radio.readDay(date(0));
  for (const offset of [1, 2]) {
    if (offset === 1 ? tomorrow : later) continue;
    const { day, coverage } = buildDay({ radio, date: date(offset), snapshot, ready, previous, released });
    await blobs.put(`stations/${day.date}.json`, Buffer.from(JSON.stringify(day)),
      { ifAbsent: true, contentType: 'application/json' });
    built[day.date] = coverage;
    previous = day;
  }
  timings.scheduleMs = Date.now() - scheduleStart;
  timings.stage = 'complete';
  return { built, families, playable: ready.size };
}
