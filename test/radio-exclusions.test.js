import test from 'node:test';
import assert from 'node:assert/strict';
import { classify } from '../scripts/radio-exclusions.js';

function bundle(...lengths) {
  return { audioManifest: { sourceDurationSeconds: 120, edits: { leadSeconds: 0 } },
    packages: lengths.map(durationSec => ({ package: { song: { durationSec }, charts: [{ beats: [{ start: 230 }] }] } })) };
}
test('different last events with valid audio are distinct from real overruns', () => {
  const b = bundle(118, 119);
  assert.deepEqual(classify(b), { errors: ['unequalCharts'], sanity: 'pass' });
  b.packages[0].package.charts[0].beats[0].start = 244;
  assert.equal(classify(b).sanity, 'late');
  b.packages[1].package.charts = [];
  assert.equal(classify(b).sanity, 'both');
});
test('missing or invalid audio never counts as disagreement alone', () => {
  const b = bundle(118, 119);
  delete b.audioManifest;
  assert.deepEqual(classify(b), { errors: ['unequalCharts', 'missingSource', 'missingLead'] });
  b.audioManifest = { sourceDurationSeconds: 0, edits: { leadSeconds: -1 } };
  assert.deepEqual(classify(b).errors, ['unequalCharts', 'invalidSource', 'invalidLead']);
});
test('invalid charts separated from disagreement and valid timelines stop the run', () => {
  assert.deepEqual(classify(bundle()).errors, ['emptyCharts']);
  assert.deepEqual(classify(bundle(0, 120)).errors, ['invalidChartLength']);
  assert.throws(() => classify(bundle(120, 120)), /drift/);
});
