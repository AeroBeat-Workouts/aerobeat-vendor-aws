#!/usr/bin/env node
// Read-only predeploy check. Import identity from the service actually being bundled,
// never from this script's canonical sibling when a custom paired build is selected.
import { readFile, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const LEGACY = 'ae4c76432d1613a7e10a671be4e0b86adb64601d709f2530dc08e704cb732080';
const HEX = /^[a-f0-9]{64}$/;

export async function checkCandidate(serviceSource, env = process.env) {
  if (!serviceSource) throw new Error('--service-source must name the service root used by the candidate bundle');
  const source = await realpath(resolve(serviceSource));
  // Owning December 1 catalog snapshot is the reference, not candidate defaults.
  const [row] = JSON.parse(await readFile(new URL('./chart-sweep-2026-12-01-rows.json', import.meta.url), 'utf8'));
  const expected = row.generatorFingerprint.S;
  if (expected !== LEGACY) throw new Error('December 1 catalog fixture does not match the pinned legacy fingerprint');
  const { normalizeRecipe, generatorFingerprint } = await import(pathToFileURL(resolve(source, 'src/domain/identity.js')).href);
  const recipe = normalizeRecipe({
    bsgenVersion: env.STABLE_VERSION ?? row.bsgenVersion.S,
    weightsHash: env.STABLE_WEIGHTS ?? row.recipe.M.weightsHash.S,
  }); // Deliberately omit analysis/version overrides: test the candidate's DEFAULT.
  const actual = generatorFingerprint(recipe);
  if (!HEX.test(actual) || actual !== expected) {
    throw new Error(`candidate default generator fingerprint mismatch: ${actual}; expected ${expected}; service=${source}`);
  }
  return { source, fingerprint: actual };
}

async function getJson(base, path, token) {
  const response = await fetch(`${base}${path}`, {
    method: 'GET', headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(30_000), redirect: 'error',
  });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  // Keep the deadline active through the body download as well as headers.
  const bytes = Buffer.from(await response.arrayBuffer());
  let body;
  try { body = JSON.parse(bytes.toString('utf8')); }
  catch { throw new Error(`${path}: invalid JSON`); }
  return { body };
}

// Only BeatSaver implements read-only map and package lookups.
export function checkedMapPath(song) {
  if (song.provider !== 'beatsaver') throw new Error('unsupported provider for read-only guard');
  if (typeof song.mapId !== 'string' || !song.mapId || ['.', '..'].includes(song.mapId)) throw new Error('invalid map ID');
  return `/v1/maps/beatsaver/${encodeURIComponent(song.mapId)}`;
}

export async function checkDailyPackages(base, token, pins = process.env) {
  const { DAILY_ID: todayId, NEXT_DAILY_ID: tomorrowId } = pins;
  if (!todayId || !tomorrowId || todayId === tomorrowId || ['.', '..'].includes(tomorrowId)) {
    throw new Error('pin distinct approved DAILY_ID and NEXT_DAILY_ID');
  }
  base = base.replace(/\/$/, '');
  // The API's daily date uses its configured release hour, not the operator's
  // timezone or UTC midnight. Never replace a missing daily with an archive.
  const { body: today } = await getJson(base, '/v1/playlists/daily', token);
  const day = today?.date;
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)
      || !Number.isFinite(Date.parse(`${day}T00:00:00Z`))
      || new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) {
    throw new Error('daily response has no valid calendar date');
  }
  const tomorrowDate = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const { body: tomorrow } = await getJson(base, `/v1/playlists/${encodeURIComponent(tomorrowId)}`, token);
  const songs = new Map();
  for (const [playlist, date, id] of [[today, day, todayId], [tomorrow, tomorrowDate, tomorrowId]]) {
    if (playlist?.id !== id || playlist.date !== date || playlist.fallback || playlist.removed
        || (playlist.status !== undefined && playlist.status !== 'scheduled')
        || !Array.isArray(playlist.songs) || !playlist.songs.length) {
      throw new Error(`daily-${date}: missing or invalid scheduled daily playlist`);
    }
    for (const song of playlist.songs) {
      if (typeof song?.provider !== 'string' || !song.provider || typeof song.mapId !== 'string' || !song.mapId) {
        throw new Error(`daily-${date}: malformed song reference`);
      }
      songs.set(checkedMapPath(song), song);
    }
  }
  for (const [path, song] of songs) {
    const key = `${song.provider}/${song.mapId}`;
    const { body: metadata } = await getJson(base, `${path}?readOnly=1`, token);
    if (metadata?.cache !== 'hit' || metadata.provider !== song.provider || metadata.mapId !== song.mapId
        || !HEX.test(metadata.chartKey) || !HEX.test(metadata.packageSha256)) {
      throw new Error(`${path}: invalid metadata/cache miss`);
    }
    const { body: pkg } = await getJson(base, `${path}/package?readOnly=1`, token);
    if (pkg?.schema !== 'aerobeat/generated-converted-charts' || pkg.version !== 1
        || !Array.isArray(pkg.packages) || !pkg.packages.length
        || pkg.packages.some(p => !p?.package || typeof p.package !== 'object')) {
      throw new Error(`${path}/package: invalid converted package`);
    }
    console.log(`predeploy: ${key} metadata + package GET OK`);
  }
  return { dates: [day, tomorrowDate], songs: songs.size };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== '--service-source') {
    throw new Error('usage: node ops/guard-predeploy-daily.mjs --service-source /absolute/candidate-service-root');
  }
  const candidate = await checkCandidate(args[1]);
  console.log(`predeploy: default fingerprint ${candidate.fingerprint}; service=${candidate.source}`);
  let token = process.env.ADMIN_TOKEN;
  if (!token) {
    const { SecretsManagerClient, GetSecretValueCommand } = await import('@aws-sdk/client-secrets-manager');
    token = (await new SecretsManagerClient({ region: 'us-east-1' }).send(
      new GetSecretValueCommand({ SecretId: 'aerobeat-admin-token' }),
    )).SecretString;
  }
  if (!token) throw new Error('admin token unavailable');
  const result = await checkDailyPackages(process.env.API ?? 'https://api.aerobeat-workouts.com', token);
  console.log(`predeploy: PASS ${result.dates.join(', ')}; ${result.songs} distinct songs`);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => { console.error(`predeploy: FAIL ${error.message}`); process.exitCode = 1; });
}
