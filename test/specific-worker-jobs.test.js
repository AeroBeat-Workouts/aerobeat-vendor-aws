import assert from 'node:assert/strict';
import { suite, test } from '../scripts/run-tests.js';
import { createDynamoQueueStore } from '../src/index.js';

function harness({ loseFirst = false } = {}) {
  const updates = [], scans = [];
  const items = [
    { id: 'public', priority: 10, enqueuedAt: '2026-01-01' },
    { id: 'approved-new', priority: 0, enqueuedAt: '2026-01-03' },
    { id: 'approved-old', priority: 0, enqueuedAt: '2026-01-02' },
  ];
  const doc = { async send(command) {
    if (command.constructor.name === 'ScanCommand') {
      scans.push(command.input);
      return command.input.ExclusiveStartKey ? { Items: items.slice(1) } : { Items: items.slice(0, 1), LastEvaluatedKey: { id: 'page' } };
    }
    assert.equal(command.constructor.name, 'UpdateCommand');
    updates.push(command.input);
    if (loseFirst && updates.length === 1) throw Object.assign(new Error('race'), { name: 'ConditionalCheckFailedException' });
    return { Attributes: { id: command.input.Key.id, state: 'leased' } };
  } };
  return { queue: createDynamoQueueStore({ table: 'synthetic', doc }), updates, scans };
}
suite('specific worker jobs pre-lease filter');
test('omitted allowlist preserves highest priority public work', async () => {
  const h = harness();
  assert.equal((await h.queue.claim()).id, 'public');
  assert.equal(h.scans.length, 2);
});
test('allowlist excludes unrelated work before any lease and preserves age order', async () => {
  const h = harness();
  assert.equal((await h.queue.claim({ jobIds: ['approved-new', 'approved-old'] })).id, 'approved-old');
  assert.deepEqual(h.updates.map(x => x.Key.id), ['approved-old']);
  assert.match(h.updates[0].ConditionExpression, /leaseExpiresAt <= :now/);
});
test('empty and unknown lists never lease unrelated jobs', async () => {
  for (const jobIds of [[], ['absent']]) {
    const h = harness();
    assert.equal(await h.queue.claim({ jobIds }), null);
    assert.equal(h.updates.length, 0);
  }
});
test('minPriority still restricts allowed candidates', async () => {
  const h = harness();
  assert.equal(await h.queue.claim({ jobIds: ['approved-old'], minPriority: 1 }), null);
  assert.equal(h.updates.length, 0);
});
test('conditional lease loss tries only remaining approved jobs', async () => {
  const h = harness({ loseFirst: true });
  assert.equal((await h.queue.claim({ jobIds: ['approved-new', 'approved-old'] })).id, 'approved-new');
  assert.deepEqual(h.updates.map(x => x.Key.id), ['approved-old', 'approved-new']);
});
