#!/usr/bin/env node
/**
 * Parent-only ONE60min/two-view AWS stress benchmark; Bead9bpmg, plan
 * 2026-12-03-recording-analysis-deployment.md. SOURCE ONLY until explicit run.
 *   AWS_PROFILE=aerobeat node ops/run-recording-cloud-benchmark.mjs --run-owned
 * Default/help: BEFORE imports/credentials/network. --self-test is offline.
 * Frozen service09a8f03 in .backend2-integration and vendor7c85f64 storage adapter
 * in .backend2-vendor-integrated; no product imports from moving canonical main.
 * Real loopback API with ONE synthetic UUID/adult/paid identity, NOT Cognito or
 * live API acceptance. Approved retained clip repeated by local stream-copy only;
 * dense hits and two identical views are stress, not physical scoring/accuracy.
 * Real S3 CAS/global monthly ledger, Batch/ECS accounting and durable Scheduler.
 * No Docker, extra model/quota cases, fake billing, provisioning or model build.
 * JSON enters a thin stdin adapter and reaches AWS CLI through anonymous seekable
 * RAM (CLI reads twice), never manifest/IDs/secrets in local argv/env/disk/logs.
 * Existing S3 SDK dependency is reused by frozen adapter.
 * Batch Command pipes only schema1 identifiers into worker stdin; no DTO/media URL.
 * Output only safe counts/coverage/provider timing/priced usage, NOT an invoice.
 */
const mode = process.argv[2];
if (!mode || mode === '--help' || mode === '-h') {
  console.log('Usage: AWS_PROFILE=aerobeat node ops/run-recording-cloud-benchmark.mjs --run-owned [--fixture PREPARED_60MIN_MP4]');
  console.log('Offline: node ops/run-recording-cloud-benchmark.mjs --self-test');
  console.log('One owned60min/two-view AWS run; real project ledger retained; no live-auth/invoice claim.');
  process.exit(0);
}
const preparedFixture = process.argv.length === 5 && mode === '--run-owned' && process.argv[3] === '--fixture' && process.argv[4].startsWith('/') ? process.argv[4] : null;
if (!['--run-owned', '--self-test'].includes(mode) || (process.argv.length !== 3 && !preparedFixture)) { console.error('Unsupported arguments'); process.exit(2); }
const { createHash, randomUUID } = await import('node:crypto');
const { execFile } = await import('node:child_process');
const { createServer } = await import('node:http');
const { once } = await import('node:events');
const { open, stat, mkdtemp, rm } = await import('node:fs/promises');
const { createReadStream } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { setTimeout: delay } = await import('node:timers/promises');
const LOGICAL_MS = 3600000, MAX_RAW_MS = 3615000, CHUNK = 8 * 1024 ** 2, AGGREGATE = 4 * 1024 ** 3;
const RATE = 28, RESERVE_SECONDS = 7200, MONTH_LIMIT = 10000000, DEADLINE_SECONDS = 5400;
const PREFIX = 'workout-recording-state/', PROJECT = '__private_recording_analysis_compute__';
const REGION = 'us-east-1', STACK = 'aerobeat-recording-analysis';
const IMAGE = '843645575621.dkr.ecr.us-east-1.amazonaws.com/aerobeat-recording-analysis@sha256:4a69974fcac6798031f10f6a6bcb47bdfd900d97c25a09e2d2bc71909126c791';
const rateSettings = { rateMicrousdPerBilledSecond: RATE, worstCaseBilledSeconds: RESERVE_SECONDS, monthlyLimitMicrousd: MONTH_LIMIT };
function requireThat(ok, code) { if (!ok) { const e = new Error(); e.name = code; throw e; } }
function strictManifest(value) {
  const kind = value?.kind, keys = kind === 'cleanup' ? ['schemaVersion', 'kind', 'athleteId'] : ['schemaVersion', 'kind', 'athleteId', 'sessionId', 'deviceId'];
  const id = v => typeof v === 'string' && v.length > 0 && v.length <= 256 && !/[\s/\\\x00-\x1f\x7f]/.test(v);
  requireThat(value?.schemaVersion === 1 && ['finalize', 'analyze', 'cleanup'].includes(kind) && Object.keys(value).length === keys.length
    && keys.every(k => Object.hasOwn(value, k)) && id(value.athleteId) && (kind === 'cleanup' || id(value.sessionId) && id(value.deviceId)), 'InvalidManifest');
  requireThat(Buffer.byteLength(JSON.stringify(value)) <= 65536, 'InvalidManifest'); return value;
}
function commandFor(value) {
  const json = JSON.stringify(strictManifest(value));
  // POSIX single-quote escaping, identifier-only input. No local process gets this
  // string in argv: it is an AWS API JSON value piped into the AWS CLI's stdin.
  return ['/bin/sh', '-c', `printf '%s' '${json.replaceAll("'", "'\\''")}' | node /app/aerobeat-vendor-aws/src/recording-worker.js`];
}
function billedSeconds(task) {
  requireThat(typeof task?.pullStartedAt === 'string' && typeof task.stoppedAt === 'string', 'MissingTrustedTiming');
  const start = Date.parse(task.pullStartedAt), stop = Date.parse(task.stoppedAt);
  requireThat(Number.isFinite(start) && Number.isFinite(stop) && stop >= start && task.lastStatus === 'STOPPED', 'MissingTrustedTiming');
  return Math.max(60, Math.ceil((stop - start) / 1000));
}
function atExpression(time) { requireThat(Number.isSafeInteger(time) && time > 0, 'InvalidSchedule'); return `at(${new Date(Math.ceil(time / 1000) * 1000).toISOString().slice(0, 19)})`; }
function validateCapacity(bytes, rawMs) {
  requireThat(Number.isSafeInteger(bytes) && bytes > 0 && bytes * 2 <= AGGREGATE && Math.ceil(bytes / CHUNK) <= 8192
    && Number.isSafeInteger(rawMs) && rawMs >= LOGICAL_MS && rawMs <= MAX_RAW_MS, 'CapacityOrRawTail');
}
function coverageFacts(analysis) {
  // Operational scalars only: never landmarks, hit arrays, measurements, IDs or URLs.
  const keys = ['baselineFps', 'burstFps', 'analysisEndMs', 'maxSourceSeconds', 'firstTimestampSec', 'lastTimestampSec',
    'maxSampleGapSec', 'sampledBaselineFrames', 'sampledBurstFrames', 'sampledFrames', 'maxSourceTargetFrames',
    'coalescedTargetFrames', 'maxSampleFrames', 'decodedFrames', 'lastDecodedTimestampSec', 'maxWallSeconds',
    'truncated', 'stopReason', 'reachedDecoderEnd'];
  return { status: analysis?.status ?? null, reason: analysis?.reason ?? null, metricVersion: analysis?.metricVersion ?? null,
    sampling: Object.fromEntries(keys.map(k => { const v = analysis?.sampling?.[k];
      return [k, ['number', 'boolean', 'string'].includes(typeof v) ? v : null]; })), validated: false };
}
function safeCoverage(analysis) {
  const s = analysis?.sampling, atEnd = value => Number.isFinite(value) && Math.abs(value - 3600) <= 1e-6;
  requireThat(['ready', 'partial'].includes(analysis?.status) && analysis.metricVersion === 'modest2d-v2' && s
    && s.baselineFps === 2 && s.burstFps === 10 && s.analysisEndMs === LOGICAL_MS && s.maxSourceSeconds === 3600
    && Number.isFinite(s.firstTimestampSec) && Math.abs(s.firstTimestampSec) <= 1e-6 && atEnd(s.lastTimestampSec)
    && Number.isFinite(s.maxSampleGapSec) && s.maxSampleGapSec >= 0
    && s.sampledBaselineFrames === 7201 && s.sampledBurstFrames === 36001 && s.sampledFrames === 36001
    && s.maxSourceTargetFrames === 36001 && s.coalescedTargetFrames === 0 && s.maxSampleFrames === 36001
    && s.maxWallSeconds === 3595, 'IncompleteLogicalCoverage');
  // The exact fixture proves all inclusive targets. Native-frame quantization is
  // not the target-grid period; report its measured gap instead of inventing100ms.
  const logicalEnd = s.stopReason === 'analysis_end_limit' && analysis.reason === 'analysis_end_limit'
    && s.lastDecodedTimestampSec > 3600 && s.reachedDecoderEnd === false;
  const fullTargetCap = s.stopReason === 'sample_limit' && analysis.reason === 'sample_limit'
    && atEnd(s.lastDecodedTimestampSec) && s.reachedDecoderEnd === false;
  requireThat(!s.truncated || logicalEnd || fullTargetCap, 'ResourcePrefixNotAccepted');
  const finiteMetrics = Object.values(analysis.metrics ?? {}).filter(v => Number.isFinite(v?.value)).length;
  requireThat(finiteMetrics > 0, 'NoMeasuredMetrics');
  return { status: analysis.status, finiteMetricCount: finiteMetrics, sampleCount: s.sampledFrames, baselineCount: s.sampledBaselineFrames,
    burstCount: s.sampledBurstFrames, decodedCount: s.decodedFrames, firstSec: s.firstTimestampSec, lastSec: s.lastTimestampSec,
    maxGapSec: s.maxSampleGapSec, truncated: s.truncated, stopReason: s.stopReason, decoderEOF: s.reachedDecoderEnd,
    targetCount: s.maxSourceTargetFrames, coalescedCount: s.coalescedTargetFrames, validated: true };
}
// cli-input-json opens input twice; Node stdin is a socket and a FIFO hits EOF.
// Keep JSON out of argv/env/disk using a seekable anonymous Linux RAM descriptor.
// exec preserves the child PID, so execute's timeout still targets the AWS CLI.
const AWS_JSON_STDIN = String.raw`import os,sys
fd=os.memfd_create("aws-cli-json",0)
os.write(fd,sys.stdin.buffer.read())
os.lseek(fd,0,0)
os.set_inheritable(fd,True)
os.execvp(sys.argv[1],[sys.argv[1],*sys.argv[2:],"--cli-input-json",f"file:///proc/self/fd/{fd}"])
`;
if (mode === '--self-test') {
  const assert = (await import('node:assert/strict')).default;
  const ids = { athleteId: 'owned-uuid', sessionId: 'session-uuid', deviceId: 'device-uuid' };
  for (const kind of ['finalize', 'analyze']) assert.equal(strictManifest({ schemaVersion: 1, kind, ...ids }).kind, kind);
  assert.equal(strictManifest({ schemaVersion: 1, kind: 'cleanup', athleteId: ids.athleteId }).kind, 'cleanup');
  for (const change of [{ schemaVersion: 2 }, { kind: 'other' }, { url: 'https://invalid' }, { deadline: 1 }, { athleteId: 'bad/id' }])
    assert.throws(() => strictManifest({ schemaVersion: 1, kind: 'analyze', ...ids, ...change }));
  assert.throws(() => strictManifest({ schemaVersion: 1, kind: 'cleanup', ...ids }));
  assert.equal(billedSeconds({ lastStatus: 'STOPPED', pullStartedAt: '2026-12-04T00:00:00Z', stoppedAt: '2026-12-04T00:00:01Z' }), 60);
  assert.equal(billedSeconds({ lastStatus: 'STOPPED', pullStartedAt: '2026-12-04T00:00:00Z', stoppedAt: '2026-12-04T00:01:00.001Z' }), 61);
  for (const task of [{}, { lastStatus: 'RUNNING', pullStartedAt: '2026-12-04T00:00:00Z', stoppedAt: '2026-12-04T00:01:00Z' }]) assert.throws(() => billedSeconds(task));
  validateCapacity(1486000000, 3600067); validateCapacity(1485703760, 3600167); assert.equal(1485703760 * 2, 2971407520);
  assert.throws(() => validateCapacity(AGGREGATE, 3600067));
  assert.throws(() => validateCapacity(1000, MAX_RAW_MS + 1));
  assert.equal(atExpression(Date.parse('2026-12-04T00:00:00.001Z')), 'at(2026-12-04T00:00:01)');
  assert.equal(RATE * RESERVE_SECONDS, 201600); assert.ok(2 * RATE * RESERVE_SECONDS < MONTH_LIMIT);
  const command = commandFor({ schemaVersion: 1, kind: 'analyze', ...ids }); assert.equal(command[0], '/bin/sh'); assert.ok(command[2].includes(' | node '));
  const complete = { status: 'partial', reason: 'analysis_end_limit', metricVersion: 'modest2d-v2', metrics: { synthetic: { value: 1 } }, sampling: {
    baselineFps: 2, burstFps: 10, analysisEndMs: LOGICAL_MS, maxSourceSeconds: 3600, firstTimestampSec: 0, lastTimestampSec: 3600,
    maxSampleGapSec: .13333333333321207, sampledBaselineFrames: 7201, sampledBurstFrames: 36001, sampledFrames: 36001, decodedFrames: 107998,
    maxSourceTargetFrames: 36001, coalescedTargetFrames: 0, maxSampleFrames: 36001,
    maxWallSeconds: 3595, truncated: true, stopReason: 'analysis_end_limit', lastDecodedTimestampSec: 3600.033, reachedDecoderEnd: false } };
  assert.equal(safeCoverage(complete).sampleCount, 36001);
  const fullCap = { ...complete, reason: 'sample_limit', sampling: { ...complete.sampling, stopReason: 'sample_limit', lastDecodedTimestampSec: 3600 } };
  assert.equal(safeCoverage(fullCap).validated, true);
  for (const patch of [{ sampledFrames: 36000 }, { sampledBaselineFrames: 7200 }, { sampledBurstFrames: 36000 },
    { maxSourceTargetFrames: 36000 }, { coalescedTargetFrames: 1 }, { lastTimestampSec: 3599.9 },
    { firstTimestampSec: null }, { maxWallSeconds: 3500 }, { maxSampleFrames: 40000 }])
    assert.throws(() => safeCoverage({ ...fullCap, sampling: { ...fullCap.sampling, ...patch } }));
  for (const stopReason of ['wall_time_limit', 'decode_frame_limit'])
    assert.throws(() => safeCoverage({ ...fullCap, reason: stopReason, sampling: { ...fullCap.sampling, stopReason } }));
  assert.throws(() => safeCoverage({ ...complete, sampling: { ...complete.sampling, stopReason: 'sample_limit' } }));
  assert.throws(() => safeCoverage({ ...fullCap, sampling: { ...fullCap.sampling, lastDecodedTimestampSec: 3599.9 } }));
  assert.throws(() => safeCoverage({ ...fullCap, metrics: {} }));
  const savedFacts = coverageFacts({ ...fullCap, scoredHitTimesMs: [123], privateUrl: 'not-for-evidence' });
  assert.equal(savedFacts.sampling.maxSampleGapSec, .13333333333321207);
  assert.equal(savedFacts.validated, false);
  assert.equal(JSON.stringify(savedFacts).includes('scoredHitTimesMs'), false);
  assert.equal(JSON.stringify(savedFacts).includes('not-for-evidence'), false);
  assert.throws(() => safeCoverage({ ...complete, sampling: { ...complete.sampling, lastTimestampSec: 359 } }));
  const probe = String.raw`import json,sys
path=sys.argv[-1][7:]
with open(path) as f: first=json.load(f)
with open(path) as f: second=json.load(f)
print(json.dumps({"readTwice":first==second,"payloadInArgv":any("private-sentinel" in a for a in sys.argv[1:])}))`;
  assert.deepEqual(schedulerInput('arn:aws:scheduler:::aws-sdk:batch:terminateJob', { jobId: 'owned', reason: 'deadline' }), { JobId: 'owned', Reason: 'deadline' });
  const cli = { jobName: 'owned', jobQueue: 'queue', jobDefinition: 'definition', retryStrategy: { attempts: 1 }, timeout: { attemptDurationSeconds: 600 },
    containerOverrides: { command: ['node', 'worker'] }, propagateTags: true, tags: { project: 'aerobeat', cost_scope: 'recording-finalize' } };
  assert.deepEqual(schedulerInput('arn:aws:scheduler:::aws-sdk:batch:submitJob', cli), { JobName: 'owned', JobQueue: 'queue', JobDefinition: 'definition',
    RetryStrategy: { Attempts: 1 }, Timeout: { AttemptDurationSeconds: 600 }, ContainerOverrides: { Command: ['node', 'worker'] }, PropagateTags: true,
    Tags: { project: 'aerobeat', cost_scope: 'recording-finalize' } });
  const ramInput = JSON.parse(await execute('python3', ['-c', AWS_JSON_STDIN, 'python3', '-c', probe], JSON.stringify({ fixture: 'private-sentinel' })));
  assert.deepEqual(ramInput, { readTwice: true, payloadInArgv: false });
  console.log(JSON.stringify({ offlineChecks: 'PASS', strictKinds: 3, trustedTiming: true, capacity: true, seekableRamInput: true, noAWS: true })); process.exit(0);
}
process.env.AWS_PROFILE ||= 'aerobeat';
let phase = 'preflight', out, store, media, dispatcher, recordings, server, origin, client, s3Commands, scratch, sessionId;
const athleteId = randomUUID(), runNonce = randomUUID().replaceAll('-', ''), jobs = [], schedules = [], disabledSchedules = new Set(), targets = [], objectKeys = new Set(), playbackUrls = [];
const evidence = { status: 'PENDING', syntheticHTTPIdentityOnly: true, liveCognitoAcceptance: false, invoiceAcceptance: false,
  repeatedApprovedFootageOnly: true, independentCameraProof: false, syntheticDenseHits: true, bytePartitionsNotEncoderSegments: true,
  views: 2, logicalDurationMs: LOGICAL_MS, limits: { aggregateBytes: AGGREGATE, chunkBytes: CHUNK, chunksPerView: 8192 },
  rateMicrousdPerBilledSecond: RATE, reservedSecondsPerModel: RESERVE_SECONDS, assertions: [], provider: [], coverage: [], cleanup: {} };
let sourceBytes, rawDurationMs, sourceHash, cleanupSequence = 0, uncertainSubmission = false;
function check(ok, label) {
  const row = evidence.assertions.find(r => r.assertion === label);
  if (row) { row.count++; row.pass = row.pass && Boolean(ok); }
  else evidence.assertions.push({ assertion: label, count: 1, pass: Boolean(ok) });
  requireThat(ok, 'AssertionFailed');
}
function cleanError(e) { return ['AssertionFailed', 'MissingTrustedTiming', 'CapacityOrRawTail', 'InvalidManifest', 'ProviderFailed', 'ProviderUncertain', 'DeadlineScheduleFailed', 'AdmissionRefused', 'IncompleteLogicalCoverage', 'ResourcePrefixNotAccepted', 'InvalidCloudConfiguration'].includes(e?.name) ? e.name : 'OperationFailed'; }
function execute(executable, argv, input, timeout = 120000, awsOperation) {
  return new Promise((resolve, reject) => {
    const child = execFile(executable, argv, { encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, AWS_PAGER: '', AWS_CLI_AUTO_PROMPT: 'off', AWS_MAX_ATTEMPTS: '1' } }, (error, stdout, stderr) => {
      if (error) {
        const safe = new Error(); safe.name = 'OperationFailed'; safe.operation = awsOperation;
        safe.awsCode = /An error occurred \((ResourceNotFoundException|AccessDeniedException|AccessDenied)\)/.exec(stderr ?? '')?.[1];
        reject(safe);
      }
      else resolve(stdout);
    });
    child.stdin.on('error', () => {}); child.stdin.end(input ?? '');
  }); // Never forward child Error/stdout/stderr on failure.
}
async function aws(service, operation, input, { allowMissing = false } = {}) {
  try {
    const text = await execute('python3', ['-c', AWS_JSON_STDIN, process.env.AWS_CLI ?? 'aws', service, operation, '--region', REGION, '--output', 'json', '--no-cli-pager'], JSON.stringify(input), 120000, `${service}:${operation}`);
    return JSON.parse(text || '{}');
  } catch (e) {
    if (allowMissing && e.awsCode === 'ResourceNotFoundException') return null;
    evidence.providerFailure = { operation: `${service}:${operation}`, status: e.awsCode ?? 'FAILED_DETAILS_WITHHELD' };
    throw e;
  }
}
function submitInput(job, name) {
  const analyze = job.kind === 'analyze';
  return { jobName: name, jobQueue: analyze ? out.AnalyzeQueue : out.FinalizeQueue, jobDefinition: analyze ? out.AnalyzeJobDefinition : out.FinalizeJobDefinition,
    retryStrategy: { attempts: 1 }, timeout: { attemptDurationSeconds: analyze ? 3900 : 600 },
    containerOverrides: { command: commandFor(job) }, propagateTags: true,
    tags: { project: 'aerobeat', component: 'recording-analysis', cost_scope: analyze ? 'recording-analysis' : 'recording-finalize' } };
}
// Scheduler universal SDK targets use PascalCase, unlike Batch CLI requests.
// Tag-map keys and identifier-only worker command remain unchanged.
function schedulerInput(targetArn, input) {
  if (targetArn.endsWith(':terminateJob')) return { JobId: input.jobId, Reason: input.reason };
  requireThat(targetArn.endsWith(':submitJob'), 'InvalidSchedule');
  return { JobName: input.jobName, JobQueue: input.jobQueue, JobDefinition: input.jobDefinition,
    RetryStrategy: { Attempts: input.retryStrategy.attempts }, Timeout: { AttemptDurationSeconds: input.timeout.attemptDurationSeconds },
    ContainerOverrides: { Command: input.containerOverrides.command }, PropagateTags: input.propagateTags, Tags: input.tags };
}
async function createSchedule(name, time, targetArn, roleArn, input, disabled = false) {
  await aws('scheduler', 'create-schedule', { Name: name, GroupName: out.ScheduleGroup, ScheduleExpression: atExpression(time), ScheduleExpressionTimezone: 'UTC',
    FlexibleTimeWindow: { Mode: 'OFF' }, ActionAfterCompletion: 'DELETE', State: disabled ? 'DISABLED' : 'ENABLED',
    Target: { Arn: targetArn, RoleArn: roleArn, Input: JSON.stringify(schedulerInput(targetArn, input)), RetryPolicy: { MaximumEventAgeInSeconds: 300, MaximumRetryAttempts: 0 } } });
  schedules.push(name);
}
async function deadline(handle) {
  handle.deadlineName = `ab-rec-deadline-${handle.id}`;
  try {
    await createSchedule(handle.deadlineName, handle.acceptedAt + DEADLINE_SECONDS * 1000, 'arn:aws:scheduler:::aws-sdk:batch:terminateJob', out.DeadlineRoleArn,
      { jobId: handle.id, reason: 'Owned recording provider deadline' });
    handle.armed = true;
  } catch {
    // Accepted job cannot remain unbounded. No resubmit/release/zero settlement.
    await aws('batch', 'terminate-job', { jobId: handle.id, reason: 'Owned recording deadline could not be armed' });
    requireThat(false, 'DeadlineScheduleFailed');
  }
}
async function submit(job, ids) {
  strictManifest(job);
  const handle = { kind: job.kind, ids, name: `ab-rec-${job.kind}-${runNonce}-${jobs.length}`, acceptedAt: Date.now(), terminal: false, settled: false };
  jobs.push(handle); // Register BEFORE the ONE uncertain provider Submit attempt.
  let response;
  try { response = await aws('batch', 'submit-job', submitInput(job, handle.name)); }
  catch {
    // Submit may have succeeded despite a lost response. NEVER Submit again.
    // Recover only this exact pre-registered name, arm/terminate a discovered job,
    // and leave admission held until terminal trusted provider reconciliation.
    uncertainSubmission = true;
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const reply = await aws('batch', 'list-jobs', { jobQueue: job.kind === 'analyze' ? out.AnalyzeQueue : out.FinalizeQueue,
          filters: [{ name: 'JOB_NAME', values: [handle.name] }] });
        const exact = (reply.jobSummaryList ?? []).filter(j => j.jobName === handle.name);
        requireThat(exact.length <= 1, 'ProviderUncertain');
        if (exact.length) {
          handle.id = exact[0].jobId; handle.acceptedAt = exact[0].createdAt;
          await deadline(handle);
          await aws('batch', 'terminate-job', { jobId: handle.id, reason: 'Owned uncertain Submit response; no resubmission' });
          uncertainSubmission = false; break;
        }
        if (attempt < 2) await delay(12000);
      }
    } catch { /* Retain unknown submission/reservation; parent must reconcile. */ }
    requireThat(false, 'ProviderUncertain');
  }
  handle.id = response.jobId;
  requireThat(typeof handle.id === 'string' && /^[a-f0-9-]{36}$/i.test(handle.id), 'ProviderUncertain');
  await deadline(handle); // FIRST off-machine action after accepted Submit.
  return handle;
}
async function taskTiming(job) {
  const arn = job.container?.taskArn ?? job.attempts?.at(-1)?.container?.taskArn;
  requireThat(typeof arn === 'string' && /^arn:aws:ecs:us-east-1:\d+:task\/[^/]+\/[^/]+$/.test(arn), 'MissingTrustedTiming');
  const cluster = arn.replace(/:task\/([^/]+)\/[^/]+$/, ':cluster/$1');
  const reply = await aws('ecs', 'describe-tasks', { cluster, tasks: [arn] });
  requireThat(!reply.failures?.length && reply.tasks?.length === 1, 'MissingTrustedTiming');
  const seconds = billedSeconds(reply.tasks[0]);
  return { billedWallSeconds: seconds, pullToStopSeconds: (Date.parse(reply.tasks[0].stoppedAt) - Date.parse(reply.tasks[0].pullStartedAt)) / 1000 };
}
async function cliResult(job) {
  requireThat(typeof job.container?.logStreamName === 'string', 'ProviderFailed');
  let value;
  for (let attempt = 0; attempt < 5; attempt++) {
    const reply = await aws('logs', 'get-log-events', { logGroupName: '/aws/batch/aerobeat-recording-analysis', logStreamName: job.container.logStreamName, startFromHead: true, limit: 100 });
    const messages = (reply.events ?? []).map(e => { try { return JSON.parse(e.message); } catch { return null; } }).filter(Boolean);
    value = messages.find(m => typeof m.processed === 'boolean' || typeof m.cleaned === 'boolean');
    if (value) break;
    if (attempt < 4) await delay(12000); // Bounded log propagation, not a job retry.
  }
  requireThat(value && Object.keys(value).every(k => ['processed', 'cleaned', 'nextCleanupAtMs'].includes(k)), 'ProviderFailed');
  if (value.nextCleanupAtMs !== undefined) requireThat(Number.isSafeInteger(value.nextCleanupAtMs) && value.nextCleanupAtMs > 0, 'ProviderFailed');
  return value; // Never print raw events/DTOs, job names, manifests or IDs.
}
async function wait(handle, { success = true } = {}) {
  let detail;
  for (;;) {
    if (handle.kind !== 'cleanup') await observeCleanup();
    const reply = await aws('batch', 'describe-jobs', { jobs: [handle.id] });
    requireThat(reply.jobs?.length === 1, 'ProviderUncertain'); detail = reply.jobs[0];
    check(detail.tags?.project === 'aerobeat', 'actual Batch JOB has project tag required by deadline role, not only propagated task tags');
    if (['SUCCEEDED', 'FAILED'].includes(detail.status)) { handle.terminal = true; break; }
    if (Date.now() > handle.acceptedAt + DEADLINE_SECONDS * 1000 + 120000 && !handle.terminationRequested) {
      await aws('batch', 'terminate-job', { jobId: handle.id, reason: 'Owned provider deadline reconciliation' }); handle.terminationRequested = true;
    }
    requireThat(Date.now() <= handle.acceptedAt + RESERVE_SECONDS * 1000, 'ProviderUncertain');
    await delay(12000);
  }
  // Terminal ends deadline need, even if billing is unavailable. No deadline delete
  // occurs while a job might still execute. ActionAfterCompletion handles firing.
  if (handle.deadlineName) {
    try { await aws('scheduler', 'delete-schedule', { Name: handle.deadlineName, GroupName: out.ScheduleGroup }); }
    catch (e) { if (e.awsCode !== 'ResourceNotFoundException') throw e; } // Fired schedules auto-delete; permission failures are NOT absence.
  }
  requireThat((detail.attempts?.length ?? 0) <= 1, 'ProviderFailed');
  const timing = await taskTiming(detail); // Missing timing leaves real reservation held.
  timing.pricedMicrousd = timing.billedWallSeconds * (handle.kind === 'analyze' ? RATE : 14);
  let overrun = false;
  if (handle.kind === 'analyze' && !handle.settled) {
    const settlement = await dispatcher.finish(handle.ids, { billedWallSeconds: timing.billedWallSeconds });
    handle.settled = settlement.status === 'finished'; timing.chargedMicrousd = settlement.chargedMicrousd; overrun = settlement.overrun === true;
  }
  evidence.provider.push({ kind: handle.kind, status: detail.status, ...timing });
  console.log(JSON.stringify({ milestone: 'provider-terminal', kind: handle.kind, status: detail.status,
    billedWallSeconds: timing.billedWallSeconds, pricedMicrousd: timing.pricedMicrousd }));
  if (handle.kind === 'analyze') check(handle.settled && !overrun, 'trusted provider billed wall settled real project reservation within quote');
  if (success) requireThat(detail.status === 'SUCCEEDED' && detail.container?.exitCode === 0, 'ProviderFailed');
  return detail.status === 'SUCCEEDED' ? cliResult(detail) : null;
}
async function scheduleCleanup(time) {
  // A just-expired hint is due now, never before the unrevocable PUT expiry.
  const name = `ab-rec-cleanup-${runNonce}-${cleanupSequence++}`;
  const spec = { name, time: Math.max(time, Date.now() + 2000), jobName: `ab-rec-sweep-${runNonce}-${cleanupSequence}` };
  await createSchedule(name, spec.time, 'arn:aws:scheduler:::aws-sdk:batch:submitJob', out.CleanupRoleArn,
    submitInput({ schemaVersion: 1, kind: 'cleanup', athleteId }, spec.jobName));
  cleanupPending.push(spec);
}
const cleanupPending = [];
async function scheduledJob(spec) {
  if (Date.now() < spec.time) return null;
  const reply = await aws('batch', 'list-jobs', { jobQueue: out.FinalizeQueue, filters: [{ name: 'JOB_NAME', values: [spec.jobName] }] });
  const exact = (reply.jobSummaryList ?? []).filter(j => j.jobName === spec.jobName);
  requireThat(exact.length <= 1, 'ProviderUncertain');
  if (!exact.length) { requireThat(Date.now() < spec.time + 600000, 'ProviderUncertain'); return null; }
  const found = exact[0];
  if (!spec.handle) {
    spec.handle = { id: found.jobId, kind: 'cleanup', acceptedAt: found.createdAt, terminal: false, settled: true };
    jobs.push(spec.handle);
    // Scheduler owns its Submit response. The driver observes every12s while
    // models run, and anchors any remaining deadline to ACTUAL provider createdAt.
    if (!['SUCCEEDED', 'FAILED'].includes(found.status)) await deadline(spec.handle);
  }
  return found;
}
async function collectCleanup(spec) {
  spec.output = await wait(spec.handle); requireThat(spec.output?.cleaned === true, 'ProviderFailed');
  if (spec.output.nextCleanupAtMs !== undefined) await scheduleCleanup(spec.output.nextCleanupAtMs);
}
async function observeCleanup() {
  for (const spec of cleanupPending) if (!spec.output) {
    const found = await scheduledJob(spec);
    if (found && ['SUCCEEDED', 'FAILED'].includes(found.status)) await collectCleanup(spec);
  }
}
async function drainCleanup() {
  while (cleanupPending.length) {
    const spec = cleanupPending.shift();
    if (spec.output) continue;
    while (!await scheduledJob(spec)) await delay(12000);
    await collectCleanup(spec);
  }
}
async function call(method, path, body) {
  const r = await fetch(origin + path, { method, headers: { authorization: 'Bearer synthetic-owned', 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = await r.json();
  check(r.status === 200 && r.headers.get('cache-control') === 'no-store', 'actual synthetic-identity HTTP recording boundary succeeded');
  check(!JSON.stringify(data).includes('scoredHitTimesMs'), 'HTTP response excludes private hit array');
  return data;
}
async function digestStream(stream) { const h = createHash('sha256'); let bytes = 0; for await (const b of stream) { h.update(b); bytes += b.length; } return { bytes, hash: h.digest('hex') }; }
async function playback(role) {
  const p = await call('GET', `/v1/workout-recordings/${sessionId}/playback?view=${role}`);
  const r = await fetch(p.url); requireThat(r.status === 200, 'ProviderFailed');
  const actual = await digestStream(r.body);
  check(actual.bytes === sourceBytes && actual.hash === sourceHash, 'actual private playback byte-identical to approved repeated source'); playbackUrls.push(p.url);
}
async function schedulerPreflight() {
  phase = 'disabled-Scheduler-and-PassRole-preflight';
  const probes = [
    { suffix: 'deadline', arn: 'arn:aws:scheduler:::aws-sdk:batch:terminateJob', role: out.DeadlineRoleArn,
      input: { jobId: randomUUID(), reason: 'DISABLED permission probe; never executed' } },
    { suffix: 'cleanup', arn: 'arn:aws:scheduler:::aws-sdk:batch:submitJob', role: out.CleanupRoleArn,
      input: submitInput({ schemaVersion: 1, kind: 'cleanup', athleteId }, `ab-rec-disabled-${runNonce}`) },
  ];
  for (const p of probes) {
    const name = `ab-rec-probe-${runNonce}-${p.suffix}`;
    disabledSchedules.add(name); // Register before possibly uncertain Create.
    await createSchedule(name, Date.now() + 86400000, p.arn, p.role, p.input, true);
    const read = await aws('scheduler', 'get-schedule', { Name: name, GroupName: out.ScheduleGroup });
    check(read.State === 'DISABLED' && read.Target?.Arn === p.arn && read.Target.RoleArn === p.role,
      'own disabled Scheduler target and PassRole configuration read back before Submit');
    await aws('scheduler', 'delete-schedule', { Name: name, GroupName: out.ScheduleGroup });
    check(await aws('scheduler', 'get-schedule', { Name: name, GroupName: out.ScheduleGroup }, { allowMissing: true }) === null,
      'own disabled Scheduler probe deleted and exact absence verified');
    disabledSchedules.delete(name);
  }
  evidence.schedulerPreflight = { disabledTargetsChecked: 2, paidSubmissions: 0 };
}
async function preflight() {
  phase = 'cloud-stack-preflight';
  const response = await aws('cloudformation', 'describe-stacks', { StackName: STACK });
  const stack = response.Stacks?.[0], tags = Object.fromEntries((stack?.Tags ?? []).map(t => [t.Key, t.Value]));
  requireThat(tags.project === 'aerobeat' && tags.component === 'recording-analysis', 'InvalidCloudConfiguration');
  out = Object.fromEntries((stack.Outputs ?? []).map(o => [o.OutputKey, o.OutputValue]));
  for (const key of ['Bucket', 'AnalyzeQueue', 'AnalyzeJobDefinition', 'FinalizeQueue', 'FinalizeJobDefinition', 'ScheduleGroup', 'DeadlineRoleArn', 'CleanupRoleArn'])
    requireThat(typeof out[key] === 'string' && out[key].length > 0, 'InvalidCloudConfiguration');
  requireThat(/^aerobeat-recordings-\d{12}$/.test(out.Bucket) && out.ScheduleGroup === STACK, 'InvalidCloudConfiguration');
  const defs = await aws('batch', 'describe-job-definitions', { jobDefinitions: [out.AnalyzeJobDefinition, out.FinalizeJobDefinition] });
  for (const [definition, analyze] of [[out.AnalyzeJobDefinition, true], [out.FinalizeJobDefinition, false]]) {
    const d = defs.jobDefinitions?.find(j => j.jobDefinitionArn === definition);
    const env = Object.fromEntries((d?.containerProperties?.environment ?? []).map(e => [e.name, e.value]));
    const resources = Object.fromEntries((d?.containerProperties?.resourceRequirements ?? []).map(r => [r.type, r.value]));
    requireThat(resources.VCPU === (analyze ? '2' : '1') && resources.MEMORY === (analyze ? '4096' : '2048')
      && d?.retryStrategy?.attempts === 1 && d.timeout?.attemptDurationSeconds === (analyze ? 3900 : 600)
      && env.BUCKET === out.Bucket && (env.AEROBEAT_RECORDING_STATE_PREFIX === undefined || env.AEROBEAT_RECORDING_STATE_PREFIX === PREFIX)
      && (!analyze || env.AEROBEAT_RECORDING_ANALYSIS_TIMEOUT_MS === '3600000')
      && d.containerProperties.image === IMAGE, 'InvalidCloudConfiguration');
  }
}
async function run() {
  await preflight();
  await schedulerPreflight(); // DISABLED only; no job or budget claim in permission probes.
  const [{ S3Client, ...commands }, { createS3WorkoutRecordingStore, createS3WorkoutRecordingMedia }, { createWorkoutRecordings }, { createRecordingAnalysisDispatcher }, { createApi }] = await Promise.all([
    import('@aws-sdk/client-s3'), import('../../.backend2-vendor-integrated/src/workout-recording-storage.js'),
    import('../../.backend2-integration/src/domain/workout-recordings.js'), import('../../.backend2-integration/src/domain/recording-analysis-dispatcher.js'), import('../../.backend2-integration/src/api/handler.js'),
  ]);
  s3Commands = commands; client = new S3Client({ region: REGION, ignoreConfiguredEndpointUrls: true });
  store = createS3WorkoutRecordingStore({ bucket: out.Bucket, client, prefix: PREFIX }); media = createS3WorkoutRecordingMedia({ bucket: out.Bucket, client });
  dispatcher = createRecordingAnalysisDispatcher({ store, settings: rateSettings, submit: (job) => submit(job, { athleteId: job.athleteId, sessionId: job.sessionId, deviceId: job.deviceId }) });
  check((await dispatcher.preview()).status === 'available', 'actual project monthly ledger admits preview (no fake budget)');
  const fresh = await store.read(athleteId);
  check(Object.keys(fresh.sessions).length === 0 && fresh.slots.length === 0 && fresh.cleanup.length === 0, 'synthetic UUID owns no preexisting recording state');
  phase = 'prepare-approved-sixty-minute-source';
  let video = preparedFixture;
  if (!video) {
    scratch = await mkdtemp(join(tmpdir(), 'aerobeat-owned-cloud-recording-'));
    const source = new URL('../../.backend2-pose-fixture/.tmp/repeated-fixture-30min.mp4', import.meta.url); video = join(scratch, 'owned-sixty-minute.mp4');
    await execute('ffmpeg', ['-v', 'error', '-nostdin', '-stream_loop', '1', '-i', source.pathname, '-t', '3600', '-map', '0:v:0', '-an', '-c', 'copy', video], '', 600000);
  }
  // Supplied approved60min fixture is READ ONLY: never remux/trim/delete its raw tail.
  const probe = JSON.parse(await execute('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', video], '', 120000));
  requireThat(probe.streams?.length > 0 && probe.streams.every(s => s.codec_type === 'video'), 'CapacityOrRawTail');
  sourceBytes = (await stat(video)).size; rawDurationMs = Math.ceil(Number(probe.format.duration) * 1000); validateCapacity(sourceBytes, rawDurationMs);
  sourceHash = (await digestStream(createReadStream(video))).hash;
  const finalizers = [];
  recordings = createWorkoutRecordings({ store, media, previewAnalysis: () => dispatcher.preview(), settings: { all: async () => ({
    'recordings.maxSessionBytes': AGGREGATE, 'recordings.maxChunkBytes': CHUNK, 'recordings.maxChunks': 8192, 'recordings.maxDurationMs': LOGICAL_MS,
  }) }, enqueueFinalization: async ids => { finalizers.push(await submit({ schemaVersion: 1, kind: 'finalize', ...ids })); } });
  const api = createApi({ recordings, resolveIdentity: async t => t === 'synthetic-owned' ? { subject: athleteId, tier: 'paid', verified: true } : null,
    tiers: { getTier: async () => 'paid' }, friends: { get: async () => ({ ageBand: 'adult' }) } });
  server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1'), parts = []; for await (const c of req) parts.push(c);
      const raw = Buffer.concat(parts), result = await api.handle({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body: raw.length ? JSON.parse(raw.toString()) : undefined });
      res.writeHead(result.status, result.headers ?? {}); res.end(JSON.stringify(result.body));
    } catch { res.writeHead(500); res.end('{}'); }
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); origin = `http://127.0.0.1:${server.address().port}`;
  const created = await call('POST', '/v1/workout-recordings/sessions', { requestId: randomUUID() }); sessionId = created.sessionId;
  check(created.limits.maxSessionBytes === AGGREGATE && created.limits.maxChunkBytes === CHUNK && created.limits.maxChunks === 8192 && created.limits.maxDurationMs === LOGICAL_MS, 'actual API freezes chosen production capacity');
  const base = `/v1/workout-recordings/sessions/${sessionId}`;
  for (const role of ['front', 'side']) targets.push({ athleteId, sessionId, role, deviceId: (await call('POST', `${base}/devices`, { role, consentVersion: 1, ready: true })).deviceId });
  const player = (await call('POST', `${base}/devices`, { role: 'player', consentVersion: 1, ready: true })).deviceId;
  const start = await call('POST', `${base}/start`, { requestId: randomUUID(), deviceId: player, playlistId: 'synthetic-owned-workout', fullPlaylist: true, queue: [{}] });
  await call('POST', `${base}/end`, { requestId: randomUUID(), deviceId: player, reason: 'complete', elapsedMs: LOGICAL_MS,
    scoredHitTimesMs: Array.from({ length: 36001 }, (_, i) => i * 100), markers: [{ type: 'end', atMs: start.startAtMs + LOGICAL_MS }] });
  // Keep REAL server/media time: never fast-forward signed-PUT cleanup TTLs.
  const manifests = [];
  phase = 'real-HTTP-and-private-S3-ingest';
  for (const target of targets) {
    const chunks = [], file = await open(video, 'r');
    try {
      for (let offset = 0, index = 0; offset < sourceBytes; offset += CHUNK, index++) {
        const part = Buffer.alloc(Math.min(CHUNK, sourceBytes - offset));
        const read = await file.read(part, 0, part.length, offset); requireThat(read.bytesRead === part.length, 'CapacityOrRawTail');
        const elapsedMs = Math.floor(offset * rawDurationMs / sourceBytes), key = `workout-recordings/${sessionId}/${target.deviceId}/${index}`; objectKeys.add(key);
        const declared = await call('POST', `${base}/devices/${target.deviceId}/chunks`, { index, byteSize: part.length, mimeType: 'video/mp4', elapsedMs });
        const uploaded = await fetch(declared.uploadUrl, { method: 'PUT', headers: { 'content-type': 'video/mp4', 'content-length': String(part.length) }, body: part });
        await uploaded.body?.cancel(); requireThat(uploaded.ok, 'ProviderFailed');
        chunks.push({ index, objectRef: declared.objectRef, byteSize: part.length, elapsedMs });
      }
    } finally { await file.close(); }
    objectKeys.add(`workout-recordings/${sessionId}/${target.deviceId}/video`);
    manifests.push({ target, body: { chunks, mimeType: 'video/mp4', elapsedMs: rawDurationMs, actualStartMs: start.startAtMs,
      actualEndMs: start.startAtMs + rawDurationMs, clockUncertaintyMs: 25, pauses: [] } });
  }
  // Both full raw streams exist before either request dispatches. Each callback
  // returns accepted real Batch consumption, not a fake queued analysis result.
  for (const m of manifests) await call('POST', `${base}/devices/${m.target.deviceId}/finalize`, m.body);
  check(finalizers.length === 2, 'only two real cheap finalization submissions');
  phase = 'real-finalizers';
  for (const handle of finalizers) {
    const output = await wait(handle); check(output?.processed === true, 'actual nonmodel finalizer processed private media');
    if (output.nextCleanupAtMs !== undefined) await scheduleCleanup(output.nextCleanupAtMs);
  }
  for (const target of targets) await playback(target.role);
  phase = 'two-sequential-real-models';
  for (const target of targets) {
    const ids = { athleteId, sessionId, deviceId: target.deviceId }, before = jobs.length;
    const decision = await dispatcher.dispatch(ids); requireThat(decision.status === 'submitted', 'AdmissionRefused');
    const handle = jobs.at(-1); check(jobs.length === before + 1 && handle.kind === 'analyze' && handle.armed, 'one admitted Submit attempt with durable provider deadline');
    const output = await wait(handle); check(output?.processed === true, 'actual separate model job processed finalized private media');
    const saved = (await store.read(athleteId)).sessions[sessionId].devices[target.deviceId];
    const observed = { ...coverageFacts(saved.analysis), rawProbeDurationMs: saved.durationMs };
    evidence.coverage.push(observed); // Keep safe facts even if a later assertion fails and cleanup removes the DTO.
    check(saved.durationMs >= LOGICAL_MS && saved.durationMs <= MAX_RAW_MS && saved.timing.actualEndMs - saved.timing.actualStartMs === rawDurationMs, 'raw probe/timing retained honestly within fifteen-second tail');
    Object.assign(observed, safeCoverage(saved.analysis));
  }
  phase = 'post-model-playback-and-scheduled-cleanup';
  for (const target of targets) await playback(target.role);
  await drainCleanup();
  await call('DELETE', `/v1/workout-recordings/${sessionId}`);
  for (const url of playbackUrls) { const response = await fetch(url); await response.body?.cancel(); check([403, 404].includes(response.status), 'deleted private playback no longer serves bytes'); }
  evidence.aggregateBytes = sourceBytes * 2; evidence.chunksPerView = Math.ceil(sourceBytes / CHUNK);
  const ledger = (await store.read(PROJECT)).analysisAdmission;
  check(ledger?.active === null && Object.values(ledger.jobs).filter(j => j.status === 'finished').length >= 2, 'real project ledger settled and retained, not reset');
  evidence.projectMonths = Object.values(ledger.months).map(m => ({ chargedMicrousd: m.charged, reservedMicrousd: m.reserved }));
}
async function cleanup() {
  for (const Name of disabledSchedules) {
    await aws('scheduler', 'delete-schedule', { Name, GroupName: out.ScheduleGroup }, { allowMissing: true });
    check(await aws('scheduler', 'get-schedule', { Name, GroupName: out.ScheduleGroup }, { allowMissing: true }) === null,
      'partially created own disabled permission probe absent');
  }
  // On failure, terminate accepted own jobs and wait for trustworthy terminal
  // completion. Unknown Submit never frees admission or destroys in-use media.
  for (const handle of jobs.filter(j => !j.terminal && j.id)) {
    try { await aws('batch', 'terminate-job', { jobId: handle.id, reason: 'Owned benchmark cleanup after failure' }); await wait(handle, { success: false }); }
    catch { evidence.cleanup.providerReconciliation = 'RETAINED_FAIL_CLOSED'; }
  }
  if (uncertainSubmission || jobs.some(j => !j.terminal)) { evidence.cleanup.ownedState = 'RETAINED_PROVIDER_UNCERTAIN'; return; }
  if (recordings) {
    // Recover a lost create/finalize HTTP response within ONLY our fresh UUID.
    const own = await store.read(athleteId);
    for (const session of Object.values(own.sessions)) for (const device of Object.values(session.devices ?? {})) {
      for (const chunk of Object.values(device.chunks ?? {})) objectKeys.add(chunk.key);
      if (device.videoKey) objectKeys.add(device.videoKey);
    }
    await recordings.forget(athleteId);
    const output = await wait(await submit({ schemaVersion: 1, kind: 'cleanup', athleteId }));
    check(output?.cleaned === true, 'actual final cleanup Batch command completed');
    if (output.nextCleanupAtMs !== undefined) await scheduleCleanup(output.nextCleanupAtMs);
    await drainCleanup();
    check((await store.read(athleteId)).cleanup.length === 0, 'owned late-PUT cleanup intents drained by actual cleanup');
    for (const Key of objectKeys) {
      try { await client.send(new s3Commands.HeadObjectCommand({ Bucket: out.Bucket, Key })); requireThat(false, 'ProviderFailed'); }
      catch (e) { if (e.$metadata?.httpStatusCode !== 404) throw e; }
    }
    const ownKey = PREFIX + createHash('sha256').update(athleteId).digest('hex') + '.json';
    await client.send(new s3Commands.DeleteObjectCommand({ Bucket: out.Bucket, Key: ownKey }));
    try { await client.send(new s3Commands.HeadObjectCommand({ Bucket: out.Bucket, Key: ownKey })); requireThat(false, 'ProviderFailed'); }
    catch (e) { if (e.$metadata?.httpStatusCode !== 404) throw e; }
    evidence.cleanup.ownedObjects = 'ABSENT'; evidence.cleanup.ownedSnapshot = 'ABSENT'; evidence.cleanup.projectLedger = 'RETAINED';
  }
}
try { await run(); evidence.status = 'PASS'; }
catch (e) { evidence.status = 'FAIL'; evidence.failure = { phase, errorClass: cleanError(e), ...(e.operation ? { operation: e.operation } : {}) }; }
finally {
  try { await cleanup(); } catch (e) { evidence.status = 'FAIL'; evidence.cleanup.errorClass = cleanError(e); }
  if (evidence.cleanup.providerReconciliation || evidence.cleanup.ownedState) evidence.status = 'FAIL';
  if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  client?.destroy(); if (scratch) await rm(scratch, { recursive: true, force: true });
  console.log(JSON.stringify(evidence, null, 2)); process.exitCode = evidence.status === 'PASS' ? 0 : 1;
}
