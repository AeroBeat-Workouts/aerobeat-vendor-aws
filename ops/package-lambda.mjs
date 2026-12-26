// Offline only. Run from the vendor root with the approved local Radio year data.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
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

const codecs = process.env.LAMBDA_CODEC_DIR;
if (!codecs) throw new Error('LAMBDA_CODEC_DIR must point to the approved codec directory');
const pins = {
  'bin/ffmpeg': '6bb182d0d75d23028db82e9e4f723ca69b853d055698486e6984ddb2c06fb8ce',
  'bin/ffprobe': '55938c3fda83c6d0958fd8b59f9f3af75a81fb31fa3679d0fa3286ad8e4ab20d',
  'licenses/audio-codecs.txt': '311c2d75b35cdbdca7d8e070113a839b701d16e00b84a928660f27b6a37e19db',
  'licenses/GPL-3.0.txt': '3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986',
};
const output = resolve(process.argv[2] ?? 'dist/lambda.zip');
await mkdir(dirname(output), { recursive: true });
const dir = await mkdtemp(join(dirname(output), 'lambda-'));
try {
  for (const [name, digest] of Object.entries(pins)) {
    const data = await readFile(join(codecs, name));
    if (createHash('sha256').update(data).digest('hex') !== digest) throw new Error(`Unexpected SHA-256: ${name}`);
    const path = join(dir, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data);
    await chmod(path, name.startsWith('bin/') ? 0o755 : 0o644);
  }
  await build({ entryPoints: ['src/lambda.js'], bundle: true, platform: 'node', target: 'node22', format: 'esm',
    outfile: join(dir, 'index.mjs'), logLevel: 'warning',
    banner: { js: "import{createRequire as __cr}from'module';const require=__cr(import.meta.url);\nprocess.env.PATH=import.meta.dirname+'/bin:'+process.env.PATH;" } });
  await writeFile(join(dir, 'radio-years.json'), bytes);
  execFileSync('zip', ['-qX', 'lambda.zip', 'index.mjs', 'radio-years.json', ...Object.keys(pins)], { cwd: dir });
  await rename(join(dir, 'lambda.zip'), output);
} finally {
  await rm(dir, { recursive: true, force: true });
}
