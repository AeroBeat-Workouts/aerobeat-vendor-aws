import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, BatchGetCommand } from '@aws-sdk/lib-dynamodb';
import { measureRecsCoverage } from '../../aerobeat-bsgen-service/src/domain/recs-snapshot.js';
import { frozenPins } from './recs-sample.js';
import { openInventory } from './recs-fill-store.js';
import { fetchPinned } from './recs-provider.js';

function report(fields) { console.log(JSON.stringify({ at: new Date().toISOString(), ...fields })); }

export async function retry(action, pause = delay, log = report) {
  let backoff = 2000;
  for (;;) {
    try { return await action(); }
    catch (e) {
      const status = e.status ?? e.$metadata?.httpStatusCode;
      if (!(status >= 500 || [408, 429].includes(status) || e.$retryable ||
        ['TimeoutError', 'AbortError', 'ThrottlingException', 'ProvisionedThroughputExceededException',
          'RequestLimitExceeded', 'UnprocessedKeys'].includes(e.name) ||
        ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENETUNREACH', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT'].includes(e.cause?.code ?? e.code))) throw e;
      const wait = Math.max(backoff, e.retryMs || 0);
      log({ fault: e.name, status, wait });
      await pause(wait);
      backoff = Math.min(300000, backoff * 2);
    }
  }
}

export function providerRequest(get = fetch, pause = delay, log = report) {
  let next = 0;
  return (url, options) => retry(async () => {
    if (next > Date.now()) await pause(next - Date.now());
    next = Date.now() + 1000;
    const response = await get(url, { ...options, signal: AbortSignal.timeout(4000) });
    if ([408, 429].includes(response.status) || response.status >= 500) {
      const after = response.headers.get('retry-after');
      const retryMs = Number.isFinite(Number(after)) ? Number(after) * 1000 : Date.parse(after) - Date.now();
      await response.body?.cancel().catch(() => {});
      throw Object.assign(new Error('Provider retry'), { status: response.status, retryMs });
    }
    return response;
  }, pause, log);
}

export async function coverage(pins, send, pause = delay) {
  const table = 'aerobeat-meta';
  const rows = new Map();
  const ids = [...pins.keys()];
  for (let i = 0; i < ids.length; i += 20) {
    if (i) await pause(2000);
    let Keys = ids.slice(i, i + 20).map(id => ({ pk: `songinfo#${id}` }));
    await retry(async () => {
      const result = await send(new BatchGetCommand({ RequestItems: { [table]: { Keys, ConsistentRead: false } } }));
      for (const row of result.Responses?.[table] ?? []) rows.set(row.pk.slice(9), row.info);
      Keys = result.UnprocessedKeys?.[table]?.Keys;
      if (Keys?.length) throw Object.assign(new Error(), { name: 'UnprocessedKeys' });
    }, pause);
  }
  const versions = new Map([...pins].map(([id, hash]) => [id, new Set([hash])]));
  return measureRecsCoverage(versions, rows).coverage;
}

async function main() {
  const [, , file, mode] = process.argv;
  if (!file || process.argv.length > 4 || (mode && mode !== '--fill')) throw new Error('Invalid arguments');
  const bytes = readFileSync(file);
  const pins = frozenPins(bytes.toString().trim().split(/\r?\n/).map(line => JSON.parse(line)));
  if (pins.size !== 9636) throw new Error('Unexpected frozen count');
  const run = '4cfzk.4-' + createHash('sha256').update(bytes).digest('hex');
  report({ run, pins: pins.size, live: Boolean(mode) });
  if (!mode) return;
  process.umask(0o077);
  const db = openInventory(`${file}.fill.sqlite`, run);
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-east-1', maxAttempts: 1 }));
  const request = providerRequest();
  let reads = 0, writes = 0;
  const send = command => retry(async () => {
    command.input.ReturnConsumedCapacity = 'TOTAL';
    const result = await client.send(command);
    const used = result.ConsumedCapacity;
    if (command.input.Item || command.input.UpdateExpression) writes += used?.CapacityUnits ?? 0;
    else reads += (Array.isArray(used) ? used[0] : used)?.CapacityUnits ?? 0;
    return result;
  });
  try {
    const repair = await db.repairUnknown(send);
    report({ repair, reads, writes });
    const initialWrites = writes;
    let n = 0;
    for (const [song, hash] of pins) {
      const before = writes;
      await db.fill(song, () => retry(() => fetchPinned(song, hash, request)), send);
      if (++n === 1 || n % 100 === 0 || (before === initialWrites && writes > before)) report({ n, counts: db.counts(), reads, writes });
    }
    report({ n, counts: db.counts(), reads, writes });
    report({ coverage: await coverage(pins, send), reads, writes });
  } finally { db.close(); client.destroy(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(e => {
    report({ fault: e.name, code: e.code, status: e.status ?? e.$metadata?.httpStatusCode });
    process.exitCode = 1;
  });
}
