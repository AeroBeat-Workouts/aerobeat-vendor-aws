#!/usr/bin/env node
// Read-only post-deploy acceptance: public daily song -> shared S3 audio -> original hash.
// No admin token, uploads, production takedowns, or credentials are needed.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const api = process.env.AEROBEAT_API ?? 'https://api.aerobeat-workouts.com';
const origin = 'https://www.aerobeat-workouts.com';
async function json(path) {
  const r = await fetch(`${api}${path}`, { headers: { origin }, signal: AbortSignal.timeout(29_000) });
  assert.equal(r.status, 200, `${path}: HTTP ${r.status}`);
  return r.json();
}
const daily = await json('/v1/playlists/daily');
const song = (daily.songs ?? daily.playlist?.songs ?? []).find((s) => s.provider === 'beatsaver');
assert.ok(song, 'The published daily must contain a BeatSaver song for this check');
const base = `/v1/maps/beatsaver/${encodeURIComponent(song.mapId)}`;
const bundle = await json(`${base}/package`);
assert.equal(bundle.audioManifest?.source?.serverDelivered, true, 'Client must use our server audio, not BeatSaver');
assert.equal(bundle.audioManifest?.verify?.kind, 'sha256');
const first = await json(`${base}/audio?as=url`);
const second = await json(`${base}/audio?as=url`);
const a = new URL(first.url), b = new URL(second.url);
assert.equal(a.protocol, 'https:');
assert.equal(a.origin + a.pathname, b.origin + b.pathname, 'Repeated playlist references must use the same shared object');
assert.match(decodeURIComponent(a.pathname), /\/song-audio\/beatsaver\//);
// Fresh S3 request deliberately has no Authorization header or API bearer.
const r = await fetch(first.url, { headers: { origin }, redirect: 'error', signal: AbortSignal.timeout(60_000) });
assert.equal(r.status, 200, 'Authorized private S3 download');
assert.ok([origin, '*'].includes(r.headers.get('access-control-allow-origin')), 'S3 must allow the real game origin');
const hash = createHash('sha256');
let bytes = 0;
for await (const chunk of r.body) { hash.update(chunk); bytes += chunk.length; }
assert.ok(bytes > 0);
assert.equal(hash.digest('hex'), bundle.audioManifest.verify.sha256, 'The client receives the exact original audio behind the chart');
// Do not log signed URLs: they are temporary access capabilities.
console.log(JSON.stringify({ passed: true, provider: song.provider, mapId: song.mapId, bytes, checks: ['public daily package', 'serverDelivered manifest', 'shared object identity', 'private S3 download without bearer', 'real-origin CORS', 'original audio SHA-256'] }));
