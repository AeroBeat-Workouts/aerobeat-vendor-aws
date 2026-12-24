import test from 'node:test';
import assert from 'node:assert/strict';
import { measureRadio } from '../src/radio-recovery.js';
import { createRadioStorage } from '../src/radio-storage.js';
import { readRadio } from '../../aerobeat-bsgen-service/src/domain/radio-read.js';

const dry = { job: 'radio-only', mode: 'dry-measure' };
const dates = ['2026-12-25', '2026-12-26'];
const targets = dates.map(date => `stations/${date}.json`);
const options = { ifAbsent: true, contentType: 'application/json' };
const digest = 'b'.repeat(64);
const base = `converted/${'a'.repeat(64)}`;
const packages = ['', `.${digest}`, `/${digest}`].map(suffix => `${base}${suffix}.json.gz`);
const today = 'stations/2026-12-24.json';
const start = Date.parse('2026-12-24T00:00:00-05:00');
const cutoff = Date.parse('2026-12-24T20:00:00-05:00');
const ids = createRadioStorage({}).stations.map(s => s.id);

test.beforeEach(t => t.mock.timers.enable({ apis: ['Date'], now: start }));

function fixture(change = () => {}) {
  const reads = [], details = [];
  const input = {
    remaining: () => 900000, createRadioStorage,
    async readRadio(radio, at, id) {
      const response = await readRadio(radio, at, id);
      if (id) details.push([response.date, id]);
      return response;
    },
    async get(key) {
      reads.push(key);
      return Buffer.from('existing day or package');
    },
    async runRadioNightly({ blobs, now, remaining }) {
      assert.equal(now, start);
      assert.ok(remaining() > 0);
      for (const key of targets) assert.equal(await blobs.get(key), null);
      for (const key of [today, ...packages]) await blobs.get(key);
      const built = {};
      for (const date of dates) {
        const stations = Object.fromEntries(ids.map(id => [id, [
          { i: 0, startSec: 0, endSec: 91.25, provider: 'beatsaver', mapId: 'a' },
          { i: 1, startSec: 101.25, endSec: 225, provider: 'beatsaver', mapId: 'b' },
        ]]));
        if (date === dates[1]) change(stations[ids[0]], stations);
        built[date] = Object.fromEntries(Object.entries(stations).map(([id, slots]) => [id, { slots: slots.length }]));
        await blobs.put(`stations/${date}.json`, Buffer.from(JSON.stringify({ date, stations })), options);
      }
      return { families: 3, playable: 2, built };
    },
  };
  return { input, reads, details };
}

test('mask only the recovered dates; validate both days and all three converted forms', async () => {
  const { input, reads, details } = fixture();
  const result = await measureRadio(dry, input);
  assert.deepEqual(reads, [today, ...packages]);
  assert.deepEqual(details, dates.flatMap(date => ids.map(id => [date, id])));
  assert.deepEqual(result, { mode: dry.mode, writes: 0, families: 3, playable: 2,
    days: dates.map(date => ({ date, stations: 16, slots: 32 })), elapsedMs: 0, remainingMs: 900000 });
});

test('reject recovery, HTTP, extra fields, expired window and low budget before reads', async t => {
  const { input, reads } = fixture();
  for (const event of [null, {}, { job: 'radio-only' }, { ...dry, job: 'nightly' }, { ...dry, mode: 'recover' },
    { ...dry, date: dates[0] }, { ...dry, requestContext: {} }, { ...dry, httpMethod: 'POST' }]) {
    await assert.rejects(measureRadio(event, input), /event/);
  }
  for (const remaining of [undefined, () => 14999, () => NaN, () => Infinity]) {
    await assert.rejects(measureRadio(dry, { ...input, remaining }), /budget/);
  }
  for (const now of [start - 1, cutoff, cutoff + 1]) {
    t.mock.timers.setTime(now);
    await assert.rejects(measureRadio(dry, input), /window/);
  }
  assert.deepEqual(reads, []);
});

test('reject missing previous day and propagate read failures', async () => {
  const { input } = fixture();
  await assert.rejects(measureRadio(dry, { ...input, get: () => null }), /previous/);
  await assert.rejects(measureRadio(dry, { ...input, get: () => { throw new Error('denied'); } }), /denied/);
});

test('disallowed reads never reach storage; rejection logs are bounded JSON', async t => {
  const log = t.mock.method(console, 'error', () => {});
  const invalid = ['stations/2026-12-23.json', 'stations/2026-12-27.json', `${base}.x.json.gz`,
    `${base}/${digest}/extra.json.gz`, `${base}.json.gz\n${'x'.repeat(240)}`, 'recs/snapshot.json.gz'];
  for (const key of invalid) {
    const { input, reads } = fixture();
    input.runRadioNightly = ({ blobs }) => blobs.get(key);
    await assert.rejects(measureRadio(dry, input), /key/);
    assert.deepEqual(reads, []);
    assert.equal(JSON.parse(log.mock.calls.at(-1).arguments[0]).key, key.slice(0, 180));
  }
});

test('only conditional in-memory staging is available; reject attempted storage writes', async t => {
  t.mock.method(console, 'error', () => {});
  const { input } = fixture();
  for (const op of ['create', 'delete', 'send']) {
    input.runRadioNightly = ({ blobs }) => blobs[op](today);
    await assert.rejects(measureRadio(dry, input), TypeError);
  }
  for (const [key, opts] of [[today, options], [targets[0], {}], [targets[1], { ...options, contentType: 'text/plain' }]]) {
    input.runRadioNightly = ({ blobs }) => blobs.put(key, Buffer.alloc(0), opts);
    await assert.rejects(measureRadio(dry, input), /key|Unsafe/);
  }
});

test('invalid second day or mismatched reader fails measurement', async () => {
  for (const change of [slots => slots.splice(0), (_, stations) => delete stations[ids[0]],
    slots => slots[1].i++, slots => slots[1].startSec++, slots => slots[0].endSec = 0,
    slots => slots[1].endSec = 86391, slots => slots[1].endSec = null]) {
    await assert.rejects(measureRadio(dry, fixture(change).input), /Invalid Radio/);
  }
  const { input } = fixture();
  input.readRadio = async (...args) => args[2] ? { slots: [] } : readRadio(...args);
  await assert.rejects(measureRadio(dry, input), /detail mismatch/);
});
