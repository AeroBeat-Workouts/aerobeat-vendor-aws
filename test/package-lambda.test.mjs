import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

const files = ['bin/ffmpeg', 'bin/ffprobe', 'licenses/audio-codecs.txt', 'licenses/GPL-3.0.txt'];
const data = '[{"artist":"Example","title":"Test","year":1990}]\n';
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'lambda-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const zip = join(dir, 'lambda.zip');
  const input = join(dir, 'years.json');
  await writeFile(input, data);
  const run = (file, codecs) => execFileSync(process.execPath, ['ops/package-lambda.mjs', zip], {
    env: { ...process.env, RADIO_YEARS_FILE: file, LAMBDA_CODEC_DIR: codecs }, stdio: 'pipe',
  });
  return { dir, zip, input, run };
}

test('offline packaging rejects missing or invalid year and codec inputs', async t => {
  const { dir, input, run } = await fixture(t);
  assert.throws(() => run(input, ''), /LAMBDA_CODEC_DIR/);
  assert.throws(() => run(input, dir), /ENOENT.*ffmpeg/);
  assert.throws(() => run(''), /RADIO_YEARS_FILE/);
  assert.throws(() => run(join(dir, 'missing')), /ENOENT/);
  for (const bad of ['{', '[]', '[{"artist":" ","title":"Test","year":1990}]', data.replace('1990', '0')]) {
    await writeFile(input, bad);
    assert.throws(() => run(input), /SyntaxError|Invalid radio-years/);
  }
});

test('Lambda ZIP preserves year data and resolves both pinned tools after import', async t => {
  const { dir, zip, input, run } = await fixture(t);
  const source = process.env.LAMBDA_CODEC_DIR;
  assert.ok(source, 'Set LAMBDA_CODEC_DIR to the approved external input');
  run(input, source);
  const archive = await stat(zip);
  const unzip = (...args) => execFileSync('unzip', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  assert.deepEqual(unzip('-Z1', zip).trim().split('\n'), ['index.mjs', 'radio-years.json', ...files]);
  assert.equal(unzip('-p', zip, 'radio-years.json'), data);
  assert.match(unzip('-p', zip, 'index.mjs'), /new URL\("\.\/radio-years\.json", import\.meta\.url\)/);
  const root = join(dir, 'task');
  unzip('-q', zip, '-d', root);
  for (const name of files) execFileSync('cmp', [join(root, name), join(source, name)]);
  const lookup = `import {execFileSync} from 'node:child_process';
    await import('./index.mjs');
    process.stdout.write(execFileSync('/bin/sh', ['-c', 'command -v ffmpeg && command -v ffprobe']));`;
  const found = execFileSync(process.execPath, ['--input-type=module', '-e', lookup], {
    cwd: root, env: { PATH: '/usr/bin:/bin', AWS_EC2_METADATA_DISABLED: 'true' }, encoding: 'utf8',
  });
  assert.deepEqual(found.trim().split('\n'), [join(root, 'bin/ffmpeg'), join(root, 'bin/ffprobe')]);
  for (const name of files) {
    const target = join(dir, name);
    await mkdir(dirname(target), { recursive: true });
    assert.throws(() => run(input, dir), err => err.message.includes('ENOENT') && err.message.includes(name));
    await writeFile(target, 'changed');
    assert.throws(() => run(input, dir), err => err.message.includes(`Unexpected SHA-256: ${name}`));
    await rm(target);
    await symlink(resolve(source, name), target);
  }
  await writeFile(input, '[]');
  assert.throws(() => run(input, source), /Invalid radio-years/);
  assert.equal((await stat(zip)).ino, archive.ino);
  assert.equal((await stat(zip)).mtimeMs, archive.mtimeMs);
});
