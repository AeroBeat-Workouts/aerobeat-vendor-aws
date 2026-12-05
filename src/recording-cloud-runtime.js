// Production composition only: the service owns recording state and compute accounting.
import { createHash, randomUUID } from 'node:crypto';
import { S3Client } from '@aws-sdk/client-s3';
import { BatchClient, SubmitJobCommand, DescribeJobsCommand, ListJobsCommand, TerminateJobCommand } from '@aws-sdk/client-batch';
import { ECSClient, DescribeTasksCommand } from '@aws-sdk/client-ecs';
import { SchedulerClient, CreateScheduleCommand } from '@aws-sdk/client-scheduler';
import { createWorkoutRecordings } from '../../aerobeat-bsgen-service/src/domain/workout-recordings.js';
import { createRecordingAnalysisDispatcher } from '../../aerobeat-bsgen-service/src/domain/recording-analysis-dispatcher.js';
import { recordingAnalysisJobKey } from '../../aerobeat-bsgen-service/src/domain/recording-analysis-admission.js';
import { createS3WorkoutRecordingStore, createS3WorkoutRecordingMedia } from './workout-recording-storage.js';

const PROJECT = '__private_recording_analysis_compute__';
const CAPS = { maxSessionBytes: 4 * 1024 ** 3, maxChunkBytes: 8 * 1024 ** 2, maxChunks: 8192, maxDurationMs: 3600000 };
const PRICING = { rateMicrousdPerBilledSecond: 28, worstCaseBilledSeconds: 7200, monthlyLimitMicrousd: 10000000 };
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const identifier = value => typeof value === 'string' && value.length > 0 && value.length <= 256 && !/[\s/\\\x00-\x1f\x7f]/.test(value);
function manifest(kind, ids) {
  const value = { schemaVersion: 1, kind, athleteId: ids.athleteId,
    ...(kind === 'cleanup' ? {} : { sessionId: ids.sessionId, deviceId: ids.deviceId }) };
  if (!['finalize', 'analyze', 'cleanup'].includes(kind) || !Object.entries(value).every(([key, v]) => ['schemaVersion', 'kind'].includes(key) || identifier(v))) throw new Error('Invalid recording identifiers');
  return value;
}
function workerCommand(job) {
  return ['/bin/sh', '-c', `printf '%s' '${JSON.stringify(job).replaceAll("'", "'\\''")}' | node /app/aerobeat-vendor-aws/src/recording-worker.js`];
}

export async function createRecordingCloudRuntime({ settings, env = process.env, clients = {}, now = Date.now }) {
  for (const key of ['BUCKET', 'ANALYZE_QUEUE_ARN', 'ANALYZE_JOB_DEFINITION_ARN', 'FINALIZE_QUEUE_ARN', 'FINALIZE_JOB_DEFINITION_ARN', 'SCHEDULE_GROUP', 'DEADLINE_ROLE_ARN', 'CLEANUP_ROLE_ARN']) {
    if (typeof env[`RECORDINGS_${key}`] !== 'string' || !env[`RECORDINGS_${key}`]) throw new Error(`Missing RECORDINGS_${key}`);
  }
  const config = { region: env.AWS_REGION, ignoreConfiguredEndpointUrls: true, maxAttempts: 1 };
  const s3 = clients.s3 ?? new S3Client(config);
  const batch = clients.batch ?? new BatchClient(config);
  const ecs = clients.ecs ?? new ECSClient(config);
  const scheduler = clients.scheduler ?? new SchedulerClient(config);
  const store = createS3WorkoutRecordingStore({ bucket: env.RECORDINGS_BUCKET, client: s3, prefix: env.RECORDINGS_STATE_PREFIX ?? 'workout-recording-state/' });
  const media = createS3WorkoutRecordingMedia({ bucket: env.RECORDINGS_BUCKET, client: s3, signer: clients.signer, now });
  const capacitySettings = { ...settings, async all() {
    const values = { ...(await settings?.all?.() ?? {}) };
    // v1 production uses the approved whole-playlist profile, advertised through
    // flat settings and frozen per session. The domain supports generic smaller
    // limits, but those are not production knobs for this fixed profile.
    for (const [key, value] of Object.entries(CAPS)) values[`recordings.${key}`] = value;
    return values;
  } };
  function submitInput(job, name) {
    const analyze = job.kind === 'analyze';
    return { jobName: name,
      jobQueue: env[analyze ? 'RECORDINGS_ANALYZE_QUEUE_ARN' : 'RECORDINGS_FINALIZE_QUEUE_ARN'],
      jobDefinition: env[analyze ? 'RECORDINGS_ANALYZE_JOB_DEFINITION_ARN' : 'RECORDINGS_FINALIZE_JOB_DEFINITION_ARN'],
      parameters: Object.fromEntries(Object.entries(job).filter(([key]) => key !== 'schemaVersion')),
      retryStrategy: { attempts: 1 }, timeout: { attemptDurationSeconds: analyze ? 3900 : 600 },
      containerOverrides: { command: workerCommand(job) }, propagateTags: true,
      tags: { project: 'aerobeat', component: 'recording-analysis', cost_scope: analyze ? 'recording-analysis' : 'recording-finalize' } };
  }
  function ownJob(job, ids) {
    const expected = submitInput(ids, job.jobName);
    const container = job.container, analyze = ids.kind === 'analyze';
    const cpu = container?.resourceRequirements?.find(value => value.type === 'VCPU')?.value ?? container?.vcpus;
    const memory = container?.resourceRequirements?.find(value => value.type === 'MEMORY')?.value ?? container?.memory;
    return job.jobQueue === expected.jobQueue && job.jobDefinition === expected.jobDefinition &&
      Object.entries(expected.tags).every(([key, value]) => job.tags?.[key] === value) &&
      Number(cpu) === (analyze ? 2 : 1) && Number(memory) === (analyze ? 4096 : 2048) &&
      JSON.stringify(container?.command) === JSON.stringify(expected.containerOverrides.command) && job.retryStrategy?.attempts === 1;
  }
  async function armDeadline(jobId, acceptedAt) {
    try {
      await schedule(`ab-rec-deadline-${jobId}`, acceptedAt + 5400000, 'terminateJob', env.RECORDINGS_DEADLINE_ROLE_ARN,
        { JobId: jobId, Reason: 'Recording end-to-end deadline' });
    } catch (error) {
      await batch.send(new TerminateJobCommand({ jobId, reason: 'Recording deadline could not be armed' }));
      throw error;
    }
  }
  async function schedule(name, time, arn, role, input) {
    try {
      await scheduler.send(new CreateScheduleCommand({ Name: name, GroupName: env.RECORDINGS_SCHEDULE_GROUP,
        ScheduleExpression: `at(${new Date(Math.ceil(time / 1000) * 1000).toISOString().slice(0, 19)})`, ScheduleExpressionTimezone: 'UTC',
        FlexibleTimeWindow: { Mode: 'OFF' }, ActionAfterCompletion: 'DELETE',
        Target: { Arn: `arn:aws:scheduler:::aws-sdk:batch:${arn}`, RoleArn: role, Input: JSON.stringify(input),
          RetryPolicy: { MaximumEventAgeInSeconds: 300, MaximumRetryAttempts: 0 } } }));
    } catch (error) { if (error.name !== 'ConflictException') throw error; }
  }
  async function cleanupDue(athleteId) {
    const state = await store.read(athleteId);
    const earliest = now() + 1000;
    const times = state.cleanup.map(key => {
      const timing = state.cleanupTiming?.[key];
      return Math.max(timing?.retryAfter ?? 0, timing?.putExpiresAt ?? 0, earliest);
    });
    // Abandoned uploads produce no terminal/user event. Arm their persisted expiry
    // even before any cleanup intent exists. Sweep discards them, then retains and
    // reschedules any chunk whose issued PUT capability can still arrive late.
    for (const session of Object.values(state.sessions)) {
      if (!session.deleted && !session.replaced && !session.committed && Number.isSafeInteger(session.expiresAt)) {
        times.push(Math.max(earliest, session.expiresAt + 1000));
      }
    }
    if (!times.length) return;
    const due = Math.min(...times);
    const job = manifest('cleanup', { athleteId });
    const name = `ab-rec-clean-${hash([athleteId, due]).slice(0, 40)}`;
    const input = submitInput(job, name);
    // Universal Scheduler SDK targets require PascalCase (Batch itself uses camelCase).
    await schedule(name, due, 'submitJob', env.RECORDINGS_CLEANUP_ROLE_ARN, {
      JobName: input.jobName, JobQueue: input.jobQueue, JobDefinition: input.jobDefinition,
      Parameters: input.parameters, RetryStrategy: { Attempts: 1 }, Timeout: { AttemptDurationSeconds: 600 },
      ContainerOverrides: { Command: input.containerOverrides.command }, PropagateTags: true, Tags: input.tags,
    });
  }
  const dispatcher = createRecordingAnalysisDispatcher({ store, settings: PRICING, now,
    async submit(job, metadata) {
      const name = `ab-rec-analyze-${randomUUID()}`;
      await store.transact(PROJECT, state => { state.analysisAdmission.jobs[metadata.jobKey].providerName = name; });
      const acceptedAt = now();
      let response;
      try {
        response = await batch.send(new SubmitJobCommand(submitInput(job, name)));
        if (!identifier(response.jobId)) throw new Error('Unknown Batch acceptance');
      } catch (error) {
        // One bounded discovery, never a second Submit and never a zero settlement.
        // If the acceptance is not visible yet, the persisted name still allows a
        // later trusted terminal event to reconcile it; admission stays held.
        try {
          const found = await batch.send(new ListJobsCommand({ jobQueue: env.RECORDINGS_ANALYZE_QUEUE_ARN,
            filters: [{ name: 'JOB_NAME', values: [name] }] }));
          const exact = (found.jobSummaryList ?? []).filter(item => item.jobName === name);
          if (exact.length === 1 && identifier(exact[0].jobId)) {
            const described = await batch.send(new DescribeJobsCommand({ jobs: [exact[0].jobId] }));
            const known = described.jobs?.find(item => item.jobId === exact[0].jobId && item.jobName === name);
            if (known && ownJob(known, job)) {
              await armDeadline(known.jobId, acceptedAt);
              await batch.send(new TerminateJobCommand({ jobId: known.jobId, reason: 'Uncertain recording Submit response; no resubmission' }));
            }
          }
        } catch { /* Keep reservation and identifiers for trusted reconciliation. */ }
        throw error;
      }
      await armDeadline(response.jobId, acceptedAt);
      await store.transact(PROJECT, state => { state.analysisAdmission.jobs[metadata.jobKey].providerId = response.jobId; });
    } });
  async function drain() {
    const pending = (await store.read(PROJECT)).recordingCloudPending ?? {};
    for (const [key, ids] of Object.entries(pending)) {
      const decision = await dispatcher.dispatch(ids);
      if (decision.reason === 'analysis_busy') continue;
      await store.transact(PROJECT, state => { if (state.recordingCloudPending) delete state.recordingCloudPending[key]; });
    }
  }
  async function enqueueFinalization(ids) {
    const job = manifest('finalize', ids), name = `ab-rec-finalize-${randomUUID()}`;
    const claimed = await store.transact(ids.athleteId, state => {
      const s = state.sessions[ids.sessionId], d = s?.devices?.[ids.deviceId];
      if (!s || s.deleted || s.replaced || !d || d.removed || !d.pendingFinalization || d.cloudFinalization) return false;
      d.cloudFinalization = { name }; return true;
    });
    if (!claimed) return; // Even an uncertain Submit is never blindly resubmitted.
    const response = await batch.send(new SubmitJobCommand(submitInput(job, name)));
    if (!identifier(response.jobId)) throw new Error('Unknown Batch acceptance');
    await store.transact(ids.athleteId, state => {
      const d = state.sessions[ids.sessionId]?.devices?.[ids.deviceId];
      if (d?.cloudFinalization?.name === name) d.cloudFinalization.id = response.jobId;
    });
  }
  async function removePending(athleteId, sessionId) {
    const pending = (await store.read(PROJECT)).recordingCloudPending;
    if (!Object.values(pending ?? {}).some(ids => ids.athleteId === athleteId && (!sessionId || ids.sessionId === sessionId))) return;
    await store.transact(PROJECT, state => {
      for (const [key, ids] of Object.entries(state.recordingCloudPending ?? {})) {
        if (ids.athleteId === athleteId && (!sessionId || ids.sessionId === sessionId)) delete state.recordingCloudPending[key];
      }
    });
  }
  const controller = createWorkoutRecordings({ store, media, settings: capacitySettings, enqueueFinalization, previewAnalysis: dispatcher.preview, now });
  // Existing controller methods may clean media too. Always persist any late-PUT retry,
  // including delete/forget with no model active; no worker stdout/log receipt is needed.
  const recordings = Object.fromEntries(Object.entries(controller).map(([name, fn]) => [name, async (...args) => {
    try { return await fn(...args); }
    finally {
      if (name === 'forget' || name === 'delete') await removePending(args[0], name === 'delete' ? args[1] : undefined);
      if (name !== 'limits' && typeof args[0] === 'string') await cleanupDue(args[0]);
    }
  }]));
  async function handleEvent(event) {
    if (event?.source !== 'aws.batch' || event['detail-type'] !== 'Batch Job State Change' ||
        !['SUCCEEDED', 'FAILED'].includes(event.detail?.status) || !identifier(event.detail?.jobId)) return { handled: false };
    const { jobs = [] } = await batch.send(new DescribeJobsCommand({ jobs: [event.detail.jobId] }));
    const job = jobs.find(value => value.jobId === event.detail.jobId);
    if (!job || !['SUCCEEDED', 'FAILED'].includes(job.status)) return { handled: false };
    const p = job.parameters ?? {}, kind = p.kind;
    if (!['finalize', 'analyze', 'cleanup'].includes(kind)) return { handled: false };
    let ids;
    try { ids = manifest(kind, p); } catch { return { handled: false }; }
    if (!ownJob(job, ids)) return { handled: false };
    if (kind === 'analyze') {
      const key = recordingAnalysisJobKey(ids);
      const admission = (await store.read(PROJECT)).analysisAdmission?.jobs?.[key];
      if (!admission || admission.providerName !== job.jobName || (admission.providerId && admission.providerId !== job.jobId)) return { handled: false };
      const taskArn = job.container?.taskArn ?? job.attempts?.at(-1)?.container?.taskArn;
      // Long ECS task ARNs identify their cluster. Never query the default cluster.
      const match = /^(arn:[^:]+:ecs:[^:]+:[^:]+:)task\/([^/]+)\/[^/]+$/.exec(taskArn ?? '');
      if (!match) return { handled: true, held: 'missing_trusted_timing' };
      const reply = await ecs.send(new DescribeTasksCommand({ cluster: `${match[1]}cluster/${match[2]}`, tasks: [taskArn] }));
      const task = reply.tasks?.find(value => value.taskArn === taskArn);
      if ((task?.cpu !== undefined && Number(task.cpu) !== 2048) || (task?.memory !== undefined && Number(task.memory) !== 4096)) return { handled: true, held: 'unexpected_resources' };
      const start = task?.pullStartedAt instanceof Date ? task.pullStartedAt.getTime() : NaN;
      const stop = task?.stoppedAt instanceof Date ? task.stoppedAt.getTime() : NaN;
      if (task?.lastStatus !== 'STOPPED' || !Number.isFinite(start) || !Number.isFinite(stop) || stop < start || job.attempts?.length > 1) return { handled: true, held: 'missing_trusted_timing' };
      await dispatcher.finish(ids, { billedWallSeconds: Math.max(60, Math.ceil((stop - start) / 1000)) });
      if (job.status === 'FAILED') {
        const existing = (await store.read(ids.athleteId)).sessions[ids.sessionId];
        // Financial settlement is independent. Do not even open a write transaction
        // for absent/erased recording state in response to a late provider event.
        if (existing && !existing.deleted && !existing.replaced && existing.devices?.[ids.deviceId]) await store.transact(ids.athleteId, state => {
          const session = state.sessions[ids.sessionId], view = session?.devices?.[ids.deviceId];
          if (!session || session.deleted || session.replaced || !view || view.removed || view.analysisCompleted) return;
          delete view.analysisProcessingId;
          view.analysis = { status: 'unavailable', reason: 'analysis_worker_failed', observations: [], pointer: null };
        });
      }
    } else if (kind === 'finalize') {
      const state = await store.read(ids.athleteId), s = state.sessions[ids.sessionId], d = s?.devices?.[ids.deviceId];
      if (!s || s.deleted || s.replaced || !d || d.removed) { await cleanupDue(ids.athleteId); return { handled: true }; }
      if (d.cloudFinalization?.name !== job.jobName || (d.cloudFinalization.id && d.cloudFinalization.id !== job.jobId)) return { handled: false };
      if (d.finalized && !d.analysisCompleted) await store.transact(PROJECT, state => {
        state.recordingCloudPending ??= {};
        state.recordingCloudPending[recordingAnalysisJobKey(ids)] = { athleteId: ids.athleteId, sessionId: ids.sessionId, deviceId: ids.deviceId };
      });
    }
    await cleanupDue(ids.athleteId);
    await drain();
    return { handled: true };
  }
  return { recordings, handleEvent, settings: capacitySettings };
}
