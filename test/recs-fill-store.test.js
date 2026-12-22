import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openInventory, undoCommand } from '../scripts/recs-fill-store.js';

const song = 'beatsaver:123';
const load = async () => ({ info: { artist: 'Test', bpm: undefined } });
const conflict = () => { throw Object.assign(new Error(), { name: 'ConditionalCheckFailedException' }); };

test('leave incomplete cache rows, oversized details and concurrent inserts alone', async t => {
  const db = openInventory(':memory:', 'run');
  t.after(() => db.close());
  assert.equal(await db.fill(song, assert.fail, async () => ({ Item: { pk: 'present' } })), 'existing');
  assert.equal(await db.fill(song+'a', () => ({ info: { title: 'x'.repeat(2048) } }), async () => ({})), 'oversize');
  assert.equal(await db.fill(song+'b', load, async ({ input }) => {
    if (input.Item) conflict();
    return input.ConsistentRead ? { Item: { info: {} } } : {};
  }), 'conflict');
  assert.deepEqual(db.undoItems(), []);
});

test('ambiguous Put survives restart with exact undo payload and no duplicate provider work', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'fill-'));
  const path = join(dir, 'inventory');
  let db = openInventory(path, 'run');
  t.after(() => { db.close(); rmSync(dir, { recursive: true }); });
  assert.throws(() => openInventory(path, 'run'), /locked/);
  for (const skip of ['excluded', 'missingSafety', 'explicit', 'existing']) {
    await db.fill(song + skip, () => ({ skip }), async () => ({}));
  }
  let saved;
  await assert.rejects(db.fill(song, load, async ({ input }) => {
    if (!input.Item) return {};
    assert.equal(input.ConditionExpression, 'attribute_not_exists(pk)');
    saved = input.Item;
    throw new Error('lost response');
  }), /lost response/);
  db.close();
  assert.throws(() => openInventory(path, 'different'), /mismatch/);
  db = openInventory(path, 'run');
  assert.deepEqual(db.undoItems(), [saved]);
  assert.equal(await db.fill(song + 'existing', assert.fail, assert.fail), 'existing');
  for (const skip of ['excluded', 'missingSafety', 'explicit']) {
    assert.equal(await db.fill(song + skip, load, async () => ({})), 'inserted');
  }
  assert.equal(await db.fill(song, assert.fail, async ({ input }) => {
    if (input.Item) conflict();
    assert.equal(input.ConsistentRead, true);
    return { Item: saved };
  }), 'inserted');
  assert.equal(await db.fill(song, assert.fail, assert.fail), 'inserted');
  const undo = undoCommand(db.undoItems().find(item => item.pk === saved.pk)).input;
  assert.equal(undo.ConditionExpression, 'fillRun = :run AND #info = :payload');
  assert.deepEqual(undo.ExpressionAttributeValues, { ':run': 'run', ':payload': { artist: 'Test' } });
  assert.equal(undo.Key.pk, `songinfo#${song}`);
});
