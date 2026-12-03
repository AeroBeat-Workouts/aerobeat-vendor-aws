import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { suite, test } from '../scripts/run-tests.js';
import { pollDmcaWatch, acknowledgeDmcaWatch } from '../ops/poll-dmca-watchdog.mjs';

suite('DMCA watchdog local dedupe');
const time = '2026-12-03T20:00:00.000Z';
const web = id => ({ id, status: 'received', receivedAt: time, claimant: 'NEVER OUTPUT' });
const mail = incomingId => ({ incomingId, receivedAt: time, body: 'NEVER OUTPUT' });
const page = (w, m, wc = null, mc = null) => ({ webQueue: { items: w, nextCursor: wc }, inbound: { items: m, nextCursor: mc } });

test('drains unequal page counts without restarting a completed source or leaking extra fields', async () => {
  let calls = 0;
  const pages = [page([web('web-one')], [mail('a'.repeat(64))], 'w2'), page([web('web-two')], [mail('a'.repeat(64))], 'w3'), page([web('web-three')], [mail('a'.repeat(64))])];
  const result = await pollDmcaWatch(async () => pages[calls++], { web: ['web-one'], incoming: [] });
  assert.equal(calls, 3);
  assert.deepEqual(result.newWebNotices.map(r => r.id), ['web-two', 'web-three']);
  assert.equal(result.newIncomingMail.length, 1);
  assert.equal(result.pendingWebCount, 3);
  assert.doesNotMatch(JSON.stringify(result), /NEVER OUTPUT|claimant|body/);
});

test('poll does not acknowledge an unsent alert; explicit snapshot acknowledgment dedupes it', async () => {
  const seen = { web: [], incoming: [] };
  const query = async () => page([web('web-new')], [mail('b'.repeat(64))]);
  const first = await pollDmcaWatch(query, seen);
  assert.equal((await pollDmcaWatch(query, seen)).newWebNotices.length, 1);
  assert.deepEqual(seen, { web: [], incoming: [] });
  const next = acknowledgeDmcaWatch(seen, first);
  assert.equal((await pollDmcaWatch(query, next)).newWebNotices.length, 0);
  assert.equal((await pollDmcaWatch(query, next)).newIncomingMail.length, 0);
  const later = await pollDmcaWatch(async () => page([web('web-new'), web('web-later')], []), next);
  assert.deepEqual(later.newWebNotices.map(r => r.id), ['web-later']);
});

test('query failures never manufacture an acknowledgment or advance local state', async () => {
  const seen = { web: ['previous'], incoming: [] };
  await assert.rejects(pollDmcaWatch(async () => { throw new Error('Unavailable'); }, seen), /Unavailable/);
  assert.deepEqual(seen, { web: ['previous'], incoming: [] });
  assert.throws(() => acknowledgeDmcaWatch(seen, { newWebNotices: [{ id: '../bad' }], newIncomingMail: [] }), /Invalid/);
});

test('actual CLI acknowledgment writes only ID state without initializing AWS or sending mail', async () => {
  const dir = await mkdtemp(resolve('.tmp/dmca-watchdog-test-'));
  try {
    const state = join(dir, 'seen.json'), snapshot = join(dir, 'poll.json');
    await writeFile(snapshot, JSON.stringify({ newWebNotices: [{ id: 'web-owned', receivedAt: time }], newIncomingMail: [{ incomingId: 'c'.repeat(64), receivedAt: time }] }));
    const out = execFileSync(process.execPath, ['ops/poll-dmca-watchdog.mjs', '--state', state, '--ack', snapshot], { encoding: 'utf8', env: { ...process.env, AWS_EC2_METADATA_DISABLED: 'true', AWS_SHARED_CREDENTIALS_FILE: '/dev/null', AWS_CONFIG_FILE: '/dev/null' } });
    assert.deepEqual(JSON.parse(out), { acknowledged: { web: 1, incoming: 1 } });
    assert.deepEqual(JSON.parse(await readFile(state, 'utf8')), { web: ['web-owned'], incoming: ['c'.repeat(64)] });
  } finally { await rm(dir, { recursive: true, force: true }); }
});
