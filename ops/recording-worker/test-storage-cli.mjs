#!/usr/bin/env node
// Explicit local-only integration check. Never runs against an AWS endpoint.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { S3Client, CreateBucketCommand } from '@aws-sdk/client-s3';
import { createS3WorkoutRecordingStore, createS3WorkoutRecordingMedia } from '../../src/workout-recording-storage.js';

const args = {};
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i];
  if (!['--service-dir', '--fixture', '--image', '--endpoint'].includes(key) || !process.argv[i + 1]) throw new Error('Invalid local check arguments');
  args[key] = process.argv[i + 1];
}
for (const key of ['--service-dir', '--fixture', '--image', '--endpoint']) assert.ok(args[key], 'Required local check argument');
const url = new URL(args['--endpoint']);
assert.ok(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && !url.username && !url.password && !url.search && !url.hash && url.pathname === '/', 'Loopback endpoint required');
const endpoint = url.href, bucket = 'aerobeat-recording-cli-test';
const prefix = `cli-test-${randomUUID()}/`, athleteId = randomUUID();
const client = new S3Client({ region: 'us-east-1', endpoint, forcePathStyle: true, credentials: { accessKeyId: 'synthetic', secretAccessKey: 'synthetic' } });
const store = createS3WorkoutRecordingStore({ bucket, client, prefix });
const media = createS3WorkoutRecordingMedia({ bucket, client });
const { createWorkoutRecordings } = await import(pathToFileURL(resolve(args['--service-dir'], 'src/domain/workout-recordings.js')).href);
const bytes = await readFile(resolve(args['--fixture']));
const durationMs = Math.ceil(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', resolve(args['--fixture'])], { encoding: 'utf8' }).trim()) * 1000);
assert.ok(Number.isSafeInteger(durationMs) && durationMs > 0);
let clock = Date.now(), dispatched = 0, nextCleanupAtMs;
function runJob(job) {
  const result = spawnSync('docker', ['run', '--rm', '-i', '--network', 'host', '--read-only', '--cpus', '2', '--memory', '1g', '--tmpfs', '/tmp:rw,nosuid,nodev,size=512m',
    '-e', `BUCKET=${bucket}`, '-e', 'AWS_REGION=us-east-1', '-e', `AWS_ENDPOINT_URL_S3=${endpoint}`, '-e', `AEROBEAT_RECORDING_STATE_PREFIX=${prefix}`,
    '-e', 'AWS_ACCESS_KEY_ID=synthetic', '-e', 'AWS_SECRET_ACCESS_KEY=synthetic', '-e', 'AWS_EC2_METADATA_DISABLED=true',
    '-e', 'AEROBEAT_RECORDING_ANALYSIS_TIMEOUT_MS=3600000', args['--image']],
    { input: JSON.stringify({ schemaVersion: 1, ...job }), encoding: 'utf8', timeout: 180000, maxBuffer: 1024 * 1024 });
  assert.equal(result.status, 0, 'Actual one-shot container CLI must exit successfully');
  assert.equal(result.stderr, '', 'Successful CLI must not log diagnostics/identity/media paths');
  const body = JSON.parse(result.stdout);
  const resultKey = job.kind === 'cleanup' ? 'cleaned' : 'processed';
  assert.deepEqual(Object.keys(body).sort(), [resultKey, ...(body.nextCleanupAtMs === undefined ? [] : ['nextCleanupAtMs'])].sort());
  if (body.nextCleanupAtMs !== undefined) assert.ok(Number.isSafeInteger(body.nextCleanupAtMs) && body.nextCleanupAtMs > 0, 'Only a positive safe scheduling epoch is public');
  return body;
}
const recordings = createWorkoutRecordings({ store, media, now: () => clock,
  settings: { all: async () => ({ 'recordings.maxSessionBytes': 3 * 1024 ** 3 }) },
  enqueueFinalization: async job => {
    const result = runJob(job);
    assert.equal(result.processed, true);
    assert.ok(result.nextCleanupAtMs > Date.now(), 'S3 chunk PUT expiry must survive as an actual CLI scheduling hint');
    nextCleanupAtMs = result.nextCleanupAtMs; dispatched++;
  } });
let id, cameraId;
try {
  // A detached Java process can reset sockets until its HTTP listener is ready.
  const readyUntil = Date.now() + 30000;
  let backoffMs = 100;
  for (;;) {
    try {
      const response = await fetch(endpoint, { signal: AbortSignal.timeout(2000) });
      await response.body?.cancel();
      if (response.status < 500) break;
    } catch { /* Only the owned test emulator is warming up. */ }
    if (Date.now() >= readyUntil) throw new Error('Owned loopback emulator did not become ready');
    await delay(backoffMs); backoffMs = Math.min(backoffMs * 2, 2000);
  }
  try { await client.send(new CreateBucketCommand({ Bucket: bucket })); } catch (error) {
    if (!['BucketAlreadyOwnedByYou', 'BucketAlreadyExists'].includes(error.name)) throw error;
  }
  id = (await recordings.create(athleteId, 'paid', { requestId: randomUUID() })).sessionId;
  cameraId = (await recordings.register(athleteId, 'paid', id, { role: 'front', consentVersion: 1, ready: true })).deviceId;
  const player = (await recordings.register(athleteId, 'paid', id, { role: 'player', consentVersion: 1, ready: true })).deviceId;
  const start = await recordings.start(athleteId, 'paid', id, { requestId: randomUUID(), deviceId: player, playlistId: 'synthetic-playlist', fullPlaylist: true, queue: [{}] });
  clock = start.startAtMs + durationMs;
  // Synthetic controller-hit inputs exercise event plumbing; this clip is real
  // approved person footage, not a claim of captured gameplay or form accuracy.
  const scoredHitTimesMs = [1000, 6000, 12000].filter(time => time <= durationMs);
  await recordings.end(athleteId, id, { requestId: randomUUID(), deviceId: player, reason: 'complete', elapsedMs: durationMs, scoredHitTimesMs, markers: [{ type: 'end', atMs: clock }] });
  const chunks = [], partSize = Math.ceil(bytes.length / 3);
  for (let offset = 0, index = 0; offset < bytes.length; offset += partSize, index++) {
    const part = bytes.subarray(offset, offset + partSize), elapsedMs = Math.floor(index * durationMs / 3);
    const declared = await recordings.declare(athleteId, id, cameraId, { index, byteSize: part.length, mimeType: 'video/mp4', elapsedMs });
    const put = await fetch(declared.uploadUrl, { method: 'PUT', headers: { 'content-type': 'video/mp4', 'content-length': String(part.length) }, body: part });
    assert.equal(put.ok, true, 'Actual presigned loopback PUT succeeds');
    chunks.push({ index, objectRef: declared.objectRef, byteSize: part.length, elapsedMs });
  }
  await recordings.finalize(athleteId, id, cameraId, { chunks, mimeType: 'video/mp4', elapsedMs: durationMs, actualStartMs: start.startAtMs, actualEndMs: clock, clockUncertaintyMs: 25, pauses: [] });
  assert.equal(dispatched, 1, 'Dispatch ran the actual CLI, not a pretend queued consumer');
  const saved = (await store.read(athleteId)).sessions[id].devices[cameraId];
  assert.equal(saved.finalized, true);
  assert.ok(['ready', 'partial'].includes(saved.analysis.status), 'Real positive-person analysis must produce measurements');
  const measurable = Object.values(saved.analysis.metrics ?? {}).filter(metric => Number.isFinite(metric?.value)).length;
  assert.ok(measurable > 0, 'Positive fixture must yield a real finite metric');
  const playback = await media.presignGet(saved.videoKey, 'video/mp4');
  const downloaded = await fetch(playback.url);
  assert.equal(downloaded.status, 200); assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), bytes);
  assert.deepEqual(runJob({ athleteId, sessionId: id, deviceId: cameraId }), { processed: false, nextCleanupAtMs }, 'Actual duplicate CLI is terminal/idempotent and retains cleanup instruction');
  await recordings.delete(athleteId, id);
  assert.equal((await fetch(playback.url)).status, 404, 'Prior final GET stops after actual deletion');
  assert.ok(nextCleanupAtMs > Date.now(), 'Do not wait five minutes for expiry in this local check');
  assert.deepEqual(runJob({ athleteId, kind: 'cleanup' }), { cleaned: true, nextCleanupAtMs }, 'Pre-due cleanup must keep the scheduling instruction');
  const pending = await store.read(athleteId);
  assert.ok(pending.cleanup.some(key => pending.cleanupTiming?.[key]?.retryAfter === nextCleanupAtMs), 'Actual S3 journal remains durable before the due epoch');
  console.log(JSON.stringify({ storageBackedCli: true, processed: true, duplicateProcessed: false, cleaned: true, analysisStatus: saved.analysis.status, finiteMetrics: measurable, sampledFrames: saved.analysis.sampling?.sampledFrames, decodedFrames: saved.analysis.sampling?.decodedFrames, byteIdenticalPlayback: true, priorPlaybackRevoked: true, cleanupSchedulingHintRetained: true }));
} finally {
  if (id) await recordings.delete(athleteId, id);
  client.destroy();
}
