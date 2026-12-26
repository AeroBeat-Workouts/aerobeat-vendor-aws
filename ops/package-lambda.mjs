// Offline only. Run from the vendor root with the approved local Radio year data.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { build } from 'esbuild';

const input = process.env.RADIO_YEARS_FILE;
if (!input) throw new Error('RADIO_YEARS_FILE must point to the approved radio-years.json');
const bytes = await readFile(input);
const rows = JSON.parse(bytes.toString('utf8'));
if (!Array.isArray(rows) || !rows.length || !rows.every(row =>
  typeof row?.artist === 'string' && row.artist.trim() && typeof row.title === 'string' && row.title.trim() &&
  Number.isInteger(row.year) && row.year >= 1000 && row.year <= 9999)) {
  throw new Error('Invalid radio-years.json: expected artist, title and four-digit year');
}

const output = resolve(process.argv[2] ?? 'dist/lambda.zip');
await mkdir(dirname(output), { recursive: true });
const dir = await mkdtemp(join(dirname(output), 'lambda-'));
try {
  await build({ entryPoints: ['src/lambda.js'], bundle: true, platform: 'node', target: 'node22', format: 'esm',
    outfile: join(dir, 'index.mjs'), logLevel: 'warning',
    banner: { js: "import{createRequire as __cr}from'module';const require=__cr(import.meta.url);" } });
  await writeFile(join(dir, 'radio-years.json'), bytes);
  execFileSync('zip', ['-qX', 'lambda.zip', 'index.mjs', 'radio-years.json'], { cwd: dir });
  await rename(join(dir, 'lambda.zip'), output);
} finally {
  await rm(dir, { recursive: true, force: true });
}
