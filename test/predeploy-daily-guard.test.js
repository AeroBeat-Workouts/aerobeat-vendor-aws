import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { suite, test } from '../scripts/run-tests.js';
import { checkCandidate, checkDailyPackages } from '../ops/guard-predeploy-daily.mjs';

const run = promisify(execFile);
const service = new URL('../../aerobeat-bsgen-service', import.meta.url).pathname;
const legacy = 'ae4c76432d1613a7e10a671be4e0b86adb64601d709f2530dc08e704cb732080';
const pkg = { schema: 'aerobeat/generated-converted-charts', version: 1, packages: [{ package: { schemaId: 'aerobeat.song-package.v6' } }] };
const hash = createHash('sha256').update(JSON.stringify(pkg)).digest('hex');
const meta = mapId => ({ cache: 'hit', provider: 'beatsaver', mapId, chartKey: 'a'.repeat(64), packageSha256: hash });
const pins = { DAILY_ID: 'daily-2026-12-07', NEXT_DAILY_ID: 'daily-2026-12-08' };
const daily = (date, mapId) => ({ id: `daily-${date}`, date, songs: [{ provider: 'beatsaver', mapId }] });

async function withApi(overrides, fn) {
  const routes = {
    '/v1/playlists/daily': daily('2026-12-07', 'today'),
    '/v1/playlists/daily-2026-12-08': { ...daily('2026-12-08', 'tomorrow'), status: 'scheduled' },
    '/v1/maps/beatsaver/today': meta('today'),
    '/v1/maps/beatsaver/tomorrow': meta('tomorrow'),
    '/v1/maps/beatsaver/today/package': pkg,
    '/v1/maps/beatsaver/tomorrow/package': pkg,
    ...overrides,
  };
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    assert.equal(req.headers.authorization, 'Bearer test-token');
    const route = routes[req.url.replace(/\?readOnly=1$/, '')];
    res.statusCode = route?.httpStatus ?? (route ? 200 : 404);
    res.setHeader('content-type', 'application/json');
    res.end(route?.raw ?? JSON.stringify(route));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try { await fn(`http://127.0.0.1:${server.address().port}`, requests); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

suite('predeploy default and daily guard');
test('owning December 1 fixture and real canonical default agree', async () => {
  const result = await checkCandidate(service, {});
  assert.equal(result.fingerprint, legacy);
  await assert.rejects(checkCandidate(service, { STABLE_VERSION: 'changed' }), /fingerprint mismatch/);
  await assert.rejects(checkCandidate(undefined), /service-source/);
});

test('explicit paired candidate is checked, not the correct canonical sibling', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'aerobeat-predeploy-'));
  try {
    await mkdir(join(dir, 'src/domain'), { recursive: true });
    // Use the owning identity functions, changing only the bad candidate default.
    await writeFile(join(dir, 'src/domain/identity.js'), `
      import { normalizeRecipe as normalize, generatorFingerprint } from ${JSON.stringify(new URL('../../aerobeat-bsgen-service/src/domain/identity.js', import.meta.url).href)};
      export { generatorFingerprint };
      export const normalizeRecipe = input => normalize({ musicalAnalysisVersion: '1.0.0', ...input });
    `);
    await writeFile(join(dir, 'package.json'), '{"type":"module"}');
    await assert.rejects(checkCandidate(dir, {}), /candidate default generator fingerprint mismatch/);
    // CLI must fail before HTTP or SecretsManager when the paired source is bad.
    await assert.rejects(run(process.execPath, ['ops/guard-predeploy-daily.mjs', '--service-source', dir], {
      env: { ...process.env, API: 'http://127.0.0.1:1', ADMIN_TOKEN: 'test-token' },
    }), error => error.code === 1 && /fingerprint mismatch/.test(error.stderr) && !/fetch failed/.test(error.stderr));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('real CLI GETs metadata and actual packages for both daily IDs', async () => {
  await withApi({}, async (base, requests) => {
    const { stdout } = await run(process.execPath, ['ops/guard-predeploy-daily.mjs', '--service-source', service], {
      env: { ...process.env, ...pins, API: base, ADMIN_TOKEN: 'test-token' },
    });
    assert.match(stdout, /PASS 2026-12-07, 2026-12-08; 2 distinct songs/);
    assert.deepEqual(requests, [
      'GET /v1/playlists/daily', 'GET /v1/playlists/daily-2026-12-08',
      'GET /v1/maps/beatsaver/today?readOnly=1', 'GET /v1/maps/beatsaver/today/package?readOnly=1',
      'GET /v1/maps/beatsaver/tomorrow?readOnly=1', 'GET /v1/maps/beatsaver/tomorrow/package?readOnly=1',
    ]);
  });
});

test('only the exact scheduled release IDs pass, not a bare date or alternate draft', async () => {
  const approved = { DAILY_ID: 'daily-2026-12-28-release', NEXT_DAILY_ID: 'daily-2026-12-29-release' };
  const today = { ...daily('2026-12-28', 'today'), id: approved.DAILY_ID };
  const next = { ...daily('2026-12-29', 'tomorrow'), id: approved.NEXT_DAILY_ID, status: 'scheduled' };
  for (const [a, b] of [[today, next], [{ ...today, id: 'daily-2026-12-28' }, next], [today, { ...next, id: 'daily-2026-12-29-celebration-revision' }]]) {
    await withApi({ '/v1/playlists/daily': a, [`/v1/playlists/${approved.NEXT_DAILY_ID}`]: b }, async base => {
      const result = checkDailyPackages(base, 'test-token', approved);
      if (a === today && b === next) assert.equal((await result).songs, 2);
      else await assert.rejects(result, /invalid scheduled daily/);
    });
  }
});

test('unsupported provider tomorrow stops before any map GET', async () => {
  const tomorrow = daily('2026-12-08', 'tomorrow');
  tomorrow.songs[0].provider = 'other';
  await withApi({ '/v1/playlists/daily-2026-12-08': tomorrow }, async (base, requests) => {
    await assert.rejects(checkDailyPackages(base, 'test-token', pins), /unsupported provider/);
    assert.deepEqual(requests, ['GET /v1/playlists/daily', 'GET /v1/playlists/daily-2026-12-08']);
  });
});

for (const [name, path, response, expected] of [
  ['fallback with correct ID', '/v1/playlists/daily', { ...daily('2026-12-07', 'today'), fallback: true }, /invalid scheduled daily/],
  ['removed with correct ID', '/v1/playlists/daily', { ...daily('2026-12-07', 'today'), removed: {} }, /invalid scheduled daily/],
  ['today missing', '/v1/playlists/daily', { httpStatus: 404 }, /HTTP 404/],
  ['tomorrow missing', '/v1/playlists/daily-2026-12-08', { httpStatus: 404 }, /HTTP 404/],
  ['daily fallback rejected', '/v1/playlists/daily', { ...daily('2026-12-07', 'today'), id: 'archive' }, /invalid scheduled daily/],
  ['daily malformed date', '/v1/playlists/daily', { date: '2026-02-30' }, /valid calendar date/],
  ['tomorrow empty', '/v1/playlists/daily-2026-12-08', { ...daily('2026-12-08', 'tomorrow'), songs: [] }, /invalid scheduled daily/],
  ['metadata 404', '/v1/maps/beatsaver/today', { httpStatus: 404 }, /HTTP 404/],
  ['tomorrow metadata non-2xx', '/v1/maps/beatsaver/tomorrow', { httpStatus: 503 }, /HTTP 503/],
  ['metadata miss', '/v1/maps/beatsaver/today', { cache: 'miss' }, /invalid metadata/],
  ['metadata invalid JSON', '/v1/maps/beatsaver/today', { raw: '<html>bad</html>' }, /invalid JSON/],
  ['metadata invalid hash', '/v1/maps/beatsaver/today', { ...meta('today'), chartKey: 'not-a-hash' }, /invalid metadata/],
  ['metadata wrong song', '/v1/maps/beatsaver/today', meta('other'), /invalid metadata/],
  ['package 404 despite metadata hit', '/v1/maps/beatsaver/today/package', { httpStatus: 404 }, /HTTP 404/],
  ['tomorrow package non-2xx', '/v1/maps/beatsaver/tomorrow/package', { httpStatus: 502 }, /HTTP 502/],
  ['package invalid JSON', '/v1/maps/beatsaver/today/package', { raw: 'broken' }, /invalid JSON/],
  ['package bad body', '/v1/maps/beatsaver/today/package', { message: 'error' }, /invalid converted package/],
]) {
  test(name, async () => {
    await withApi({ [path]: response }, async base => {
      await assert.rejects(checkDailyPackages(base, 'test-token', pins), expected);
    });
  });
}

test('guard precedes every cloud command, provisioning and deployment build in deploy.sh', async () => {
  const source = await readFile(new URL('../ops/deploy.sh', import.meta.url), 'utf8');
  const guard = source.indexOf('node ops/guard-predeploy-daily.mjs --service-source "$SERVICE_SOURCE"');
  assert.ok(guard > 0);
  assert.match(source.slice(0, guard), /realpathSync\("\.\.\/aerobeat-bsgen-service"\)/);
  for (const marker of ['$($AWS ', '$AWS s3api ', 'await ensureTables(', 'bash ops/deploy-ses-events.sh', 'node ops/package-lambda.mjs', '$AWS lambda update-function-code']) {
    assert.ok(source.indexOf(marker) > guard, `${marker} must follow the guard`);
  }
  const lambda = await readFile(new URL('../src/lambda.js', import.meta.url), 'utf8');
  assert.match(lambda, /from "\.\.\/\.\.\/aerobeat-bsgen-service\/src\/pipeline\/generate.js"/);
  assert.ok(source.indexOf('node ops/package-lambda.mjs') < source.indexOf('$($AWS '));
  const packager = await readFile(new URL('../ops/package-lambda.mjs', import.meta.url), 'utf8');
  assert.match(packager, /entryPoints: \['src\/lambda.js'\], bundle: true/);
  assert.match(source, /node ops\/guard-scheduled-packages.mjs/); // retain broader postdeploy check
});
