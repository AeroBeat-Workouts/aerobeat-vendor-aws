// SOURCE fixtures: actual recording controller, processor, dispatcher, admission and
// conditional S3 adapter with injected SDK transports. No installed cloud claim.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { suite, test } from '../scripts/run-tests.js';
import { createRecordingCloudRuntime } from '../src/recording-cloud-runtime.js';
import { createS3WorkoutRecordingStore } from '../src/workout-recording-storage.js';
import { createWorkoutRecordingProcessor } from '../../aerobeat-bsgen-service/src/domain/workout-recording-processor.js';

suite('Production recording cloud runtime (offline SDK/domain fixtures)');
const PROJECT = '__private_recording_analysis_compute__';
const env = { RECORDINGS_BUCKET: 'private-recordings', BUCKET: 'not-the-recording-bucket',
  RECORDINGS_ANALYZE_QUEUE_ARN: 'arn:aws:batch:us-east-1:123:job-queue/analyze',
  RECORDINGS_ANALYZE_JOB_DEFINITION_ARN: 'arn:aws:batch:us-east-1:123:job-definition/analyze:1',
  RECORDINGS_FINALIZE_QUEUE_ARN: 'arn:aws:batch:us-east-1:123:job-queue/finalize',
  RECORDINGS_FINALIZE_JOB_DEFINITION_ARN: 'arn:aws:batch:us-east-1:123:job-definition/finalize:1',
  RECORDINGS_SCHEDULE_GROUP: 'recording', RECORDINGS_DEADLINE_ROLE_ARN: 'deadline-role', RECORDINGS_CLEANUP_ROLE_ARN: 'cleanup-role' };
async function fixture(flatSettings = { 'recordings.maxSessionBytes': 99 * 1024 ** 3, 'recordings.maxChunks': 99999 }) {
  let time = Date.parse('2026-12-04T20:00:00Z'), revision = 0;
  const objects = new Map(), jobs = [], calls = [], schedules = [], tasks = new Map();
  const controls = { unknownSubmit: false, scheduleFailure: false, discoveryVisible: true, casConflicts: 0, conflictPendingOnce: false };
  const s3 = { async send(command) {
    const x = command.input; assert.equal(x.Bucket, env.RECORDINGS_BUCKET);
    switch (command.constructor.name) {
      case 'GetObjectCommand': {
        const value = objects.get(x.Key);
        if (!value) throw Object.assign(Error('absent'), { name: 'NoSuchKey' });
        return { Body: value.bytes, ETag: value.etag };
      }
      case 'PutObjectCommand': {
        const old = objects.get(x.Key);
        if (controls.conflictPendingOnce && JSON.parse(Buffer.from(x.Body)).recordingCloudPending) {
          controls.conflictPendingOnce = false;
          const concurrent = old ? JSON.parse(old.bytes) : { sessions: {}, slots: [], requests: {}, cleanup: [] };
          concurrent.casConcurrentMarker = true;
          objects.set(x.Key, { bytes: Buffer.from(JSON.stringify(concurrent)), etag: `"${++revision}"` });
        }
        if ((x.IfNoneMatch === '*' && objects.has(x.Key)) || (x.IfMatch && objects.get(x.Key)?.etag !== x.IfMatch)) {
          controls.casConflicts++; throw Object.assign(Error('conflict'), { name: 'PreconditionFailed' });
        }
        objects.set(x.Key, { bytes: Buffer.from(x.Body), etag: `"${++revision}"` }); return {};
      }
      case 'DeleteObjectCommand': objects.delete(x.Key); return {};
      default: throw Error('Unexpected S3 operation');
    }
  } };
  const batch = { async send(command) {
    const x = command.input; calls.push(command);
    if (command.constructor.name === 'DescribeJobsCommand') return { jobs: jobs.filter(j => x.jobs.includes(j.jobId)) };
    if (command.constructor.name === 'ListJobsCommand') return { jobSummaryList: controls.discoveryVisible ? jobs.filter(j => j.jobName === x.filters[0].values[0]) : [] };
    if (command.constructor.name === 'TerminateJobCommand') return {};
    assert.equal(command.constructor.name, 'SubmitJobCommand');
    assert.equal(x.retryStrategy.attempts, 1);
    const analyze = x.parameters.kind === 'analyze';
    const job = { ...structuredClone(x), jobId: `job-${jobs.length}`, status: 'SUBMITTED', container: { ...x.containerOverrides,
      resourceRequirements: [{ type: 'VCPU', value: analyze ? '2' : '1' }, { type: 'MEMORY', value: analyze ? '4096' : '2048' }] } };
    jobs.push(job);
    if (controls.unknownSubmit && x.parameters.kind === 'analyze') throw Error('Lost acceptance response');
    return { jobId: job.jobId };
  } };
  const runtimeOptions = { env, now: () => time,
    settings: { all: async () => ({ ...flatSettings }), get: async key => flatSettings[key] },
    clients: { s3, batch, signer: async (_client, command) => `https://synthetic.invalid/${command.input.Key}`,
      scheduler: { async send(command) { if (controls.scheduleFailure && command.input.Target.Arn.endsWith(':terminateJob')) throw Error('schedule failure'); schedules.push(command.input); return {}; } },
      ecs: { async send(command) { calls.push(command); return { tasks: tasks.has(command.input.tasks[0]) ? [tasks.get(command.input.tasks[0])] : [] }; } } } };
  let runtime = await createRecordingCloudRuntime(runtimeOptions);
  const store = createS3WorkoutRecordingStore({ bucket: env.RECORDINGS_BUCKET, client: s3 });
  // Media assembly/model are fixture results; orchestration/state transitions are real.
  const processor = createWorkoutRecordingProcessor({ store, now: () => time,
    media: { presignGet() {}, presignPut() {}, async assemble() { return { byteSize: 12, durationMs: 1000 }; },
      async revoke(key) { objects.delete(key); }, async delete(key) { objects.delete(key); } },
    analyzer: { async analyze() { return { status: 'ready', metricVersion: 'fixture', observations: [] }; } },
    withLocalVideo: async (_key, use) => use('/synthetic-no-media-read') });
  async function capture(athleteId = 'owner', roles = ['front']) {
    const r = runtime.recordings;
    const session = await r.create(athleteId, 'paid', { requestId: `create-${revision}` });
    const player = await r.register(athleteId, 'paid', session.sessionId, { role: 'player', ready: true, consentVersion: 1 });
    const views = [];
    for (const role of roles) views.push(await r.register(athleteId, 'paid', session.sessionId, { role, ready: true, consentVersion: 1 }));
    const started = await r.start(athleteId, 'paid', session.sessionId, { requestId: 'start', deviceId: player.deviceId, fullPlaylist: true, playlistId: 'playlist', queue: ['song'] });
    time = started.startAtMs + 1000;
    await r.end(athleteId, session.sessionId, { requestId: 'end', deviceId: player.deviceId, reason: 'complete', elapsedMs: 1000, scoredHitTimesMs: [] });
    for (const view of views) {
      const chunk = await r.declare(athleteId, session.sessionId, view.deviceId, { index: 0, byteSize: 12, mimeType: 'video/webm', elapsedMs: 1000 });
      const body = { chunks: [{ index: 0, objectRef: chunk.objectRef, byteSize: 12, elapsedMs: 1000 }],
        mimeType: 'video/webm', elapsedMs: 1000, actualStartMs: started.startAtMs, actualEndMs: time, clockUncertaintyMs: 0, pauses: [] };
      await r.finalize(athleteId, session.sessionId, view.deviceId, body);
      await r.finalize(athleteId, session.sessionId, view.deviceId, body);
    }
    return { athleteId, sessionId: session.sessionId, views };
  }
  async function terminal(job, { process = true, timing = true, failed = false, wallMs = 60001, cpu = '2048', memory = '4096' } = {}) {
    if (process) await processor.process({ ...job.parameters });
    job.status = failed ? 'FAILED' : 'SUCCEEDED';
    if (job.parameters.kind === 'analyze') {
      const taskArn = `arn:aws:ecs:us-east-1:123:task/recording-cluster/${job.jobId}`;
      job.container.taskArn = taskArn; job.attempts = [{ container: { taskArn } }];
      if (timing) tasks.set(taskArn, { taskArn, lastStatus: 'STOPPED', cpu, memory, pullStartedAt: new Date(time), stoppedAt: new Date(time + wallMs) });
    }
    return runtime.handleEvent({ source: 'aws.batch', 'detail-type': 'Batch Job State Change', detail: { jobId: job.jobId, status: job.status, billedWallSeconds: 0 } });
  }
  return { ...runtime, store, capture, terminal, jobs, calls, schedules, controls, objects, tasks, processor,
    restart: async () => { runtime = await createRecordingCloudRuntime(runtimeOptions); return runtime; },
    advance: ms => { time += ms; }, now: () => time };
}

// Generic trusted lower settings remain supported by the domain, not by the
// approved v1 production profile, which advertises the chosen whole-playlist limits.
test('fixed production profile ignores missing, invalid, smaller and larger generic settings', async () => {
  const maxima = { maxSessionBytes: 4 * 1024 ** 3, maxChunkBytes: 8 * 1024 ** 2, maxChunks: 8192, maxDurationMs: 3600000 };
  const flat = values => Object.fromEntries(Object.entries(values).map(([key, value]) => [`recordings.${key}`, value]));
  for (const values of [{}, ...[0, -1, 1.5, '100', null, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1].map(value => flat(Object.fromEntries(Object.keys(maxima).map(key => [key, value])))), flat(Object.fromEntries(Object.entries(maxima).map(([key, value]) => [key, value * 2])))]) {
    const f = await fixture(values), caps = await f.recordings.limits();
    for (const [key, maximum] of Object.entries(maxima)) assert.equal(caps[key], maximum, key);
  }
  const smaller = { maxSessionBytes: 777777777, maxChunkBytes: 1234567, maxChunks: 2048, maxDurationMs: 900000 };
  const values = flat(smaller), f = await fixture(values);
  const created = await f.recordings.create('capacity-owner', 'paid', { requestId: 'smaller' });
  for (const [key, value] of Object.entries(maxima)) assert.equal(created.limits[key], value, 'generic lower settings cannot replace the production profile');
  Object.assign(values, flat(Object.fromEntries(Object.entries(maxima).map(([key, value]) => [key, value * 2]))));
  const frozen = (await f.recordings.get('capacity-owner', created.sessionId)).limits;
  for (const [key, value] of Object.entries(maxima)) assert.equal(frozen[key], value, 'existing session retains its chosen production capacity');
  const current = await f.recordings.limits();
  for (const [key, value] of Object.entries(maxima)) assert.equal(current[key], value);
});

test('shared flat settings advertise the fixed profile and preserve existing methods', async () => {
  const f = await fixture({ 'recordings.maxSessionBytes': 777777777, unrelated: 'kept' });
  const flat = await f.settings.all();
  assert.equal(flat['recordings.maxSessionBytes'], 4 * 1024 ** 3);
  assert.equal(flat['recordings.maxChunkBytes'], 8 * 1024 ** 2);
  assert.equal(flat['recordings.maxChunks'], 8192);
  assert.equal(flat['recordings.maxDurationMs'], 3600000);
  assert.equal(flat.unrelated, 'kept');
  assert.equal(await f.settings.get('unrelated'), 'kept');
});

test('abandoned uploads schedule persisted expiry before any cleanup intent or later user call', async () => {
  const f = await fixture(), r = f.recordings;
  const created = await r.create('abandoned', 'paid', { requestId: 'abandoned' });
  const player = await r.register('abandoned', 'paid', created.sessionId, { role: 'player', ready: true, consentVersion: 1 });
  const camera = await r.register('abandoned', 'paid', created.sessionId, { role: 'front', ready: true, consentVersion: 1 });
  const started = await r.start('abandoned', 'paid', created.sessionId, { requestId: 'start', deviceId: player.deviceId, fullPlaylist: true, playlistId: 'playlist', queue: ['song'] });
  f.advance(started.startAtMs - f.now() + 1000);
  await r.declare('abandoned', created.sessionId, camera.deviceId, { index: 0, byteSize: 12, mimeType: 'video/webm', elapsedMs: 1000 });
  const state = await f.store.read('abandoned');
  assert.deepEqual(state.cleanup, []);
  const due = state.sessions[created.sessionId].expiresAt + 1000;
  const scheduled = f.schedules.find(s => Date.parse(s.ScheduleExpression.slice(3, -1) + 'Z') === due);
  assert.ok(scheduled, 'no further user/terminal event is required to arm expiry');
  assert.equal(JSON.parse(scheduled.Target.Input).Parameters.kind, 'cleanup');
  assert.equal(f.jobs.length, 0, 'arming an expiry does not launch a model or idle worker');
  f.advance(due - f.now());
  await f.processor.process({ kind: 'cleanup', athleteId: 'abandoned' });
  assert.equal((await f.store.read('abandoned')).sessions[created.sessionId].deleted, true);
});

test('actual Batch and ECS resource sizes are checked before fixed-price settlement', async () => {
  const f = await fixture(); await f.capture();
  const cheap = f.jobs[0];
  cheap.container.resourceRequirements[0].value = '2';
  assert.deepEqual(await f.terminal(cheap), { handled: false });
  assert.equal(f.jobs.length, 1, 'wrong-size finalizer cannot dispatch a model');
  cheap.container.resourceRequirements[0].value = '1';
  await f.terminal(cheap, { process: false });
  const model = f.jobs[1];
  model.container.resourceRequirements[1].value = '8192';
  assert.deepEqual(await f.terminal(model, { process: false }), { handled: false });
  model.container.resourceRequirements[1].value = '4096';
  assert.deepEqual(await f.terminal(model, { process: false, memory: '8192' }), { handled: true, held: 'unexpected_resources' });
  const held = (await f.store.read(PROJECT)).analysisAdmission;
  assert.equal(held.months['2026-12'].charged, 0);
  assert.equal(held.months['2026-12'].reserved, 7200 * 28);
  await f.terminal(model, { process: false });
  assert.equal((await f.store.read(PROJECT)).analysisAdmission.months['2026-12'].charged, 61 * 28);
});

test('bounded capacity, cheap finalize, paired views progress one model at a time and settle once from ECS', async () => {
  const f = await fixture(), capture = await f.capture('owner', ['front', 'side']);
  assert.deepEqual(await f.recordings.limits(), { ...(await f.recordings.limits()), maxSessionBytes: 4 * 1024 ** 3, maxChunkBytes: 8 * 1024 ** 2, maxChunks: 8192, maxDurationMs: 3600000 });
  assert.equal(f.jobs.length, 2, 'repeated HTTP finalization does not resubmit');
  await f.terminal(f.jobs[0]);
  assert.equal(f.jobs[2].parameters.kind, 'analyze');
  await f.terminal(f.jobs[1]);
  assert.equal(f.jobs.length, 3, 'second view held behind global-one');
  const deadline = f.schedules.find(s => s.Target.Arn.endsWith(':terminateJob'));
  assert.equal(Date.parse(deadline.ScheduleExpression.slice(3, -1) + 'Z'), f.now() + 5400000);
  assert.deepEqual(JSON.parse(deadline.Target.Input), { JobId: f.jobs[2].jobId, Reason: 'Recording end-to-end deadline' });
  await f.terminal(f.jobs[2]);
  assert.equal(f.jobs.length, 4, 'terminal settlement advances persisted second view');
  assert.equal(f.jobs[3].parameters.deviceId, capture.views[1].deviceId);
  await f.terminal(f.jobs[2], { process: false });
  assert.equal(f.jobs.length, 4);
  await f.terminal(f.jobs[3]);
  const ledger = (await f.store.read(PROJECT)).analysisAdmission;
  assert.equal(ledger.months['2026-12'].charged, 2 * 61 * 28); assert.equal(ledger.months['2026-12'].reserved, 0);
  assert.equal(ledger.active, null);
  assert.ok(f.calls.find(c => c.constructor.name === 'DescribeTasksCommand').input.cluster.endsWith(':cluster/recording-cluster'));
  assert.ok((await f.recordings.playback('owner', capture.sessionId, 'front')).url);
});

test('pending identifiers survive CAS replay and cold factory restart without duplicate models or charges', async () => {
  const f = await fixture(); await f.capture('first'); await f.terminal(f.jobs[0]);
  await f.capture('second'); await f.capture('third');
  f.controls.conflictPendingOnce = true;
  await Promise.all([f.terminal(f.jobs[2]), f.terminal(f.jobs[3])]);
  const state = await f.store.read(PROJECT);
  assert.ok(f.controls.casConflicts > 0, 'actual conditional S3 callback replay exercised');
  assert.equal(state.casConcurrentMarker, true, 'concurrent snapshot field survives retry');
  assert.deepEqual(Object.values(state.recordingCloudPending).map(ids => ids.athleteId).sort(), ['second', 'third']);
  assert.equal(f.jobs.filter(job => job.parameters.kind === 'analyze').length, 1);
  await f.restart();
  await f.terminal(f.jobs[1]);
  assert.equal(f.jobs.length, 5, 'new factory advances persisted pending IDs');
  await Promise.all([f.terminal(f.jobs[1], { process: false }), f.terminal(f.jobs[1], { process: false })]);
  assert.equal(f.jobs.length, 5, 'concurrent duplicate completion cannot submit another model');
  await f.terminal(f.jobs[4]); await f.terminal(f.jobs[5]);
  const completed = await f.store.read(PROJECT);
  assert.deepEqual(completed.recordingCloudPending, {});
  assert.equal(completed.analysisAdmission.months['2026-12'].charged, 3 * 61 * 28);
  assert.equal(f.schedules.filter(s => s.Target.Arn.endsWith(':terminateJob')).length, 3, 'CAS retry contains no Scheduler effects');
});

test('forget and delete remove actor pending IDs immediately while retaining financial history', async () => {
  const f = await fixture(); await f.capture('first'); await f.terminal(f.jobs[0]);
  const forgotten = await f.capture('forgotten'); await f.terminal(f.jobs[2]);
  const deleted = await f.capture('deleted'); await f.terminal(f.jobs[3]);
  assert.equal(Object.keys((await f.store.read(PROJECT)).recordingCloudPending).length, 2);
  await f.recordings.forget('forgotten');
  assert.deepEqual(Object.values((await f.store.read(PROJECT)).recordingCloudPending).map(ids => ids.athleteId), ['deleted']);
  await f.recordings.delete('deleted', deleted.sessionId);
  assert.deepEqual((await f.store.read(PROJECT)).recordingCloudPending, {});
  await f.terminal(f.jobs[2], { process: false }); await f.terminal(f.jobs[3], { process: false });
  assert.deepEqual((await f.store.read(PROJECT)).recordingCloudPending, {}, 'late terminal does not restore actor identifiers');
  await f.terminal(f.jobs[1]);
  assert.equal(f.jobs.length, 4, 'neither erased actor is modeled');
  assert.equal((await f.store.read('forgotten')).sessions[forgotten.sessionId].deleted, true);
  assert.equal((await f.store.read(PROJECT)).analysisAdmission.months['2026-12'].charged, 61 * 28);
});

test('terminal progression drops stale replaced, deleted, removed and media-unavailable views', async () => {
  const f = await fixture(); await f.capture('first'); await f.terminal(f.jobs[0]);
  const pending = [];
  for (const condition of ['replaced', 'deleted', 'removed', 'missingVideo']) {
    const capture = await f.capture(condition), job = f.jobs.at(-1);
    await f.terminal(job); pending.push({ condition, capture });
  }
  for (const { condition, capture } of pending) {
    await f.store.transact(condition, state => {
      const session = state.sessions[capture.sessionId], view = session.devices[capture.views[0].deviceId];
      if (condition === 'replaced' || condition === 'deleted') session[condition] = true;
      else if (condition === 'removed') view.removed = true;
      else delete view.videoKey;
    });
  }
  assert.equal(Object.keys((await f.store.read(PROJECT)).recordingCloudPending).length, 4);
  await f.restart(); await f.terminal(f.jobs[1]);
  assert.deepEqual((await f.store.read(PROJECT)).recordingCloudPending, {});
  assert.equal(f.jobs.filter(job => job.parameters.kind === 'analyze').length, 1);
});

test('late failed terminal settles finance without recreating an absent actor snapshot', async () => {
  const f = await fixture(); await f.capture('erased'); await f.terminal(f.jobs[0]);
  await f.recordings.forget('erased');
  const key = `workout-recording-state/${createHash('sha256').update('erased').digest('hex')}.json`;
  f.objects.delete(key);
  await f.terminal(f.jobs[1], { process: false, failed: true });
  assert.equal(f.objects.has(key), false);
  assert.equal((await f.store.read(PROJECT)).analysisAdmission.months['2026-12'].charged, 61 * 28);
  assert.equal((await f.store.read(PROJECT)).analysisAdmission.active, null);
});

test('actual ECS billed wall has a sixty-second floor independent of event duration', async () => {
  const f = await fixture(); await f.capture(); await f.terminal(f.jobs[0]);
  await f.terminal(f.jobs[1], { wallMs: 1 });
  assert.equal((await f.store.read(PROJECT)).analysisAdmission.months['2026-12'].charged, 60 * 28);
});

test('monthly denial keeps saved video playback and durable three-slot replacement', async () => {
  const f = await fixture();
  await f.store.transact(PROJECT, state => { state.analysisAdmission = { months: { '2026-12': { charged: 9900000, reserved: 0 } }, jobs: {}, active: null, overrun: false }; });
  const captures = [];
  for (let i = 0; i < 4; i++) {
    captures.push(await f.capture());
    const job = f.jobs.at(-1); await f.terminal(job);
    assert.equal(f.jobs.filter(j => j.parameters.kind === 'analyze').length, 0);
    assert.ok((await f.recordings.playback('owner', captures[i].sessionId, 'front')).url);
  }
  assert.equal((await f.recordings.list('owner')).slots.length, 3);
  await assert.rejects(f.recordings.playback('owner', captures[0].sessionId, 'front'));
  assert.equal((await f.recordings.get('owner', captures[3].sessionId)).analysis.reason, 'monthly_compute_budget');
  assert.equal((await f.store.read(PROJECT)).analysisAdmission.months['2026-12'].charged, 9900000);
});

test('unknown Submit is attempted once, holds admission, and trusted terminal can reconcile it', async () => {
  const f = await fixture(); f.controls.unknownSubmit = true;
  await f.capture(); await f.terminal(f.jobs[0]);
  const model = f.jobs[1];
  assert.equal(Object.values((await f.store.read(PROJECT)).analysisAdmission.jobs)[0].status, 'held');
  assert.equal(f.calls.filter(c => c.constructor.name === 'ListJobsCommand').length, 1);
  assert.equal(f.calls.find(c => c.constructor.name === 'TerminateJobCommand').input.jobId, model.jobId);
  assert.ok(f.schedules.find(s => s.Target.Arn.endsWith(':terminateJob')));
  await f.terminal(f.jobs[0], { process: false }); assert.equal(f.jobs.length, 2);
  await f.terminal(model);
  assert.equal((await f.store.read(PROJECT)).analysisAdmission.active, null);
});

test('invisible uncertain acceptance is not retried or zero-settled', async () => {
  const f = await fixture(); f.controls.unknownSubmit = true; f.controls.discoveryVisible = false;
  await f.capture(); await f.terminal(f.jobs[0]);
  await f.terminal(f.jobs[0], { process: false });
  assert.equal(f.jobs.length, 2);
  assert.equal(f.calls.filter(c => c.constructor.name === 'ListJobsCommand').length, 1);
  assert.equal(f.calls.filter(c => c.constructor.name === 'TerminateJobCommand').length, 0);
  const ledger = (await f.store.read(PROJECT)).analysisAdmission;
  assert.equal(ledger.months['2026-12'].reserved, 7200 * 28); assert.equal(ledger.months['2026-12'].charged, 0);
  assert.ok(ledger.active);
});

test('failed provider model clears only its existing processing state after trusted settlement', async () => {
  const f = await fixture(), capture = await f.capture(); await f.terminal(f.jobs[0]);
  await f.store.transact('owner', state => { state.sessions[capture.sessionId].devices[capture.views[0].deviceId].analysisProcessingId = 'crashed-claim'; });
  await f.terminal(f.jobs[1], { process: false, failed: true });
  const state = await f.store.read('owner'), view = state.sessions[capture.sessionId].devices[capture.views[0].deviceId];
  assert.equal(view.analysisProcessingId, undefined); assert.equal(view.analysis.reason, 'analysis_worker_failed');
  assert.ok((await f.recordings.playback('owner', capture.sessionId, 'front')).url);
  assert.equal((await f.store.read(PROJECT)).analysisAdmission.months['2026-12'].charged, 61 * 28);
});

test('missing actual timing holds; unknown/wrong-resource/client events never settle', async () => {
  const f = await fixture(); await f.capture(); await f.terminal(f.jobs[0]);
  const model = f.jobs[1];
  assert.deepEqual(await f.terminal(model, { timing: false }), { handled: true, held: 'missing_trusted_timing' });
  assert.ok((await f.store.read(PROJECT)).analysisAdmission.active);
  const taskArn = model.container.taskArn;
  f.tasks.set(taskArn, { taskArn, lastStatus: 'STOPPED', pullStartedAt: new Date(f.now()).toISOString(), stoppedAt: new Date(f.now() + 60001).toISOString() });
  assert.deepEqual(await f.terminal(model, { process: false, timing: false }), { handled: true, held: 'missing_trusted_timing' }, 'CLI timestamp strings are not actual SDK Date evidence');
  assert.deepEqual(await f.handleEvent({ source: 'client', detail: { jobId: model.jobId, status: 'SUCCEEDED', billedWallSeconds: 0 } }), { handled: false });
  const queue = model.jobQueue; model.jobQueue = 'foreign';
  assert.deepEqual(await f.terminal(model, { process: false }), { handled: false }); model.jobQueue = queue;
  const name = model.jobName; model.jobName = 'foreign';
  assert.deepEqual(await f.terminal(model, { process: false }), { handled: false }); model.jobName = name;
  const definition = model.jobDefinition; model.jobDefinition = 'foreign-definition';
  assert.deepEqual(await f.terminal(model, { process: false }), { handled: false }); model.jobDefinition = definition;
  model.tags.project = 'foreign';
  assert.deepEqual(await f.terminal(model, { process: false }), { handled: false }); model.tags.project = 'aerobeat';
  assert.deepEqual(await f.handleEvent({ source: 'aws.batch', 'detail-type': 'Batch Job State Change', detail: { jobId: 'unknown-job', status: 'SUCCEEDED' } }), { handled: false });
  assert.ok((await f.store.read(PROJECT)).analysisAdmission.active);
  await f.terminal(model, { process: false });
  assert.equal((await f.store.read(PROJECT)).analysisAdmission.months['2026-12'].charged, 61 * 28);
});

test('deadline creation failure terminates known accepted job but retains reservation', async () => {
  const f = await fixture(); await f.capture(); f.controls.scheduleFailure = true;
  await f.terminal(f.jobs[0]); // Dispatcher converts a failed submission/deadline to held admission.
  const terminated = f.calls.find(c => c.constructor.name === 'TerminateJobCommand');
  assert.equal(terminated.input.jobId, f.jobs[1].jobId);
  assert.equal((await f.store.read(PROJECT)).analysisAdmission.months['2026-12'].reserved, 7200 * 28);
});

test('late PUT cleanup and forget are durable without a model; late terminal cannot restore erased media', async () => {
  const f = await fixture(), capture = await f.capture();
  await f.recordings.forget('owner');
  const cleanup = f.schedules.filter(s => s.Target.Arn.endsWith(':submitJob')).sort((a, b) => a.ScheduleExpression.localeCompare(b.ScheduleExpression))[0];
  assert.ok(cleanup);
  const input = JSON.parse(cleanup.Target.Input);
  assert.equal(input.Parameters.kind, 'cleanup'); assert.equal(input.Parameters.athleteId, 'owner');
  assert.equal(input.RetryStrategy.Attempts, 1); assert.equal(input.JobQueue, env.RECORDINGS_FINALIZE_QUEUE_ARN);
  assert.ok(Date.parse(cleanup.ScheduleExpression.slice(3, -1) + 'Z') >= f.now() + 301000);
  const state = await f.store.read('owner'), key = state.cleanup[0];
  f.objects.set(key, { bytes: Buffer.from('late put'), etag: 'late' });
  f.advance(302000);
  const cleanupJob = { jobId: 'scheduled-cleanup', jobName: input.JobName, jobQueue: input.JobQueue, jobDefinition: input.JobDefinition,
    parameters: input.Parameters, retryStrategy: { attempts: input.RetryStrategy.Attempts }, tags: input.Tags, container: { command: input.ContainerOverrides.Command, resourceRequirements: [{ type: 'VCPU', value: '1' }, { type: 'MEMORY', value: '2048' }] } };
  f.jobs.push(cleanupJob);
  assert.deepEqual(await f.terminal(cleanupJob), { handled: true });
  assert.equal(f.objects.has(key), false); assert.deepEqual((await f.store.read('owner')).cleanup, []);
  await f.terminal(f.jobs[0]);
  assert.equal(f.jobs.length, 2); assert.equal((await f.recordings.list('owner')).slots.length, 0);
  assert.equal((await f.store.read('owner')).sessions[capture.sessionId].deleted, true);
});

test('deletion during accepted model preserves separate financial settlement and advances another athlete', async () => {
  const f = await fixture(); await f.capture('owner'); await f.terminal(f.jobs[0]);
  await f.capture('other'); await f.terminal(f.jobs[2]);
  assert.equal(f.jobs.length, 3);
  await f.recordings.forget('owner'); await f.terminal(f.jobs[1]);
  assert.equal(f.jobs.length, 4); assert.equal(f.jobs[3].parameters.athleteId, 'other');
  assert.equal((await f.recordings.list('owner')).slots.length, 0);
  assert.equal((await f.store.read(PROJECT)).analysisAdmission.months['2026-12'].charged, 61 * 28);
});
