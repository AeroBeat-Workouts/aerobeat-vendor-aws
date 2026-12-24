import test from 'node:test';
import assert from 'node:assert/strict';
import { runRadioRecovery } from '../src/radio-recovery.js';
import { createRadioStorage } from '../src/radio-storage.js';
import { readRadio } from '../../aerobeat-bsgen-service/src/domain/radio-read.js';

const recover = { job: 'radio-only', mode: 'recover' };
const dry = { ...recover, mode: 'dry-measure' };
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
  const reads = [], writes = [], details = [];
  const input = {
    remaining: () => 900000, createRadioStorage,
    async readRadio(radio, at, id) {
      const response = await readRadio(radio, at, id);
      if (id) details.push([response.date, id]);
      return response;
    },
    blobs: {
      async absent(key) { return (await this.get(key)) === null; },
      async get(key) {
        reads.push(key);
        return targets.includes(key) ? null : Buffer.from('previous or package');
      },
      async put(key, bytes, opts) {
        assert.equal(details.length, 32);
        writes.push({ key, date: JSON.parse(bytes).date, opts });
      },
    },
    async runRadioNightly({ blobs, now, remaining }) {
      assert.deepEqual(reads, targets);
      assert.equal(now, start);
      assert.ok(remaining() > 0);
      for (const key of [...targets, today, ...packages]) await blobs.get(key);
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
  return { input, reads, writes, details };
}

for (const event of [dry, recover]) test(`${event.mode}: all three converted forms and both days through Radio list/detail`, async () => {
  const { input, reads, writes, details } = fixture();
  const result = await runRadioRecovery(event, input);
  assert.deepEqual(reads, [...targets, ...targets, today, ...packages]);
  assert.deepEqual(details, dates.flatMap(date => ids.map(id => [date, id])));
  assert.deepEqual(writes, event === dry ? [] : targets.map((key, i) => ({ key, date: dates[i], opts: options })));
  assert.deepEqual(result, { mode: event.mode, writes: writes.length, families: 3, playable: 2,
    days: dates.map(date => ({ date, stations: 16, slots: 32 })), elapsedMs: 0, remainingMs: 900000 });
});

test('only exact direct events before cutoff with Lambda headroom may read', async t => {
  const { input, reads } = fixture();
  for (const event of [null, {}, { job: 'radio-only' }, { ...recover, job: 'nightly' }, { ...recover, mode: 'dry' },
    { ...recover, date: dates[0] }, { ...dry, requestContext: {} }, { ...recover, httpMethod: 'POST' }]) {
    await assert.rejects(runRadioRecovery(event, input), /event/);
  }
  for (const remaining of [undefined, () => 14999, () => NaN, () => Infinity]) {
    await assert.rejects(runRadioRecovery(recover, { ...input, remaining }), /budget/);
  }
  for (const now of [start - 1, cutoff, cutoff + 1]) {
    t.mock.timers.setTime(now);
    await assert.rejects(runRadioRecovery(recover, input), /window/);
  }
  assert.deepEqual(reads, []);
});

test('either existing day or failed absence check prevents the build', async () => {
  for (const target of targets) {
    const { input, writes } = fixture();
    input.runRadioNightly = () => assert.fail('unexpected build');
    input.blobs.get = key => key === target ? Buffer.alloc(0) : null;
    await assert.rejects(runRadioRecovery(recover, input), /not absent/);
    input.blobs.get = () => { throw new Error('denied'); };
    await assert.rejects(runRadioRecovery(dry, input), /denied/);
    assert.deepEqual(writes, []);
  }
});

test('disallowed reads and staging never reach storage; rejection logs are bounded JSON', async t => {
  const log = t.mock.method(console, 'error', () => {});
  const invalid = ['stations/2026-12-23.json', 'stations/2026-12-27.json', `${base}.x.json.gz`,
    `${base}/${digest}/extra.json.gz`, `${base}.json.gz\n${'x'.repeat(240)}`, 'recs/snapshot.json.gz'];
  for (const key of invalid) {
    const { input, reads } = fixture();
    input.runRadioNightly = ({ blobs }) => blobs.get(key);
    await assert.rejects(runRadioRecovery(dry, input), /key/);
    assert.deepEqual(reads, targets);
    assert.equal(JSON.parse(log.mock.calls.at(-1).arguments[0]).key, key.slice(0, 180));
  }
  for (const [key, opts] of [[today, options], [targets[0], {}], [targets[1], { ...options, contentType: 'text/plain' }]]) {
    const { input, writes } = fixture();
    input.runRadioNightly = ({ blobs }) => blobs.put(key, Buffer.alloc(0), opts);
    await assert.rejects(runRadioRecovery(recover, input), /key|Unsafe/);
    assert.deepEqual(writes, []);
  }
});

test('invalid second day or mismatched reader prevents even the first write', async () => {
  for (const change of [slots => slots.splice(0), (_, stations) => delete stations[ids[0]],
    slots => slots[1].i++, slots => slots[1].startSec++, slots => slots[0].endSec = 0,
    slots => slots[1].endSec = 86391, slots => slots[1].endSec = null]) {
    const { input, writes } = fixture(change);
    await assert.rejects(runRadioRecovery(recover, input), /Invalid Radio/);
    assert.deepEqual(writes, []);
  }
  const { input, writes } = fixture();
  input.readRadio = async (...args) => args[2] ? { slots: [] } : readRadio(...args);
  await assert.rejects(runRadioRecovery(recover, input), /detail mismatch/);
  assert.deepEqual(writes, []);
});

test('stop without retry on a write conflict or expired budget between puts', async t => {
  for (const conflict of [true, false]) {
    const { input, writes } = fixture();
    input.blobs.put = async key => {
      writes.push(key);
      if (conflict) throw new Error('412');
      t.mock.timers.setTime(cutoff);
    };
    await assert.rejects(runRadioRecovery(recover, input), conflict ? /412/ : /window/);
    assert.deepEqual(writes, [targets[0]]);
  }
});
