import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { backfillRadioDurations } from '../src/radio-duration-backfill.js';

test('legacy migration checks package identity, never overwrites and can resume', async () => {
  const data = new Map(), families = new Map();
  for (const id of ['base', 'invalid', 'changed', 'indexed', 'missing']) {
    const bytes = gzipSync(JSON.stringify({ packages: [{ package: { song: { durationSec: 170 }, charts: [{ beats: [{ start: 340 }] }] } }],
      audioManifest: { sourceDurationSeconds: id === 'invalid' ? null : 180, edits: { leadSeconds: 1.25 } } }));
    data.set(id, bytes);
    families.set(id, { provider: 'beatsaver', sourceVersionHash: 'current', chartKey: id, packageBlobKey: id,
      packageSha256: createHash('sha256').update(bytes).digest('hex') });
  }
  data.delete('missing');
  data.set('changed', Buffer.from('replacement'));
  families.get('indexed').radioDurationSeconds = null;
  const input = { families, table: 'qa-catalog', blobs: { get: key => data.get(key) } };
  assert.deepEqual(await backfillRadioDurations(input), { measured: 1, unusable: 1, skipped: 3, updated: 0 });
  input.writer = { send({ input: command }) {
    const id = command.Key.chartKey, row = families.get(id);
    assert.equal(command.TableName, 'qa-catalog');
    assert.equal(command.UpdateExpression, 'SET radioDurationSeconds = :seconds');
    assert.equal(command.ConditionExpression, 'attribute_not_exists(radioDurationSeconds) AND packageBlobKey = :blob AND packageSha256 = :sha AND sourceVersionHash = :version');
    assert.deepEqual(command.ExpressionAttributeValues, { ':blob': id, ':sha': row.packageSha256, ':version': 'current', ':seconds': id === 'base' ? 181.25 : null });
    row.radioDurationSeconds = command.ExpressionAttributeValues[':seconds'];
  } };
  assert.deepEqual(await backfillRadioDurations(input), { measured: 1, unusable: 1, skipped: 3, updated: 2 });
  assert.deepEqual(await backfillRadioDurations(input), { measured: 0, unusable: 0, skipped: 5, updated: 0 });
});
