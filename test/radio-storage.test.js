import test from 'node:test';
import assert from 'node:assert/strict';
import { createRadioStorage } from '../src/radio-storage.js';
import { createApi } from '../../aerobeat-bsgen-service/src/api/handler.js';

test('authorized station reads use private date keys, daily settings and bundled cover IDs', async () => {
  const reads = [];
  const slot = { i: 0, startSec: 0, endSec: 160, cover: 'https://example.org/song.jpg' };
  const radio = createRadioStorage({ async get(key) {
    reads.push(key);
    return new TextEncoder().encode(JSON.stringify({ date: '2026-12-21', stations: { 'peak-hour': [slot] } }));
  } });
  const api = createApi({ radio, pipeline: {}, now: () => Date.parse('2026-12-21T04:00:01Z'),
    settings: { all: async () => ({ 'daily.releaseHourUtc': 4 }) },
    resolveIdentity: async token => ({ subject: token, tier: token, verified: true }) });
  const list = token => api.handle({ method: 'GET', path: '/v1/stations', headers: { authorization: `Bearer ${token}` } });
  assert.equal((await list('free')).status, 403);
  assert.deepEqual(reads, []);
  const { body, status } = await list('paid');
  assert.equal(status, 200);
  assert.deepEqual(reads, ['stations/2026-12-21.json']);
  assert.equal(body.stations.length, 16);
  assert.equal(body.stations[0].id, 'warm-up-wave');
  assert.equal(body.stations[15].id, 'eras-2020s');
  assert.ok(body.stations.every(s => s.cover === s.id && s.tier === 'pro' && !('include' in s)));
  assert.deepEqual(body.stations[10].currentSlot, slot);
  assert.equal(body.stations[10].maxNps, null);
  assert.equal(body.stations[0].offAir, true);
});

test('missing files are off air; a misdated file never leaks future slots', async () => {
  const read = bytes => createRadioStorage({ get: async () => bytes }).readDay('2026-12-21');
  assert.equal(await read(null), null);
  await assert.rejects(read(Buffer.from('{"date":"2026-12-22","stations":{}}')), /Unexpected radio/);
});
