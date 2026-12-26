import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('offline Lambda ZIP includes year data beside scheduler and survives invalid inputs', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'lambda-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const zip = join(dir, 'lambda.zip');
  const input = join(dir, 'years.json');
  const run = file => execFileSync(process.execPath, ['ops/package-lambda.mjs', zip], {
    env: { ...process.env, RADIO_YEARS_FILE: file }, stdio: 'pipe',
  });
  const data = '[{"artist":"Example","title":"Test","year":1990}]\n';
  await writeFile(input, data);
  run(input);
  const archive = await readFile(zip);
  const unzip = (...args) => execFileSync('unzip', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  assert.deepEqual(unzip('-Z1', zip).trim().split('\n'), ['index.mjs', 'radio-years.json']);
  assert.equal(unzip('-p', zip, 'radio-years.json'), data);
  assert.match(unzip('-p', zip, 'index.mjs'), /new URL\("\.\/radio-years\.json", import\.meta\.url\)/);
  assert.throws(() => run(''), /RADIO_YEARS_FILE/);
  assert.throws(() => run(join(dir, 'missing')), /ENOENT/);
  for (const bad of ['{', '[]', '[{"artist":" ","title":"Test","year":1990}]', data.replace('1990', '0')]) {
    await writeFile(input, bad);
    assert.throws(() => run(input), /SyntaxError|Invalid radio-years/);
  }
  assert.deepEqual(await readFile(zip), archive);
});
