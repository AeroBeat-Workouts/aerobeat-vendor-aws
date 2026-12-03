#!/usr/bin/env node
/**
 * Thin installed For You exercise; SOURCE ONLY until API owner runs it.
 * AWS_PROFILE=aerobeat node ops/e2e-for-you-installed.mjs --run-owned
 * Default/--help: no initialization, authentication, network or writes.
 *
 * Uses ONLY approved fixture-id-token.mjs --token free|paid, piped privately into
 * memory by execFile. Never forward child errors: stdout/stderr may contain JWTs.
 * Existing dedicated accounts, roles, profiles, activity and music are preserved.
 * Only newly requested QA-nonced private playlists may be deleted in finally.
 * A full Free fixture is BLOCKED, not permission to delete someone else's saves.
 *
 * No audio, picks, generation, charges, AWS SDK, fixture seeding or product imports.
 * Readiness must come from installed GET /v1/workouts/for-you, never a fallback.
 * Package JSON is decoded by the installed API: its stored gzip SHA header is NOT
 * the hash of decoded response bytes. Check header format/parity, not false equality.
 * Refresh checks immutable saved order only; no claim that private taste changed.
 * Owner: API w2ck / For You biy4, service For You plan. No deployment by this file.
 */
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
if (!args.includes('--run-owned') || args.includes('--help')) {
  console.log('Opt-in: AWS_PROFILE=aerobeat node ops/e2e-for-you-installed.mjs --run-owned');
  console.log('Existing approved Free/paid fixtures; only new QA private saves; exact finally cleanup.');
  process.exit(0);
}
if (args.some(arg => arg !== '--run-owned')) { console.error('Unsupported option'); process.exit(2); }
const BASE = 'https://api.aerobeat-workouts.com';
const nonce = randomBytes(12).toString('hex');
const tokens = new Map(), baselines = new Map(), intents = [];
const result = { status: 'PENDING', assertions: [], http: [], recommendations: [], counts: [], cleanup: [] };
let phase = 'authenticate', blocked = false;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function fail(kind) { const error = new Error(); error.name = kind; throw error; }
function check(ok, role, assertion) {
  result.assertions.push({ role, assertion, pass: Boolean(ok) });
  if (!ok) fail('AssertionFailed');
}
function safeClass(error) {
  return ['AssertionFailed', 'UnexpectedHTTP', 'FixtureAuthenticationFailed', 'InsufficientCatalog', 'InvalidResponse', 'CleanupIncomplete', 'AbortError', 'TimeoutError', 'TypeError'].includes(error?.name)
    ? error.name : 'OperationFailed';
}
async function fixtureToken(role) {
  phase = `authenticate-${role}`;
  try {
    const { stdout } = await promisify(execFile)(process.execPath,
      [fileURLToPath(new URL('./fixture-id-token.mjs', import.meta.url)), '--token', role],
      { encoding: 'utf8', timeout: 90000, maxBuffer: 1024 * 1024 });
    const token = stdout.trim();
    if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) fail('FixtureAuthenticationFailed');
    return token;
  } catch {
    // Do not print/stringify/store/forward the caught execFile Error, stdout or stderr.
    fail('FixtureAuthenticationFailed');
  }
}
async function request(role, method, path, body) {
  const token = tokens.get(role);
  const response = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(35000) });
  const bytes = Buffer.from(await response.arrayBuffer());
  let data; try { data = JSON.parse(bytes.toString('utf8')); } catch { data = null; }
  // Do not emit paths, tokens, bodies, titles, athlete IDs, contacts or source URLs.
  result.http.push({ role, operation: path.includes('/package') ? 'chart-package' : path.includes('/workouts/') ? 'recommendation' : method === 'DELETE' ? 'delete-owned-save' : method === 'POST' ? 'save' : 'private-library', method, status: response.status });
  return { status: response.status, data, headers: response.headers, bytes };
}
function status(response, expected, role, label) { check(response.status === expected, role, label); }
async function library(role) {
  const response = await request(role, 'GET', '/v1/music');
  status(response, 200, role, 'private library HTTP200');
  if (!Array.isArray(response.data?.playlists)) fail('InvalidResponse');
  return response.data;
}
async function recommendation(role, round) {
  phase = `recommendation-${role}-${round}`;
  const response = await request(role, 'GET', '/v1/workouts/for-you');
  status(response, 200, role, 'recommendation HTTP200');
  check(response.headers.get('cache-control') === 'private, no-store', role, 'recommendation is private/no-store');
  if (response.data?.state === 'insufficient_catalog') {
    result.recommendations.push({ role, round, state: 'insufficient_catalog', count: 0 });
    fail('InsufficientCatalog'); // Never relabel explicit insufficiency a ready positive.
  }
  check(response.data?.state === 'ready', role, 'installed recommendation ready');
  const workout = response.data?.workout, songs = workout?.songs;
  if (!Array.isArray(songs)) fail('InvalidResponse');
  const refs = songs.map(({ provider, mapId }) => ({ provider, mapId }));
  const nps = songs.map(s => s.nps);
  check(songs.length >= 3 && songs.length <= 4 && songs.every(s => s.provider === 'beatsaver' && /^[a-z0-9]+$/i.test(s.mapId)), role, 'three or four actual public BeatSaver refs');
  check(workout.totalSeconds >= 900 && workout.totalSeconds <= 1500 && songs.every(s => Number.isFinite(s.seconds) && s.seconds > 0)
    && Math.abs(songs.reduce((sum, s) => sum + s.seconds, 0) - workout.totalSeconds) < 0.001, role, 'actual durations total fifteen to twenty-five minutes');
  check(nps.every(n => Number.isFinite(n) && n > 0 && n <= 6) && nps.filter(n => n < nps[0]).length <= 1
    && nps.at(-1) < Math.max(...nps) && nps.slice(1).every((n, i) => n <= nps[i] + 1.6 + 1e-12), role, 'actual recommendation meets NPS curve');
  check(new Set(refs.map(ref => `${ref.provider}:${ref.mapId}`)).size === refs.length, role, 'ordered recommendation contains unique refs');
  result.recommendations.push({ role, round, state: 'ready', refs, count: refs.length });
  return refs;
}
async function save(role, refs, expected = 201) {
  phase = `save-${role}`;
  // Record request intent BEFORE POST, including expected-denial probes. A lost
  // response can be recovered only by this exact nonce/title, excluding baseline IDs.
  const intent = { role, title: `QA For You ${nonce} ${intents.length}`, id: null };
  intents.push(intent);
  const response = await request(role, 'POST', '/v1/music/playlists', { title: intent.title, songs: refs });
  if (response.status === 201 && typeof response.data?.id === 'string') intent.id = response.data.id;
  status(response, expected, role, expected === 201 ? 'private Save HTTP201' : 'sixth total Free save denied HTTP429');
  if (expected !== 201) {
    check(response.data?.code === 'quota_exhausted', role, 'Free cap denial is quota_exhausted');
    return;
  }
  check(typeof intent.id === 'string' && /^[a-f0-9]{12}$/.test(intent.id) && !baselines.get(role).has(intent.id), role, 'Save returned fresh registered playlist ID');
  check(same(response.data.songs, refs) && Array.isArray(response.data.shares) && response.data.shares.length === 0, role, 'saved response is private ordered snapshot');
  return { id: intent.id, songs: refs };
}
function readback(lib, saved, role) {
  const row = lib.playlists.find(p => p.id === saved.id);
  check(row && same(row.songs, saved.songs) && Array.isArray(row.shares) && row.shares.length === 0, role, 'private Saved read-back preserves exact ordered refs');
}
async function packageAccess(ref) {
  phase = 'public-chart-package';
  let original;
  for (const role of ['guest', 'free']) {
    const response = await request(role, 'GET', `/v1/maps/beatsaver/${encodeURIComponent(ref.mapId)}/package`);
    status(response, 200, role, 'known recommended BeatSaver chart package HTTP200');
    check(response.data !== null && typeof response.data === 'object' && !Array.isArray(response.data)
      && (response.headers.get('content-type') ?? '').includes('application/json'), role, 'actual chart package parses as JSON object');
    const storedHash = response.headers.get('x-aerobeat-sha256');
    check(/^[a-f0-9]{64}$/i.test(storedHash ?? ''), role, 'stored package SHA header present (not compared to decoded bytes)');
    if (original) check(storedHash === original.storedHash && response.bytes.equals(original.bytes), role, 'guest and Free receive same stored chart package');
    else original = { storedHash, bytes: response.bytes };
  }
}
async function exerciseRole(role, refs) {
  const baseline = baselines.get(role), count = baseline.size;
  const limit = role === 'free' ? 5 : null;
  if (role === 'free' && count >= 5) {
    blocked = true;
    result.counts.push({ role, baseline: count, limit, status: 'blocked_fixture_count', created: 0 });
    return; // Do not delete existing saves or claim own-slot cap acceptance.
  }
  const created = [], slots = role === 'free' ? 5 - count : 1;
  for (let i = 0; i < slots; i++) created.push(await save(role, refs));
  let lib = await library(role);
  check(lib.playlists.length === count + slots, role, 'Save count increases only by registered new saves');
  for (const saved of created) readback(lib, saved, role);
  // Recompute via installed route without writing activity/profile/taste fixtures.
  await recommendation(role, 'repeat');
  lib = await library(role);
  for (const saved of created) readback(lib, saved, role);
  if (role === 'free') {
    check(lib.playlists.length === 5, role, 'Free reaches five total saves using only available owned slots');
    await save(role, refs, 429);
    check((await library(role)).playlists.length === 5, role, 'denied sixth total save adds no playlist');
  }
  result.counts.push({ role, baseline: count, limit, created: slots, total: lib.playlists.length, status: 'checked' });
}
async function run() {
  for (const role of ['free', 'paid']) tokens.set(role, await fixtureToken(role));
  // Keep existing snapshots strictly in memory; output only counts/roles.
  for (const role of ['free', 'paid']) {
    phase = `baseline-${role}`;
    const lib = await library(role);
    baselines.set(role, new Map(lib.playlists.map(p => [p.id, p])));
    check(lib.limits?.maxPlaylists === (role === 'free' ? 5 : null), role, role === 'free' ? 'Free declares five saved playlists' : 'paid declares unlimited saved playlists');
  }
  const guestRefs = await recommendation('guest', 'initial');
  const freeRefs = await recommendation('free', 'initial');
  const paidRefs = await recommendation('paid', 'initial');
  await packageAccess(guestRefs[0]);
  await exerciseRole('free', freeRefs);
  const paidLibrary = await library('paid');
  check(!intents.some(i => i.role === 'free' && i.id && paidLibrary.playlists.some(p => p.id === i.id)), 'paid', 'Free private saves absent from paid library');
  await exerciseRole('paid', paidRefs);
}
async function cleanup() {
  for (const role of ['free', 'paid']) {
    if (!intents.some(i => i.role === role) || !baselines.has(role)) continue;
    phase = `cleanup-${role}`;
    try {
      const baseline = baselines.get(role), lib = await library(role);
      const own = intents.filter(i => i.role === role);
      // Discover exact nonce titles if POST response was lost. Never delete baseline
      // IDs, preexisting music, shares or any unrelated playlist.
      for (const row of lib.playlists) {
        const intent = own.find(i => i.title === row.title);
        if (!intent || baseline.has(row.id)) continue;
        check(Array.isArray(row.shares) && row.shares.length === 0, role, 'cleanup target remains an own private QA save');
        if (intent.id && intent.id !== row.id) fail('CleanupIncomplete');
        intent.id = row.id;
        const deleted = await request(role, 'DELETE', `/v1/music/playlists/${encodeURIComponent(row.id)}`);
        status(deleted, 200, role, 'delete exact registered QA playlist HTTP200');
      }
      const after = await library(role);
      for (const intent of own) {
        const absent = !after.playlists.some(p => p.id === intent.id || p.title === intent.title);
        result.cleanup.push({ role, ...(intent.id ? { id: intent.id } : {}), status: absent ? 'ABSENT' : 'PRESENT' });
        if (!absent) fail('CleanupIncomplete');
      }
      check([...baseline].every(([id, snapshot]) => same(after.playlists.find(p => p.id === id), snapshot)), role, 'preexisting private playlists unchanged after cleanup');
      check(after.playlists.length === baseline.size, role, 'playlist count restored to baseline');
    } catch (error) {
      result.cleanup.push({ role, status: 'FAILED', errorClass: safeClass(error) });
      result.status = 'FAIL';
    }
  }
}
try { await run(); result.status = blocked ? 'BLOCKED' : 'PASS'; }
catch (error) { result.status = 'FAIL'; result.failure = { phase, errorClass: safeClass(error) }; }
finally {
  try { await cleanup(); } catch { result.status = 'FAIL'; result.cleanup.push({ status: 'FAILED' }); }
  tokens.clear();
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.status === 'PASS' ? 0 : 1;
}
