#!/usr/bin/env node
// Stage only worker code/imports and explicit runtime assets, never whole repositories.
import { readFile, writeFile, mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve, posix } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const MODEL_SHA = '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a';
const exists = async path => stat(path).then(s => s.isFile()).catch(() => false);
async function put(path, data) { await mkdir(dirname(path), { recursive: true }); await writeFile(path, data); }

export async function stageContext({ serviceDir, vendorDir, modelPath, context }) {
  const roots = { 'aerobeat-bsgen-service': resolve(serviceDir), 'aerobeat-vendor-aws': resolve(vendorDir) };
  const model = await readFile(modelPath);
  if (createHash('sha256').update(model).digest('hex') !== MODEL_SHA) throw new Error('Expected official lite float16/1 model SHA-256');
  for (const file of ['Dockerfile', 'package.json', 'package-lock.json', 'smoke.py']) {
    await put(join(context, file), await readFile(join(HERE, file)));
  }
  await put(join(context, 'model/pose_landmarker_lite.task'), model);
  await put(join(context, 'requirements.txt'), await readFile(join(roots['aerobeat-bsgen-service'], 'scripts/workout-video-analysis-requirements.txt')));
  const staged = new Set();
  async function copyCode(logical) {
    if (staged.has(logical)) return;
    const [repo, ...segments] = logical.split('/');
    const relative = segments.join('/');
    if (!roots[repo] || !relative.startsWith('src/') || !/\.(?:js|mjs)$/.test(relative)) {
      throw new Error(`Worker import is outside the two explicit JS source roots: ${logical}`);
    }
    const source = await readFile(join(roots[repo], relative), 'utf8');
    staged.add(logical);
    await put(join(context, 'source', logical), source);
    // Static/from, side-effect, and literal dynamic imports; no guessed/computed imports.
    const imports = /\bfrom\s*["']([^"']+)["']|\bimport\s*(?:\(\s*)?["']([^"']+)["']/g;
    for (const match of source.matchAll(imports)) {
      const specifier = match[1] ?? match[2];
      if (specifier.startsWith('.')) await copyCode(posix.normalize(posix.join(posix.dirname(logical), specifier)));
    }
  }
  await copyCode('aerobeat-bsgen-service/src/domain/workout-video-analysis.js');
  const entry = 'aerobeat-vendor-aws/src/recording-worker.js';
  const processor = 'aerobeat-bsgen-service/src/domain/workout-recording-processor.js';
  for (const logical of [entry, processor]) {
    const [repo, ...parts] = logical.split('/');
    if (await exists(join(roots[repo], ...parts))) await copyCode(logical);
  }
  for (const file of ['analyze-workout-video.py', 'workout_pose_metrics.py']) {
    const logical = `aerobeat-bsgen-service/scripts/${file}`;
    await put(join(context, 'source', logical), await readFile(join(roots['aerobeat-bsgen-service'], 'scripts', file)));
    staged.add(logical);
  }
  for (const [repo, root] of Object.entries(roots)) {
    await put(join(context, 'source', repo, 'package.json'), JSON.stringify({ private: true, type: 'module' }) + '\n');
    for (const license of ['LICENSE', 'LICENSE.md']) {
      if (await exists(join(root, license))) await put(join(context, 'source', repo, license), await readFile(join(root, license)));
    }
  }
  return { applicationSourcesPresent: staged.has(entry) && staged.has(processor), files: [...staged].sort(), modelSha256: MODEL_SHA };
}

function run(command, args) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code, signal) => code === 0 ? resolveRun() : reject(new Error(`${command} failed (${code ?? signal})`)));
  });
}

async function main() {
  const options = {};
  const allowed = new Set(['--service-dir', '--vendor-dir', '--model-path', '--tag']);
  for (let i = 2; i < process.argv.length; i += 2) {
    const key = process.argv[i];
    if (!allowed.has(key) || !process.argv[i + 1] || process.argv[i + 1].startsWith('--')) throw new Error('Usage: node build.mjs --service-dir DIR --vendor-dir DIR [--model-path FILE] [--tag TAG]');
    options[key] = process.argv[i + 1];
  }
  if (!options['--service-dir'] || !options['--vendor-dir']) throw new Error('--service-dir and --vendor-dir are required');
  const tag = options['--tag'] ?? 'aerobeat-recording-worker:review';
  const context = await mkdtemp(join(tmpdir(), 'aerobeat-recording-image-'));
  try {
    const manifest = await stageContext({ serviceDir: options['--service-dir'], vendorDir: options['--vendor-dir'],
      modelPath: options['--model-path'] ?? resolve(HERE, '../../../.form-recording-host/dist-integration/assets/mediapipe/pose_landmarker_lite.task'), context });
    console.log(JSON.stringify({ tag, ...manifest }));
    if (!manifest.applicationSourcesPresent) console.warn('Application entrypoint/processor not both present: build supports CPU smoke ONLY, not a runnable recording job.');
    await run('docker', ['build', '--tag', tag, context]);
    // This script builds only; no push, container execution, AWS, service or deployment.
  } finally {
    await rm(context, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
