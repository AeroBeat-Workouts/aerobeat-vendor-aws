import test from 'node:test';
import assert from 'node:assert/strict';
import { selectPins, sampleCoverage } from '../scripts/recs-sample.js';

const pin = { sourceVersionHash: 'b'.repeat(40) };
const rows = Array.from({ length: 500 }, (_, i) => ({ mapId: i.toString(16), pin }));
const table = 'aerobeat-meta';
const full = { ConsumedCapacity: [{ CapacityUnits: 10 }] };

test('select exactly 400 stable distinct pins; no request for ambiguous inputs', async () => {
  assert.deepEqual(selectPins(rows), selectPins([...rows, rows[0], { mapId: 'abc', pin: null }].reverse()));
  assert.equal(selectPins(rows).size, 400);
  assert.throws(() => selectPins(rows.slice(0, 399)), /Insufficient/);
  assert.throws(() => selectPins([...rows, { mapId: '0', pin: { sourceVersionHash: 'c'.repeat(40) } }]), /Conflicting/);
});

test('only songinfo keys, twenty eventually consistent batches, aggregate results only', async () => {
  const keys = new Set(), waits = [];
  const result = await sampleCoverage(rows, { async send({ input }) {
    assert.equal(input.ReturnConsumedCapacity, 'TOTAL');
    assert.deepEqual(Object.keys(input.RequestItems), [table]);
    const batch = input.RequestItems[table];
    assert.equal(batch.ConsistentRead, false);
    assert.equal(batch.Keys.length, 20);
    for (const { pk } of batch.Keys) { assert.match(pk, /^songinfo#beatsaver:[0-9a-f]+$/); keys.add(pk); }
    return { ...full, Responses: { [table]: [{ ...batch.Keys[0], info: { ...pin, title: 'private-value', artist: 'Example',
      tags: [], seconds: 220, nps: 3, npsDifficulty: 'Hard', explicit: false, nsfw: false, available: true } }] } };
  } }, ms => waits.push(ms));
  assert.equal(keys.size, 400);
  assert.deepEqual(waits, Array(19).fill(2000));
  assert.equal(result.units, 200);
  assert.equal(result.coverage.matched, 20);
  assert.equal(result.coverage.absent, 380);
  assert.doesNotMatch(JSON.stringify(result), /private-value|beatsaver:/);
});

for (const [reason, response] of Object.entries({
  capacity: { ConsumedCapacity: [{ CapacityUnits: 10.5 }] },
  missing: {}, partial: { ...full, UnprocessedKeys: { [table]: { Keys: [{ pk: 'unread' }] } } },
  throttle: new Error('ThrottlingException'),
})) test(`stop immediately without retry: ${reason}`, async () => {
  let requests = 0;
  await assert.rejects(sampleCoverage(rows, { async send() {
    requests++;
    if (response instanceof Error) throw response;
    return response;
  } }, () => {}));
  assert.equal(requests, 1);
});
