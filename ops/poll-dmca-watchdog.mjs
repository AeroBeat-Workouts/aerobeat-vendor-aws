#!/usr/bin/env node
// One read-only poll plus explicit local acknowledgment after the Coordinator alerts.
// Copyright records, email, and AWS settings are never mutated.
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createDmcaWatchQuery } from './query-dmca-inbound.mjs';

const empty = () => ({ web: [], incoming: [] });
const validState = s => s && Array.isArray(s.web) && Array.isArray(s.incoming)
  && [...s.web, ...s.incoming].every(id => typeof id === 'string');

export async function pollDmcaWatch(query, seen = empty()) {
  if (!validState(seen)) throw new Error('Invalid local state');
  const web = new Map(), mail = new Map();
  let cursor, webCursor, mailDone = false, webDone = false;
  while (!mailDone || !webDone) {
    const page = await query({ limit: 100, cursor, webCursor });
    if (!mailDone) {
      for (const r of page.inbound.items) mail.set(r.incomingId, { incomingId: r.incomingId, receivedAt: r.receivedAt });
      cursor = page.inbound.nextCursor ?? undefined;
      mailDone = !cursor;
    }
    if (!webDone) {
      for (const r of page.webQueue.items) web.set(r.id, { id: r.id, receivedAt: r.receivedAt });
      webCursor = page.webQueue.nextCursor ?? undefined;
      webDone = !webCursor;
    }
  }
  const knownWeb = new Set(seen.web), knownMail = new Set(seen.incoming);
  return {
    checkedAt: new Date().toISOString(),
    newWebNotices: [...web.values()].filter(r => !knownWeb.has(r.id)),
    newIncomingMail: [...mail.values()].filter(r => !knownMail.has(r.incomingId)),
    pendingWebCount: web.size, incomingCount: mail.size,
  };
}

export function acknowledgeDmcaWatch(seen, poll) {
  if (!validState(seen) || !Array.isArray(poll?.newWebNotices) || !Array.isArray(poll?.newIncomingMail)) throw new Error('Invalid acknowledgment');
  const web = poll.newWebNotices.map(r => r.id), incoming = poll.newIncomingMail.map(r => r.incomingId);
  if (![...web, ...incoming].every(id => typeof id === 'string' && /^[a-z0-9-]{1,128}$/.test(id))) throw new Error('Invalid acknowledgment IDs');
  return { web: [...new Set([...seen.web, ...web])].sort(), incoming: [...new Set([...seen.incoming, ...incoming])].sort() };
}

async function main(args) {
  const opts = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!['--state', '--ack'].includes(args[i]) || !args[i + 1] || opts[args[i]]) throw new Error('Invalid arguments');
    opts[args[i]] = args[i + 1];
  }
  if (!opts['--state']) throw new Error('A private local state path is required');
  const statePath = resolve(opts['--state']);
  let seen;
  try { seen = JSON.parse(await readFile(statePath, 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') throw e; seen = empty(); }
  if (!validState(seen)) throw new Error('Invalid local state');
  if (opts['--ack']) {
    // Ack exactly the saved poll snapshot, never unseen notices arriving later.
    const snapshot = JSON.parse(await readFile(resolve(opts['--ack']), 'utf8'));
    const next = acknowledgeDmcaWatch(seen, snapshot);
    await mkdir(dirname(statePath), { recursive: true, mode: 0o700 });
    const temp = `${statePath}.${process.pid}.tmp`;
    await writeFile(temp, `${JSON.stringify(next)}\n`, { mode: 0o600 });
    await rename(temp, statePath);
    process.stdout.write(`${JSON.stringify({ acknowledged: { web: snapshot.newWebNotices.length, incoming: snapshot.newIncomingMail.length } })}\n`);
    return;
  }
  const { DynamoDBClient } = await import('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient } = await import('@aws-sdk/lib-dynamodb');
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-east-1' }));
  const result = await pollDmcaWatch(createDmcaWatchQuery({ doc }), seen);
  // IDs/time/counts only. Poll does NOT mark alerts delivered. Retain the snapshot
  // and acknowledge only after successful Coordinator/phone routing.
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(() => {
    console.error('DMCA watchdog poll failed; local state was not advanced.');
    process.exitCode = 1;
  });
}
