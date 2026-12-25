import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { migrate } from '../scripts/radio-duration-migrate.js';

const env = { TABLE_PREFIX: 'aerobeat-', BUCKET: 'fixture', STABLE_VERSION: '1', STABLE_WEIGHTS: 'abc', CONVERTER_VERSION: '1' };
const noon = Date.parse('2026-12-25T12:00:00-05:00');

test('no default execution, no extra CLI options, no nightly overlap', async () => {
  const script = fileURLToPath(new URL('../scripts/radio-duration-migrate.js', import.meta.url));
  for (const args of [[], ['--apply-radio-duration', 'extra'], ['--scan-radio-duration', '--apply-radio-duration']]) {
    const result = spawnSync(process.execPath, [script, ...args], { env: {}, encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /approval required/);
  }
  await assert.rejects(migrate({ env }), /approval required/);
  await assert.rejects(migrate({ apply: true, env, now: () => noon - 7 * 3600000 }), /Nightly/);
  await assert.rejects(migrate({ apply: true, env: { ...env, TABLE_PREFIX: 'other-' } }), /configuration/);
});

test('time and scan budgets stop before another page, even for empty results', async () => {
  for (const [start, elapsed, units, bytes, expected, reason] of [
    [noon, 5 * 3600000 - 180000, 1, 500, 1, /Time budget/],
    [noon + 11 * 3600000, 3600000, 1, 500, 1, /Time budget/],
    [noon, 0, 512, 500, Math.floor(86734.5 / 512), /budget exhausted/],
    [noon, 0, 1, 32 * 1024 ** 2, Math.floor(11594827947 / (32 * 1024 ** 2 + 16384)), /budget exhausted/],
    [noon, 0, 1, undefined, 1, /response size/],
  ]) {
    let calls = 0, stopped;
    const doc = { async send({ input }, { abortSignal }) {
      assert.equal(abortSignal.aborted, false);
      assert.equal(input.ReturnConsumedCapacity, 'TOTAL');
      assert.match(input.ProjectionExpression, /packageSha256/);
      assert.ok(++calls <= expected);
      return { Items: [], LastEvaluatedKey: { chartKey: String(calls) },
        ConsumedCapacity: { CapacityUnits: units }, responseBytes: bytes };
    } };
    await assert.rejects(migrate({ apply: true, env, doc, now: () => start + calls * elapsed,
      report: result => { stopped = result; } }), reason);
    assert.equal(calls, expected);
    assert.equal(stopped.stopped, true);
    assert.equal(stopped.reads, units * expected);
    assert.equal(stopped.updated, 0);
  }
});
