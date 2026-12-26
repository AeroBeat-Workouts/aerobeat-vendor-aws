import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import test from 'node:test';
import { GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { createDynamoSocialStore } from '../src/index.js';

const key = 'song#flow', at = n => new Date(n * 1000).toISOString();
const cancel = codes => Object.assign(new Error('cancelled'), {
  name: 'TransactionCanceledException', CancellationReasons: codes.map(Code => ({ Code })),
});

function fixture(errors = []) {
  const rows = new Map(), id = row => JSON.stringify([row.pk, row.sk]);
  const social = createDynamoSocialStore({ table: 'social', doc: { async send(cmd) {
    if (cmd instanceof GetCommand) {
      assert.equal(cmd.input.ConsistentRead, true);
      return { Item: rows.get(id(cmd.input.Key)) };
    }
    if (cmd instanceof QueryCommand) {
      const { ':p': pk, ':s': prefix } = cmd.input.ExpressionAttributeValues;
      return { Items: [...rows.values()].filter(i => i.pk === pk && i.sk.startsWith(prefix)) };
    }
    assert.ok(cmd instanceof TransactWriteCommand);
    if (errors.length) throw errors.shift();
    const puts = cmd.input.TransactItems.map(i => i.Put);
    const codes = puts.map(put => {
      assert.equal(put.TableName, 'social');
      const old = rows.get(id(put.Item));
      if (put.ConditionExpression === 'attribute_not_exists(pk)') return old ? 'ConditionalCheckFailed' : 'None';
      assert.equal(put.ConditionExpression, 'd = :prior');
      return isDeepStrictEqual(old?.d, put.ExpressionAttributeValues[':prior']) ? 'None' : 'ConditionalCheckFailed';
    });
    if (codes.includes('ConditionalCheckFailed')) throw cancel(codes);
    for (const put of puts) rows.set(id(put.Item), put.Item);
    return {};
  } } });
  return { social, record: (n, points, epoch = null) => social.recordSong(key, 'a', `run${n}`, points, at(n), epoch) };
}

test('private best survives opt-in, latest follows time and a new epoch resets global', async () => {
  const { social, record } = fixture();
  await record(1, 100);
  assert.deepEqual(await social.query(key, 'global#'), []);
  await record(2, 50, 'old');
  await record(5, 10, 'new');
  await record(7, 8, 'new');
  await record(6, 20, 'new');
  await record(4, 90, 'old');
  for (const [sk, points, n, epoch] of [['best#a', 100, 1, null], ['latest#a', 8, 7, 'new'], ['global#a', 20, 6, 'new']]) {
    const row = { sk, athleteId: 'a', points, achievedAt: at(n), epoch };
    assert.deepEqual(await social.get(key, sk), row);
    assert.deepEqual(await social.query(key, sk.split('#')[0] + '#'), [row]);
  }
  assert.equal(await record(4, 999, 'new'), false);
  assert.equal((await social.get(key, 'best#a')).points, 100);
});

test('concurrent scores reread after conflicts and duplicate completions only commit once', async () => {
  const { social, record } = fixture([cancel(['TransactionConflict'])]);
  const result = await Promise.all([record(3, 2, 'e'), record(2, 40, 'e'), record(2, 40, 'e')]);
  assert.equal(result.filter(Boolean).length, 2);
  assert.equal((await social.get(key, 'latest#a')).points, 2);
  assert.equal((await social.get(key, 'global#a')).points, 40);
  assert.equal((await social.get(key, 'best#a')).points, 40);
});

test('only the winning private song row carries finish details', async () => {
  const { social, record } = fixture();
  const details = { grade: 'E', accuracy: 0, feverKept: false };
  await social.recordSong(key, 'a', 'run1', 0, at(1), 'e', details);
  const row = { athleteId: 'a', points: 0, achievedAt: at(1), epoch: 'e' };
  for (const sk of ['latest#a', 'global#a']) {
    assert.deepEqual(await social.get(key, sk), { ...row, sk });
  }
  await record(2, 0, 'e');
  assert.equal(await record(1, 999, 'e'), false);
  assert.deepEqual(await social.get(key, 'best#a'), { ...row, sk: 'best#a', ...details });
  await record(3, 1, 'e');
  assert.deepEqual(await social.get(key, 'best#a'), { ...row, sk: 'best#a', points: 1, achievedAt: at(3) });
});

test('unknown failures propagate', async () => {
  for (const error of [new Error('offline'), cancel(['ValidationError'])]) {
    await assert.rejects(fixture([error]).record(1, 10), error);
  }
});
