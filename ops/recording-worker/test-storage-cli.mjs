#!/usr/bin/env node
// Explicit local-only integration check. Synthetic identity/pricing/billing, actual
// HTTP + S3 CAS + private container CLI; NEVER provider-cost/deployment acceptance.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { mkdirSync, chmodSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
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
  if (!['--service-dir', '--fixture', '--image', '--endpoint', '--views', '--dense-hit-step-ms', '--container-memory', '--timeout-ms', '--benchmark-output', '--measure-wrapper', '--scratch-dir'].includes(key) || !process.argv[i + 1]) throw new Error('Invalid local check arguments');
  args[key] = process.argv[i + 1];
}
for (const key of ['--service-dir', '--fixture', '--image', '--endpoint']) assert.ok(args[key], 'Required local check argument');
// Local test-only controls. Omitted flags preserve the existing small smoke.
const views = Number(args['--views'] ?? 1), timeoutMs = Number(args['--timeout-ms'] ?? 180000);
const denseStepMs = args['--dense-hit-step-ms'] === undefined ? null : Number(args['--dense-hit-step-ms']);
const benchmark = args['--benchmark-output'] !== undefined;
assert.ok([1, 2].includes(views) && Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 3600000);
assert.ok(denseStepMs === null || (Number.isSafeInteger(denseStepMs) && denseStepMs >= 100));
assert.ok(args['--container-memory'] === undefined || /^(1g|2g|4g)$/.test(args['--container-memory']));
if (benchmark) {
  assert.ok(denseStepMs && args['--measure-wrapper'] && args['--scratch-dir']);
  assert.ok(args['--image'].startsWith('sha256:'), 'Benchmark requires immutable local image ID');
} else assert.equal(views, 1, 'Multiple views belong to the explicit benchmark flow');
const pipelineStarted = performance.now(), jobMeasurements = [], benchmarkViews = [];
const url = new URL(args['--endpoint']);
assert.ok(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && !url.username && !url.password && !url.search && !url.hash && url.pathname === '/', 'Loopback endpoint required');
const endpoint = url.href, bucket = 'aerobeat-recording-cli-test';
const prefix = `cli-test-${randomUUID()}/`, athleteId = randomUUID();
const clientOptions = { region: 'us-east-1', endpoint, forcePathStyle: true, credentials: { accessKeyId: 'synthetic', secretAccessKey: 'synthetic' } };
const client = new S3Client(clientOptions), secondClient = new S3Client(clientOptions);
const store = createS3WorkoutRecordingStore({ bucket, client, prefix });
const secondStore = createS3WorkoutRecordingStore({ bucket, client: secondClient, prefix });
const media = createS3WorkoutRecordingMedia({ bucket, client });
const load = path => import(pathToFileURL(resolve(args['--service-dir'], path)).href);
const { createWorkoutRecordings } = await load('src/domain/workout-recordings.js');
const { createRecordingAnalysisDispatcher } = await load('src/domain/recording-analysis-dispatcher.js');
const { createRecordingAnalysisAdmission } = await load('src/domain/recording-analysis-admission.js');
const analysisSettings = { rateMicrousdPerBilledSecond: 10000, worstCaseBilledSeconds: 1000, monthlyLimitMicrousd: 10000000 };
const admissionPreview = createRecordingAnalysisAdmission({ store, settings: analysisSettings });
const { createApi } = await load('src/api/handler.js');
const bytes = await readFile(resolve(args['--fixture']));
const durationMs = Math.ceil(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', resolve(args['--fixture'])], { encoding: 'utf8' }).trim()) * 1000);
assert.ok(Number.isSafeInteger(durationMs) && durationMs > 0);
let clock = Date.now(), finalized = 0, analysisSubmits = 0, nextCleanupAtMs, server, budgetPaused = false;
const ids = [], playbackUrls = [];
function runJob(job, command = []) {
  const kind = job.kind ?? 'finalize', sequence = jobMeasurements.length;
  const scratch = benchmark ? resolve(args['--scratch-dir'], `job-${sequence}`) : null;
  const measureDir = benchmark ? resolve(args['--scratch-dir'], 'measurements') : null;
  if (benchmark) {
    mkdirSync(scratch, { recursive: true }); chmodSync(scratch, 0o777);
    mkdirSync(measureDir, { recursive: true }); chmodSync(measureDir, 0o777);
    chmodSync(resolve(args['--measure-wrapper']), 0o644);
  }
  const memory = args['--container-memory'] ?? (benchmark ? (kind === 'analyze' ? '4g' : '2g') : '1g');
  const actualMemory = benchmark && kind !== 'analyze' ? '2g' : memory;
  const jobStarted = performance.now();
  const result = spawnSync('docker', ['run', '--rm', '-i', '--network', 'host', '--read-only', '--cpus', benchmark && kind !== 'analyze' ? '1' : '2', '--memory', actualMemory,
    ...(benchmark ? ['--memory-swap', actualMemory, '--mount', `type=bind,src=${scratch},dst=/tmp`, '--mount', `type=bind,src=${measureDir},dst=/measure`, '--mount', `type=bind,src=${resolve(args['--measure-wrapper'])},dst=/measure-wrapper.py,readonly`]
      : ['--tmpfs', '/tmp:rw,nosuid,nodev,size=512m']),
    '-e', `BUCKET=${bucket}`, '-e', 'AWS_REGION=us-east-1', '-e', `AWS_ENDPOINT_URL_S3=${endpoint}`, '-e', `AEROBEAT_RECORDING_STATE_PREFIX=${prefix}`,
    '-e', 'AWS_ACCESS_KEY_ID=synthetic', '-e', 'AWS_SECRET_ACCESS_KEY=synthetic', '-e', 'AWS_EC2_METADATA_DISABLED=true',
    ...(job.kind === 'analyze' ? ['-e', 'AEROBEAT_RECORDING_ANALYSIS_TIMEOUT_MS=3600000']
      : ['-e', 'AEROBEAT_RECORDING_PYTHON=', '-e', 'AEROBEAT_RECORDING_MODEL_PATH=', '-e', 'AEROBEAT_RECORDING_ANALYSIS_TIMEOUT_MS=invalid']),
    args['--image'], ...(benchmark ? ['/opt/venv/bin/python', '/measure-wrapper.py', `/measure/job-${sequence}.json`, ...(command.length ? command : ['node', '/app/aerobeat-vendor-aws/src/recording-worker.js'])] : command)],
    { input: JSON.stringify({ schemaVersion: 1, ...job }), encoding: 'utf8', timeout: timeoutMs, maxBuffer: 1024 * 1024 });
  if (benchmark) {
    jobMeasurements.push({ kind, containerWallSec: (performance.now() - jobStarted) / 1000, resourcePath: resolve(measureDir, `job-${sequence}.json`), status: result.status });
    // Nonroot image caches can have private UID10001 descendants. Resource/result
    // collection must not become a false provider-submit failure on host cleanup.
    try { rmSync(scratch, { recursive: true, force: true }); }
    catch (error) { jobMeasurements.at(-1).scratchCleanupReason = error.code; }
    console.error(JSON.stringify({ milestone: kind, viewIndex: sequence, wallSec: jobMeasurements.at(-1).containerWallSec, status: result.status }));
  }
  assert.equal(result.status, 0, `Actual one-shot container CLI must exit successfully (${result.stderr || result.error || ''})`);
  assert.equal(result.stderr, '', 'Successful CLI must not log diagnostics/identity/media paths');
  const body = JSON.parse(result.stdout), resultKey = job.kind === 'cleanup' ? 'cleaned' : 'processed';
  assert.deepEqual(Object.keys(body).sort(), [resultKey, ...(body.nextCleanupAtMs === undefined ? [] : ['nextCleanupAtMs'])].sort());
  if (body.nextCleanupAtMs !== undefined) assert.ok(Number.isSafeInteger(body.nextCleanupAtMs) && body.nextCleanupAtMs > 0);
  return body;
}
const recordings = createWorkoutRecordings({ store, media, now: () => clock, previewAnalysis: () => admissionPreview.preview(),
  settings: { all: async () => ({ 'recordings.maxSessionBytes': benchmark ? 4 * 1024 ** 3 : 3 * 1024 ** 3,
    ...(benchmark ? { 'recordings.maxChunkBytes': 8 * 1024 ** 2, 'recordings.maxChunks': 8192 } : {}) }) },
  enqueueFinalization: async job => {
    const result = runJob(job);
    assert.equal(result.processed, true);
    if (!benchmark) assert.ok(result.nextCleanupAtMs > Date.now(), 'Actual S3 PUT expiry retains CLI scheduling hint');
    // A long real model/storage run may finish after all PUT capabilities expire.
    nextCleanupAtMs = result.nextCleanupAtMs; finalized++;
  } });
// This bridge is the existing API request shape, with an explicitly synthetic
// signed-in adult. Media PUT/GET uses real loopback presigned S3 capabilities.
const api = createApi({ recordings, resolveIdentity: async token => token === 'synthetic' ? { subject: athleteId, tier: 'paid', verified: true } : null,
  tiers: { getTier: async () => 'paid' }, friends: { get: async () => ({ ageBand: 'adult' }) } });
let origin;
async function call(method, path, body) {
  const response = await fetch(origin + path, { method, headers: { authorization: 'Bearer synthetic', 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const json = await response.json();
  assert.equal(response.status, 200, `${method} ${path} actual API response`);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(JSON.stringify(json).includes('scoredHitTimesMs'), false, 'No private hit array in HTTP output');
  return json;
}
async function saveVideo({ logicalElapsedMs = durationMs } = {}) {
  const created = await call('POST', '/v1/workout-recordings/sessions', { requestId: randomUUID() });
  assert.equal(created.limits.captureTailAllowanceMs, 15000);
  if (budgetPaused) {
    assert.equal(created.analysis?.reason, 'monthly_compute_budget', 'Actual read-only S3 preview warns at create without blocking capture');
    assert.equal(created.analysis.message, 'Analysis is paused this month.');
  } else assert.equal(created.analysis, undefined, 'Available budget is not a model-readiness promise');
  const id = created.sessionId, base = `/v1/workout-recordings/sessions/${id}`;
  const cameras = [];
  for (const role of ['front', 'side'].slice(0, views)) cameras.push({ role,
    deviceId: (await call('POST', `${base}/devices`, { role, consentVersion: 1, ready: true })).deviceId });
  const player = (await call('POST', `${base}/devices`, { role: 'player', consentVersion: 1, ready: true })).deviceId;
  const start = await call('POST', `${base}/start`, { requestId: randomUUID(), deviceId: player, playlistId: 'synthetic-playlist', fullPlaylist: true, queue: [{}] });
  if (budgetPaused) {
    assert.equal(start.analysis?.reason, 'monthly_compute_budget', 'Actual start warning remains advisory');
    assert.ok(start.analysis.nextMonthAtMs > Date.now());
  } else assert.equal(start.analysis, undefined, 'Available budget at start is not a model-readiness promise');
  clock = start.startAtMs + durationMs;
  // Synthetic controller-hit inputs, NOT captured gameplay/form-accuracy proof.
  // The raw encoder can retain its allowed tail after this earlier logical end.
  const scoredHitTimesMs = denseStepMs === null ? [1000, 6000, 12000].filter(time => time <= logicalElapsedMs)
    : Array.from({ length: Math.floor(logicalElapsedMs / denseStepMs) + 1 }, (_, index) => index * denseStepMs);
  await call('POST', `${base}/end`, { requestId: randomUUID(), deviceId: player, reason: 'complete', elapsedMs: logicalElapsedMs, scoredHitTimesMs,
    markers: [{ type: 'end', atMs: start.startAtMs + logicalElapsedMs }] });
  const targets = [];
  for (const [cameraIndex, camera] of cameras.entries()) {
  const cameraId = camera.deviceId;
  // Equal-byte partitions approximating one second; NOT encoder keyframe chunks.
  const partitionCount = benchmark ? Math.ceil(durationMs / 1000) : 3;
  const chunks = [], partSize = Math.ceil(bytes.length / partitionCount);
  for (let offset = 0, index = 0; offset < bytes.length; offset += partSize, index++) {
    const part = bytes.subarray(offset, offset + partSize), elapsedMs = Math.floor(index * durationMs / partitionCount);
    const declared = await call('POST', `${base}/devices/${cameraId}/chunks`, { index, byteSize: part.length, mimeType: 'video/mp4', elapsedMs });
    const put = await fetch(declared.uploadUrl, { method: 'PUT', headers: { 'content-type': 'video/mp4', 'content-length': String(part.length) }, body: part });
    assert.equal(put.ok, true, 'Actual presigned loopback PUT succeeds');
    chunks.push({ index, objectRef: declared.objectRef, byteSize: part.length, elapsedMs });
  }
  const feedback = await call('POST', `${base}/devices/${cameraId}/finalize`, { chunks, mimeType: 'video/mp4', elapsedMs: durationMs, actualStartMs: start.startAtMs, actualEndMs: clock, clockUncertaintyMs: 25, pauses: [] });
  assert.equal(feedback.cameraCount, cameraIndex + 1, 'Cheap nonmodel finalizer publishes video before any admission');
  assert.equal(feedback.analysis.status, 'unavailable');
  const target = { athleteId, sessionId: id, deviceId: cameraId }; ids.push(target); targets.push(target);
  if (benchmark) benchmarkViews.push({ target, role: camera.role, chunkCount: chunks.length, partitionBytes: partSize,
    sourceBytes: bytes.length, sourceDurationMs: durationMs, syntheticScoredHitCount: scoredHitTimesMs.length });
  }
  return benchmark ? targets : targets[0];
}
async function playback(target) {
  const role = benchmarkViews.find(view => view.target.deviceId === target.deviceId)?.role ?? 'front';
  const body = await call('GET', `/v1/workout-recordings/${target.sessionId}/playback?view=${role}`);
  const downloaded = await fetch(body.url);
  assert.equal(downloaded.status, 200); assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), bytes);
  playbackUrls.push(body.url);
  return body.url;
}
try {
  const readyUntil = Date.now() + 30000; let backoffMs = 100;
  for (;;) {
    try { const response = await fetch(endpoint, { signal: AbortSignal.timeout(2000) }); await response.body?.cancel(); if (response.status < 500) break; } catch { /* Owned emulator warming up. */ }
    if (Date.now() >= readyUntil) throw new Error('Owned loopback emulator did not become ready');
    await delay(backoffMs); backoffMs = Math.min(backoffMs * 2, 2000);
  }
  try { await client.send(new CreateBucketCommand({ Bucket: bucket })); } catch (error) { if (!['BucketAlreadyOwnedByYou', 'BucketAlreadyExists'].includes(error.name)) throw error; }
  server = createServer(async (req, res) => {
    try {
      const target = new URL(req.url, 'http://127.0.0.1'), chunks = []; for await (const chunk of req) chunks.push(chunk);
      const raw = Buffer.concat(chunks);
      const result = await api.handle({ method: req.method, path: target.pathname, query: Object.fromEntries(target.searchParams), headers: req.headers, body: raw.length ? JSON.parse(raw.toString('utf8')) : undefined });
      res.writeHead(result.status, result.headers ?? {}); res.end(JSON.stringify(result.body));
    } catch { res.writeHead(500); res.end('{}'); }
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); origin = `http://127.0.0.1:${server.address().port}`;
  if (benchmark) {
    const targets = await saveVideo();
    // Raw playable video must exist before ANY model admission.
    for (const target of targets) await playback(target);
    const dispatcher = createRecordingAnalysisDispatcher({ store, settings: analysisSettings, submit: async job => {
      analysisSubmits++;
      assert.equal(runJob(job).processed, true, 'Admitted actual separate model CLI succeeds');
    } });
    for (const target of targets) {
      const decision = await dispatcher.dispatch(target);
      assert.equal(decision.status, 'submitted');
      const saved = (await store.read(athleteId)).sessions[target.sessionId].devices[target.deviceId];
      const analyzed = saved.analysis;
      await writeFile(`${resolve(args['--benchmark-output'])}.view-${benchmarkViews.findIndex(view => view.target.deviceId === target.deviceId)}.partial.json`,
        JSON.stringify({ analysis: analyzed, rawDurationMs: saved.durationMs, timing: saved.timing, jobMeasurements }, null, 2));
      assert.ok(['ready', 'partial'].includes(analyzed.status));
      assert.equal(analyzed.metricVersion, 'modest2d-v2');
      assert.ok(Object.values(analyzed.metrics ?? {}).some(metric => Number.isFinite(metric?.value)));
      assert.equal(analyzed.sampling.baselineFps, 2); assert.equal(analyzed.sampling.burstFps, 10);
      assert.ok(analyzed.sampling.sampledBurstFrames > 0);
      assert.ok(analyzed.sampling.sampledBaselineFrames >= Math.floor(durationMs / 500) - 1);
      assert.ok(analyzed.sampling.lastTimestampSec >= durationMs / 1000 - 0.6);
      // ffprobe's video-stream duration may include a sub-frame/container tail
      // beyond the authoritative logical end. Honest end-limit is not a prefix cap.
      if (analyzed.sampling.truncated) {
        assert.equal(analyzed.sampling.stopReason, 'analysis_end_limit');
        assert.equal(analyzed.reason, 'analysis_end_limit');
        assert.equal(analyzed.sampling.analysisEndMs, durationMs);
        assert.ok(analyzed.sampling.lastDecodedTimestampSec > durationMs / 1000);
      } else assert.equal(analyzed.sampling.stopReason, null);
      assert.equal(analyzed.sampling.maxWallSeconds, 3595);
      Object.assign(benchmarkViews.find(view => view.target.deviceId === target.deviceId), { analysis: analyzed,
        rawDurationMs: saved.durationMs, timing: saved.timing });
      // Explicit synthetic quota exercise, NOT actual billing or measured CPU time.
      await dispatcher.finish(target, { billedWallSeconds: 0 });
    }
    for (const target of targets) await playback(target);
    await call('DELETE', `/v1/workout-recordings/${targets[0].sessionId}`);
    for (const url of playbackUrls) assert.equal((await fetch(url)).status, 404, 'Actual deleted GET is revoked');
    const cleanup = runJob({ athleteId, kind: 'cleanup' });
    assert.equal(cleanup.cleaned, true); // nextCleanupAtMs legitimately absent after PUT expiry.
    for (const job of jobMeasurements) job.resources = JSON.parse(await readFile(job.resourcePath, 'utf8'));
    const result = { storageBackedCli: true, actualApiHttp: true, benchmark: true, views,
      fixtureRepetitionOnly: true, syntheticDenseHitStressOnly: true, independentTwoCameraProof: false,
      syntheticBillingOnly: true, denseHitStepMs: denseStepMs, image: args['--image'], serviceRoot: args['--service-dir'],
      localLimits: { aggregateBytes: 4 * 1024 ** 3, chunkBytes: 8 * 1024 ** 2, chunksPerView: 8192 },
      pipelineWallSec: (performance.now() - pipelineStarted) / 1000, finalized, analysisSubmits,
      byteIdenticalPlayback: true, playableBeforeModel: true, priorPlaybackRevoked: true,
      cleanupHintPresent: cleanup.nextCleanupAtMs !== undefined, jobMeasurements,
      perView: benchmarkViews.map(({ target, ...view }) => view) };
    await writeFile(resolve(args['--benchmark-output']), JSON.stringify(result, null, 2));
    console.log(JSON.stringify({ benchmark: true, views, finalized, analysisSubmits, pipelineWallSec: result.pipelineWallSec }));
  } else {
  const first = await saveVideo(), second = await saveVideo();
  const firstPlayback = await playback(first); await playback(second);
  assert.equal((await secondStore.read('__private_recording_analysis_compute__')).analysisAdmission, undefined,
    'Actual S3 create/start preview made no reservation or ledger mutation');
  // Synthetic conservative quote reserves exactly $10. No paid provider exists.
  const settings = analysisSettings;
  let release, winner, racing = true;
  const gate = new Promise(resolve => { release = resolve; });
  const submit = async (job, metadata) => {
    analysisSubmits++; winner = job;
    assert.equal(job.kind, 'analyze'); assert.ok(Number.isSafeInteger(metadata.deadlineAtMs));
    assert.deepEqual(Object.keys(job).sort(), ['athleteId', 'deviceId', 'kind', 'schemaVersion', 'sessionId']);
    if (racing && analysisSubmits > 1) { release(); throw new Error('Duplicate concurrent provider callback'); }
    await gate;
    assert.equal(runJob(job).processed, true, 'Winner invokes actual model CLI once');
  };
  const dispatcher = createRecordingAnalysisDispatcher({ store, settings, submit });
  const otherDispatcher = createRecordingAnalysisDispatcher({ store: secondStore, settings, submit });
  const attempts = [dispatcher.dispatch(first), otherDispatcher.dispatch(second)];
  const timeout = new AbortController();
  let busy;
  try { busy = await Promise.race([...attempts, delay(15000, undefined, { signal: timeout.signal }).then(() => { throw new Error('Admission race did not resolve'); })]); }
  finally { timeout.abort(); }
  assert.equal(busy.reason, 'analysis_busy');
  const project = '__private_recording_analysis_compute__';
  const reserved = (await secondStore.read(project)).analysisAdmission;
  assert.equal(analysisSubmits, 1); assert.ok(reserved.active);
  assert.equal(Object.keys(reserved.jobs).length, 1, 'Real S3 snapshot contains one reserved job');
  assert.equal(Object.values(reserved.months).reduce((sum, value) => sum + value.reserved, 0), 10000000);
  release(); const decisions = await Promise.all(attempts);
  assert.equal(decisions.filter(value => value.status === 'submitted').length, 1);
  assert.equal(analysisSubmits, 1); racing = false;
  const analyzed = (await store.read(athleteId)).sessions[winner.sessionId].devices[winner.deviceId].analysis;
  assert.ok(['ready', 'partial'].includes(analyzed.status)); assert.equal(analyzed.metricVersion, 'modest2d-v2');
  const measurable = Object.values(analyzed.metrics ?? {}).filter(metric => Number.isFinite(metric?.value)).length;
  assert.ok(measurable > 0); assert.equal(analyzed.sampling.baselineFps, 2); assert.equal(analyzed.sampling.burstFps, 10);
  assert.ok(analyzed.sampling.sampledBurstFrames > 0); assert.ok(analyzed.sampling.sampledBaselineFrames >= Math.floor(durationMs / 500) - 1);
  assert.ok(analyzed.sampling.lastTimestampSec >= durationMs / 1000 - 0.6, 'Baseline covers end outside hit windows');
  assert.equal(analyzed.sampling.truncated, false);
  assert.equal(analyzed.sampling.maxWallSeconds, 3595, 'Trusted1h outer budget reaches actual Python inner deadline');
  // Explicit SYNTHETIC trusted billed-wall report for quota exercise; NOT measured
  // CPU/process elapsed or an assertion about actual provider billing.
  await dispatcher.finish(winner, { billedWallSeconds: 0 });
  const released = (await secondStore.read(project)).analysisAdmission;
  assert.equal(released.active, null);
  assert.equal(Object.values(released.months).reduce((sum, value) => sum + value.reserved, 0), 0);
  assert.equal(Object.values(released.months).reduce((sum, value) => sum + value.charged, 0), 0);

  // Same raw approved fixture; only the authoritative controller end is earlier.
  // Its11.8s raw tail is within the15s capture allowance, never model input knobs.
  const logicalElapsedMs = 2000;
  assert.ok(durationMs > logicalElapsedMs && durationMs - logicalElapsedMs <= 15000);
  const third = await saveVideo({ logicalElapsedMs });
  const cutoffDecision = await dispatcher.dispatch(third);
  assert.equal(cutoffDecision.status, 'submitted'); assert.equal(analysisSubmits, 2);
  const cutoffSession = (await store.read(athleteId)).sessions[third.sessionId];
  const cutoffDevice = cutoffSession.devices[third.deviceId], cutoff = cutoffDevice.analysis;
  assert.equal(cutoffSession.elapsedMs, logicalElapsedMs);
  assert.equal(cutoffDevice.durationMs, durationMs, 'Authoritative ffprobe duration preserves full raw source');
  assert.equal(cutoffDevice.timing.actualEndMs - cutoffDevice.timing.actualStartMs, durationMs);
  assert.equal(cutoff.status, 'partial'); assert.equal(cutoff.reason, 'analysis_end_limit');
  assert.equal(cutoff.metricVersion, 'modest2d-v2');
  assert.equal(cutoff.sampling.analysisEndMs, logicalElapsedMs);
  assert.equal(cutoff.sampling.maxSourceSeconds, logicalElapsedMs / 1000);
  assert.equal(cutoff.sampling.scoredHitCount, 1);
  assert.equal(cutoff.sampling.baselineFps, 2); assert.equal(cutoff.sampling.burstFps, 10);
  assert.ok(cutoff.sampling.sampledBaselineFrames > 0 && cutoff.sampling.sampledBurstFrames > 0);
  assert.ok(cutoff.sampling.sampledFrames > 0 && cutoff.sampling.sampledFrames <= cutoff.sampling.maxSourceTargetFrames);
  assert.ok(cutoff.sampling.lastTimestampSec >= 0 && cutoff.sampling.lastTimestampSec <= logicalElapsedMs / 1000,
    'CPU includes the cutoff endpoint but never infers beyond the trusted logical window');
  assert.ok(cutoff.sampling.lastDecodedTimestampSec > logicalElapsedMs / 1000, 'Decoded boundary-check frame is not inferred');
  assert.equal(cutoff.sampling.truncated, true); assert.equal(cutoff.sampling.reachedDecoderEnd, false);
  assert.equal(cutoff.sampling.stopReason, 'analysis_end_limit');
  assert.equal(cutoff.sampling.maxWallSeconds, 3595);
  await playback(third);

  // A second explicit SYNTHETIC trusted report exhausts the month. Local Docker
  // elapsed time is deliberately NOT treated as paid provider billed wall time.
  await dispatcher.finish(third, { billedWallSeconds: 1000 });
  const charged = (await secondStore.read(project)).analysisAdmission;
  assert.equal(charged.active, null);
  assert.equal(Object.values(charged.months).reduce((sum, value) => sum + value.reserved, 0), 0);
  assert.equal(Object.values(charged.months).reduce((sum, value) => sum + value.charged, 0), 10000000);
  budgetPaused = true;
  const fourth = await saveVideo();
  const refusal = await dispatcher.dispatch(fourth);
  assert.equal(refusal.reason, 'monthly_compute_budget');
  const feedback = await call('GET', `/v1/workout-recordings/${fourth.sessionId}`);
  assert.equal(feedback.cameraCount, 1); assert.equal(feedback.analysis.status, 'unavailable');
  assert.equal(feedback.analysis.reason, 'monthly_compute_budget'); assert.equal(feedback.analysis.message, 'Analysis is paused this month.');
  assert.ok(feedback.analysis.nextMonthAtMs > Date.now()); await playback(fourth);
  assert.deepEqual((await secondStore.read(project)).analysisAdmission, charged, 'Advisory preview and refused jobs do not mutate reservation/charge state');
  const list = await call('GET', '/v1/workout-recordings');
  assert.deepEqual(list.slots.map(slot => slot.id), ids.slice(-3).map(target => target.sessionId));
  assert.equal((await fetch(firstPlayback)).status, 404, 'Fourth published video replaces oldest despite monthly analysis refusal');
  assert.equal(finalized, 4); assert.equal(analysisSubmits, 2);
  assert.equal(runJob({ ...ids.at(-1), kind: 'finalize' }, ['/bin/sh', '-c', 'exec node /app/aerobeat-vendor-aws/src/recording-worker.js']).processed, false, 'Actual Batch shell command override works without ENTRYPOINT collision');
  await call('DELETE', `/v1/workout-recordings/${ids.at(-1).sessionId}`);
  assert.equal((await fetch(playbackUrls.at(-1))).status, 404);
  const cleaned = runJob({ athleteId, kind: 'cleanup' });
  assert.equal(cleaned.cleaned, true); assert.ok(cleaned.nextCleanupAtMs > Date.now());
  console.log(JSON.stringify({ storageBackedCli: true, actualApiHttp: true, finalized: 4, analysisSubmits, globalOneWinner: true, persistedS3ReservationAndCharge: true,
    syntheticBillingOnly: true, honestCutoff: true, cutoffReason: cutoff.reason, cutoffAnalysisEndMs: cutoff.sampling.analysisEndMs,
    rawSourceDurationSec: cutoffDevice.durationMs / 1000, cutoffLastTimestampSec: cutoff.sampling.lastTimestampSec,
    cutoffSampledFrames: cutoff.sampling.sampledFrames, cutoffBaselineFrames: cutoff.sampling.sampledBaselineFrames,
    cutoffBurstFrames: cutoff.sampling.sampledBurstFrames, cutoffDecodedFrames: cutoff.sampling.decodedFrames,
    monthlyFourthSavedAndPlayable: true, oldestReplaced: true, finiteMetrics: measurable, sampledFrames: analyzed.sampling.sampledFrames,
    sampledBaselineFrames: analyzed.sampling.sampledBaselineFrames, sampledBurstFrames: analyzed.sampling.sampledBurstFrames, decodedFrames: analyzed.sampling.decodedFrames,
    byteIdenticalPlayback: true, cleanupSchedulingHintRetained: true, batchCommandOverride: true }));
  }
} finally {
  for (const target of ids) await recordings.delete(athleteId, target.sessionId).catch(() => {});
  if (server) await new Promise(resolve => server.close(resolve));
  client.destroy(); secondClient.destroy();
}
