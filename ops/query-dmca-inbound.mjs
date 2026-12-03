#!/usr/bin/env node
// One-shot operator read. No credential lookup is performed until the CLI sends
// its Query using the SDK's normal runtime credential provider chain.
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { pathToFileURL } from 'node:url';

const PK = 'dmca-inbound';
const ID = /^[a-f0-9]{64}$/;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const canonicalTime = value => typeof value === 'string' && TIME.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const safeKey = key => key && typeof key === 'object' && !Array.isArray(key)
  && Object.keys(key).sort().join(',') === 'pk,sk' && key.pk === PK
  && typeof key.sk === 'string' && canonicalTime(key.sk.slice(0, 24))
  && key.sk[24] === '#' && ID.test(key.sk.slice(25));

function decodeCursor(cursor) {
  if (typeof cursor !== 'string' || cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(cursor)) throw new Error('Invalid cursor');
  const key = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  if (!safeKey(key) || Buffer.from(JSON.stringify(key)).toString('base64url') !== cursor) throw new Error('Invalid cursor');
  return key;
}

/** Inject a document client with send(command) for offline testing. */
export function createDmcaInboundQuery({ doc }) {
  if (!doc || typeof doc.send !== 'function') throw new Error('Document client required');
  return async function query({ since, limit = 50, cursor } = {}) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Invalid limit');
    let start;
    if (since !== undefined) {
      // Require an ISO date-time with an explicit timezone, not local/date-only input.
      if (typeof since !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(since)
          || !Number.isFinite(Date.parse(since))
          || new Date(`${since.slice(0, 10)}T00:00:00.000Z`).toISOString().slice(0, 10) !== since.slice(0, 10)) throw new Error('Invalid since');
      start = new Date(since).toISOString();
    }
    const key = cursor === undefined ? undefined : decodeCursor(cursor);
    if (start && key && key.sk < `${start}#`) throw new Error('Cursor precedes since');
    const result = await doc.send(new QueryCommand({
      TableName: 'aerobeat-social',
      KeyConditionExpression: '#pk = :pk' + (start ? ' AND #sk >= :since' : ''),
      ExpressionAttributeNames: { '#pk': 'pk', ...(start ? { '#sk': 'sk' } : {}), '#d': 'd' },
      ExpressionAttributeValues: { ':pk': PK, ...(start ? { ':since': `${start}#` } : {}) },
      ProjectionExpression: '#d',
      Limit: limit,
      ScanIndexForward: true,
      ConsistentRead: true,
      ...(key ? { ExclusiveStartKey: key } : {}),
    }));
    if (result.Items !== undefined && !Array.isArray(result.Items)) throw new Error('Invalid response');
    const rows = result.Items ?? [];
    if (rows.length > limit) throw new Error('Invalid response');
    const items = rows.map(row => {
      const d = row?.d;
      if (!d || !ID.test(d.incomingId) || typeof d.incomingId !== 'string' || !canonicalTime(d.receivedAt)) throw new Error('Invalid metadata');
      return { incomingId: d.incomingId, receivedAt: d.receivedAt };
    });
    let nextCursor = null;
    if (result.LastEvaluatedKey && Object.keys(result.LastEvaluatedKey).length) {
      if (!safeKey(result.LastEvaluatedKey)) throw new Error('Invalid response cursor');
      const { pk, sk } = result.LastEvaluatedKey;
      nextCursor = Buffer.from(JSON.stringify({ pk, sk })).toString('base64url');
    }
    return { items, nextCursor };
  };
}

async function main(args) {
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    const name = new Map([['--since', 'since'], ['--limit', 'limit'], ['--cursor', 'cursor']]).get(args[i]);
    if (!name || options[name] !== undefined || args[i + 1] === undefined) throw new Error('Invalid arguments');
    options[name] = args[i + 1];
  }
  if (options.limit !== undefined) {
    if (!/^(?:[1-9]|[1-9][0-9]|100)$/.test(options.limit)) throw new Error('Invalid limit');
    options.limit = Number(options.limit);
  }
  const { DynamoDBClient } = await import('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient } = await import('@aws-sdk/lib-dynamodb');
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-east-1' }));
  const result = await createDmcaInboundQuery({ doc })(options);
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(() => {
    console.error('DMCA metadata query failed. Check arguments and read-only operator access.');
    process.exitCode = 1;
  });
}
