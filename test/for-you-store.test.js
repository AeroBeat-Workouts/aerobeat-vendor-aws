import assert from 'node:assert/strict';
import { suite, test } from '../scripts/run-tests.js';
import { createDynamoActivityStore } from '../src/index.js';

suite('Private daily For You storage');
test('first open and day rollover are conditional for each athlete', async () => {
  const rows = new Map();
  const doc = { async send({ input: i }) {
    assert.equal(i.TableName, 'activity');
    if (i.KeyConditionExpression) {
      assert.equal(i.ConsistentRead, true);
      assert.equal(i.KeyConditionExpression, 'athleteId = :a AND sk = :mix');
      assert.equal(i.ExpressionAttributeValues[':mix'], '!for-you');
      return { Items: [rows.get(i.ExpressionAttributeValues[':a'])].filter(Boolean) };
    }
    assert.equal(i.Item.sk, '!for-you');
    const prior = rows.get(i.Item.athleteId);
    assert.equal(i.Item.latestDay, i.Item.mixes[0].date);
    assert.ok(['attribute_not_exists(sk)', 'latestDay = :previous'].includes(i.ConditionExpression));
    if (i.ConditionExpression === 'attribute_not_exists(sk)' ? prior : prior?.latestDay !== i.ExpressionAttributeValues[':previous']) {
      throw Object.assign(new Error('race'), { name: 'ConditionalCheckFailedException' });
    }
    rows.set(i.Item.athleteId, i.Item);
    return {};
  } };
  const store = createDynamoActivityStore({ table: 'activity', meta: 'meta', doc });
  const first = { date: '2026-12-20', id: 'first' };
  const next = { date: '2026-12-21', id: 'next' };
  assert.deepEqual(await store.getMixes('a'), []);
  assert.equal(await store.saveMixes('a', [first]), true);
  assert.equal(await store.saveMixes('a', [{ ...first, id: 'loser' }]), false);
  assert.deepEqual(await store.getMixes('a'), [first]);
  assert.equal(await store.saveMixes('a', [next, first], first.date), true);
  assert.equal(await store.saveMixes('a', [next], first.date), false);
  assert.deepEqual(await store.getMixes('a'), [next, first]);
  assert.deepEqual(await store.getMixes('b'), []);
  assert.deepEqual([...rows.keys()], ['a']);
});
test('storage errors are not treated as concurrent opens', async () => {
  const doc = { async send() { throw new Error('offline'); } };
  const store = createDynamoActivityStore({ table: 'activity', meta: 'meta', doc });
  await assert.rejects(store.saveMixes('a', [{ date: '2026-12-20' }]), /offline/);
});
