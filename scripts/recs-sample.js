// Bounded alternative to a catalog scan. No client or requests on the default path.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { BatchGetCommand, DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { measureRecsCoverage } from '../../aerobeat-bsgen-service/src/domain/recs-snapshot.js';

export function frozenPins(rows) {
  const pins = new Map();
  for (const { mapId, pin } of rows) {
    if (!pin) continue;
    const hash = pin.sourceVersionHash?.toLowerCase();
    if (!/^[a-f0-9]{1,16}$/i.test(mapId) || !/^[a-f0-9]{40}$/.test(hash)) throw new Error('Invalid pin');
    const id = `beatsaver:${mapId.toLowerCase()}`;
    if (pins.has(id) && pins.get(id) !== hash) throw new Error('Conflicting frozen pins');
    pins.set(id, hash);
  }
  return pins;
}

export function selectPins(rows) {
  const pins = frozenPins(rows);
  if (pins.size < 400) throw new Error('Insufficient pins');
  // Stable pseudo-random order independent of file ordering, duplicates and map age.
  const ranked = [...pins.keys()].map(id => [createHash('sha256').update(id).digest('hex'), id]);
  return new Map(ranked.sort().slice(0, 400).map(([, id]) => [id, new Set([pins.get(id)])]));
}

export async function sampleCoverage(rows, doc, pause = delay) {
  const versions = selectPins(rows);
  const ids = [...versions.keys()];
  const info = new Map();
  const table = 'aerobeat-meta';
  let units = 0;
  for (let i = 0; i < ids.length; i += 20) {
    if (i) await pause(2000);
    const Keys = ids.slice(i, i + 20).map(id => ({ pk: `songinfo#${id}` }));
    const response = await doc.send(new BatchGetCommand({ ReturnConsumedCapacity: 'TOTAL',
      RequestItems: { [table]: { Keys, ConsistentRead: false } } }));
    const used = response.ConsumedCapacity?.[0]?.CapacityUnits;
    if (!Number.isFinite(used) || used < 0 || used > 10) throw new Error('Capacity limit or missing telemetry');
    if (response.UnprocessedKeys?.[table]?.Keys?.length) throw new Error('Incomplete batch');
    units += used;
    for (const row of response.Responses?.[table] ?? []) info.set(row.pk.slice('songinfo#'.length), row.info);
  }
  return { units, coverage: measureRecsCoverage(versions, info).coverage };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [, , ranked, daily, mode] = process.argv;
    const rows = [ranked, daily].flatMap(file => readFileSync(file, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line)));
    if (!mode) console.log({ sampled: selectPins(rows).size, requests: 0 });
    else if (mode === '--read-sample' && process.argv.length === 5) {
      const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-east-1', maxAttempts: 1 }));
      console.log(JSON.stringify(await sampleCoverage(rows, doc)));
    } else throw new Error('Invalid arguments');
  } catch (error) {
    // Never print input rows or SDK payloads.
    console.error('Sample stopped:', error.name, error.$metadata?.httpStatusCode ?? 'no status');
    process.exitCode = 1;
  }
}
