// Source-only packaging tests. Fixture modules are never called worker/model proof.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { stageContext } from './build.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const modelPath = process.env.AEROBEAT_RECORDING_MODEL_PATH ?? resolve(here, '../../../.form-recording-host/dist-integration/assets/mediapipe/pose_landmarker_lite.task');
const directory = await mkdtemp(join(tmpdir(), 'aerobeat-image-staging-test-'));
const serviceDir = join(directory, 'service');
const vendorDir = join(directory, 'vendor');
const put = async (path, text) => { await mkdir(dirname(path), { recursive: true }); await writeFile(path, text); };
try {
  await put(join(serviceDir, 'scripts/workout-video-analysis-requirements.txt'), '# staging fixture only\n');
  for (const script of ['analyze-workout-video.py', 'workout_pose_metrics.py']) await put(join(serviceDir, 'scripts', script), '# staging fixture only\n');
  await put(join(serviceDir, 'src/domain/workout-video-analysis.js'), 'export const fixtureOnly = true;\n');
  await put(join(serviceDir, 'src/domain/workout-recording-processor.js'), "import './errors.js';\n");
  await put(join(serviceDir, 'src/domain/errors.js'), 'export class FixtureError extends Error {}\n');
  await put(join(vendorDir, 'src/recording-worker.js'), "import '../../aerobeat-bsgen-service/src/domain/workout-recording-processor.js';\n");
  for (const path of ['.env', '.git/config', '.venv/private.py', 'customer.mp4', 'src/unrelated.js']) await put(join(vendorDir, path), 'MUST_NOT_STAGE');
  const context = join(directory, 'context');
  const manifest = await stageContext({ serviceDir, vendorDir, modelPath, context });
  assert.equal(manifest.applicationSourcesPresent, true);
  assert.equal(await readFile(join(context, 'source/aerobeat-bsgen-service/src/domain/errors.js'), 'utf8'), 'export class FixtureError extends Error {}\n');
  const files = await readdir(context, { recursive: true });
  assert.ok(!files.some(path => /(?:\.env|\.git|\.venv|customer|unrelated)/.test(path)));
  assert.deepEqual(JSON.parse(await readFile(join(context, 'source/aerobeat-bsgen-service/package.json'), 'utf8')), { private: true, type: 'module' });
  await rm(join(vendorDir, 'src/recording-worker.js'));
  const partial = await stageContext({ serviceDir, vendorDir, modelPath, context: join(directory, 'partial') });
  assert.equal(partial.applicationSourcesPresent, false);
  await put(join(vendorDir, 'src/recording-worker.js'), "import '../.env';\n");
  await assert.rejects(stageContext({ serviceDir, vendorDir, modelPath, context: join(directory, 'invalid') }), /outside the two explicit JS source roots/);
  console.log('3 source-only staging cases pass: literal import closure, honest missing entrypoint, no private/non-source import');
} finally {
  await rm(directory, { recursive: true, force: true });
}
