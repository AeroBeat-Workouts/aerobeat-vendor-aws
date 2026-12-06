#!/usr/bin/env node
// PREPARED ONLY. Execute only after the parent's exact installed-ready receipt.
// Node 22; credentials, Cognito passwords/JWTs and signed URLs stay in this process.
// No deployment, settings changes, manual worker/consumer invocation or ledger writes.
// Four 2-second non-person videos exercise three slots and replacement. Each may
// automatically launch ONE admitted analysis; existing $10/global-one guards apply.
// Usage (after GO): AWS_PROFILE=aerobeat AEROBEAT_RECORDINGS_INSTALLED_READY='<approved CodeSha256>'
//   node ops/recording-worker/smoke-installed-api.mjs --run --out .tmp/recordings-installed-api.json
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify, isDeepStrictEqual } from 'node:util';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const SHA = '1wSV+I93nXOQa+LTsABuei9mYlo+GSRDAC1/buu4ECg=';
const API = 'https://api.aerobeat-workouts.com';
const POOL = 'us-east-1_5vfqfRKzQ', REGION = 'us-east-1';
const PROJECT = '__private_recording_analysis_compute__';
const BASE = '/v1/workout-recordings';
const argv = process.argv.slice(2), outAt = argv.indexOf('--out');
if (!argv.includes('--run') || process.env.AEROBEAT_RECORDINGS_INSTALLED_READY !== SHA ||
    argv.some((v, i) => !['--run', '--out'].includes(v) && i !== outAt + 1) ||
    (outAt >= 0 && !argv[outAt + 1])) {
  console.error('Not run: require parent GO, --run and exact AEROBEAT_RECORDINGS_INSTALLED_READY CodeSha256.');
  process.exit(2);
}
assert.equal(Number(process.versions.node.split('.')[0]), 22, 'Node22 required');
process.env.AWS_PROFILE = 'aerobeat'; process.env.AWS_REGION = REGION;
const out = resolve(outAt >= 0 ? argv[outAt + 1] : '.tmp/recordings-installed-api.json');
const run = `recording-api-${Date.now()}-${randomBytes(6).toString('hex')}`;
const began = Date.now(), actors = [], sessions = new Set(), jobs = new Map();
const proof = { level: 'installed', screenshots: 'N/A: API only; browser acceptance separate',
  expectedCodeSha256: SHA, run, checks: [], actors: [], sessions: [], jobs: [], cleanup: {}, status: 'running' };
let stage = 'local-video', scratch, store, env, beforeLedger, flagsBefore, doc, cognito, batch, s3, athletes;
let C, D, B, S, singleClientId, stopping = false, cleaning = false;
// Graceful interruption keeps finally/owned reconciliation alive. Do not SIGKILL.
process.on('SIGINT', () => { stopping = true; });
process.on('SIGTERM', () => { stopping = true; });
const check = name => { proof.checks.push(name); };
const hash = v => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const jobKey = (a, id, device) => hash([a.id, id, device]);
const sp = id => `${BASE}/sessions/${id}`;
const dp = (id, device) => `${sp(id)}/devices/${device}`;
const terminal = status => ['SUCCEEDED', 'FAILED'].includes(status);
// Do not serialize Error objects/messages: SDK/fetch/assert diagnostics may contain secrets.
function failure(where, error) {
  return { stage: where, status: 'failed',
    errorType: /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(error?.name ?? '') ? error.name : 'operation_failed',
    ...(error?.safeHttp ? { http: error.safeHttp } : {}) };
}
async function until(label, fn, maxMs = 900000) {
  const stop = Date.now() + maxMs;
  do {
    if (stopping && !cleaning) throw new Error('Graceful interruption');
    const value = await fn(); if (value) return value; await delay(4000);
  } while (Date.now() < stop);
  throw Object.assign(new Error(label), { name: 'TimeoutError' });
}
async function call(method, path, actor, body, expected = 200) {
  if (stopping && !cleaning) throw new Error('Graceful interruption');
  const response = await fetch(API + path, { method, redirect: 'error',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${actor.token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(25000) });
  // Raw responses (including playback/PUT capabilities) never reach output or errors.
  const safeHttp = { method, path, status: response.status, expected };
  if (response.status !== expected) {
    await response.body?.cancel();
    throw Object.assign(new Error('API status'), { name: 'ApiStatusError', safeHttp });
  }
  try { return await response.json(); }
  catch (error) { error.safeHttp = safeHttp; throw error; }
}
async function get(table, key) {
  return (await doc.send(new D.GetCommand({ TableName: table, Key: key, ConsistentRead: true }))).Item;
}
async function query(table, name, value) {
  let cursor, rows = [];
  do {
    const r = await doc.send(new D.QueryCommand({ TableName: table, ConsistentRead: true,
      KeyConditionExpression: '#p=:p', ExpressionAttributeNames: { '#p': name },
      ExpressionAttributeValues: { ':p': value }, ExclusiveStartKey: cursor }));
    rows.push(...(r.Items ?? [])); cursor = r.LastEvaluatedKey;
  } while (cursor);
  return rows;
}
async function flags() {
  const v = (await get('aerobeat-meta', { pk: 'settings' }))?.values ?? {};
  return { email: v['notify.email.enabled'] ?? false, sms: v['notify.sms.enabled'] ?? false };
}
async function make(kind) {
  const a = { kind, email: `e2e-${run}-${kind}@aerobeat-workouts.com` }; actors.push(a);
  stage = `owned-${kind}-AdminCreateUser`;
  const created = await cognito.send(new C.AdminCreateUserCommand({ UserPoolId: POOL, Username: a.email,
    MessageAction: 'SUPPRESS', UserAttributes: [{ Name: 'email', Value: a.email }, { Name: 'email_verified', Value: 'true' }] }));
  a.created = true; a.sub = created.User.Attributes.find(x => x.Name === 'sub')?.Value;
  const password = `Qa-${randomBytes(24).toString('hex')}9a!`;
  stage = `owned-${kind}-AdminSetUserPassword`;
  await cognito.send(new C.AdminSetUserPasswordCommand({ UserPoolId: POOL, Username: a.email, Password: password, Permanent: true }));
  stage = `owned-${kind}-InitiateAuth`;
  const auth = await cognito.send(new C.InitiateAuthCommand({ ClientId: singleClientId,
    AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: a.email, PASSWORD: password } }));
  a.token = auth.AuthenticationResult?.IdToken; assert.ok(a.token, 'genuine ID token required');
  stage = `owned-${kind}-AdminGetUser`;
  const current = await cognito.send(new C.AdminGetUserCommand({ UserPoolId: POOL, Username: a.email }));
  const attrs = Object.fromEntries(current.UserAttributes.map(x => [x.Name, x.Value]));
  assert.ok(current.Enabled && a.sub && attrs.sub === a.sub && attrs.email === a.email && attrs.email_verified === 'true');
  // Do not trust decoded claims as authentication. Cognito supplies the token and
  // the installed API verifies it; the uncached provider check remains enabled.
  assert.equal(await get('aerobeat-athletes', { athleteId: `ident#cognito:${a.sub}` }), undefined);
  assert.equal(await get('aerobeat-athletes', { athleteId: `email#${a.email}` }), undefined);
  stage = `owned-${kind}-GET-me-bootstrap`;
  const me = await call('GET', '/v1/me', a); a.id = me.athleteId;
  const row = await athletes.get(a.id);
  assert.ok(row && row.email === a.email && me.email === a.email && row.athleteId === a.id &&
    row.identities?.includes(`cognito:${a.sub}`) && row.tier === 'free' && Date.parse(row.createdAt) >= began - 1000);
  for (const link of [`ident#cognito:${a.sub}`, `email#${a.email}`]) {
    assert.equal((await get('aerobeat-athletes', { athleteId: link }))?.target, a.id);
  }
  // Test entitlement only, on this newly created, triple-checked owned row.
  await athletes.setTier(a.id, 'paid');
  const age = await call('PUT', '/v1/me/age', a, { month: 1, year: 1988 });
  assert.equal(age.band, 'adult');
  const paid = await call('GET', '/v1/me', a);
  assert.ok(paid.athleteId === a.id && paid.email === a.email && paid.tier === 'paid' &&
    paid.ageRequired === false && paid.friends?.ageBand === 'adult');
  proof.actors.push({ kind, athleteId: a.id, sub: a.sub, status: 'owned-paid-adult-verified' });
  return a;
}
async function observeJobs(a) {
  if (!a.id || !store) return;
  const own = await store.read(a.id), ledger = (await store.read(PROJECT)).analysisAdmission;
  for (const [id, session] of Object.entries(own.sessions)) {
    sessions.add(id); a.sessionIds ??= new Set(); a.sessionIds.add(id);
    for (const [deviceId, device] of Object.entries(session.devices ?? {})) {
      if (device.cloudFinalization?.id) jobs.set(device.cloudFinalization.id, { kind: 'finalize', athleteId: a.id, sessionId: id, deviceId });
      const admitted = ledger?.jobs?.[jobKey(a, id, deviceId)];
      if (admitted?.providerId) jobs.set(admitted.providerId, { kind: 'analyze', athleteId: a.id, sessionId: id, deviceId });
      // Unknown submissions are NOT retried, settled or erased. Surface the hold.
      if (admitted && !admitted.providerId) throw new Error('Owned uncertain analysis submission remains held');
      if (device.cloudFinalization && !device.cloudFinalization.id) throw new Error('Owned uncertain finalization remains held');
    }
  }
}
// Discover scheduler-created cheap cleanup jobs as well as persisted finalize/model
// IDs. The queue read is only needed for cleanup reconciliation; no foreign job is
// modified or included in the result. Global analysis history is always read-only.
async function discoverCleanupJobs(a) {
  let cursor;
  do {
    const listed = await batch.send(new B.ListJobsCommand({ jobQueue: env.RECORDINGS_FINALIZE_QUEUE_ARN,
      filters: [{ name: 'AFTER_CREATED_AT', values: [String(began)] }], maxResults: 1000, nextToken: cursor }));
    const ids = (listed.jobSummaryList ?? []).map(j => j.jobId);
    for (let at = 0; at < ids.length; at += 100) {
      const described = await batch.send(new B.DescribeJobsCommand({ jobs: ids.slice(at, at + 100) }));
      for (const j of described.jobs ?? []) if (j.parameters?.athleteId === a.id && j.parameters.kind === 'cleanup') {
        jobs.set(j.jobId, { kind: 'cleanup', athleteId: a.id, status: j.status });
      }
    }
    cursor = listed.nextToken;
  } while (cursor);
}
async function ownedSchedules(a) {
  const Q = await import('@aws-sdk/client-scheduler');
  const scheduler = new Q.SchedulerClient({ region: REGION, ignoreConfiguredEndpointUrls: true, maxAttempts: 1 });
  const own = []; let cursor;
  do {
    const page = await scheduler.send(new Q.ListSchedulesCommand({ GroupName: env.RECORDINGS_SCHEDULE_GROUP,
      NamePrefix: 'ab-rec-clean-', NextToken: cursor }));
    for (const item of page.Schedules ?? []) {
      let schedule;
      try { schedule = await scheduler.send(new Q.GetScheduleCommand({ GroupName: env.RECORDINGS_SCHEDULE_GROUP, Name: item.Name })); }
      catch (error) { if (error.name === 'ResourceNotFoundException') continue; throw error; }
      const target = JSON.parse(schedule.Target.Input);
      if (target.Parameters?.athleteId !== a.id || target.Parameters.kind !== 'cleanup') continue;
      const at = /^at\((.+)\)$/.exec(schedule.ScheduleExpression)?.[1];
      const due = Date.parse(`${at}Z`); assert.ok(Number.isFinite(due));
      own.push({ id: item.Name, dueAtMs: due, status: schedule.State });
    }
    cursor = page.NextToken;
  } while (cursor);
  return own;
}
async function describe(id, expected) {
  const j = (await batch.send(new B.DescribeJobsCommand({ jobs: [id] }))).jobs?.[0];
  assert.ok(j && j.parameters?.athleteId === expected.athleteId && j.parameters?.kind === expected.kind &&
    j.parameters?.sessionId === expected.sessionId && j.parameters?.deviceId === expected.deviceId, 'provider ownership');
  jobs.set(id, { ...expected, status: j.status }); return j;
}
async function playback(a, id) {
  const p = await call('GET', `${BASE}/${id}/playback?view=front`, a);
  const url = new URL(p.url); assert.equal(url.protocol, 'https:');
  assert.equal(url.searchParams.get('X-Amz-Expires'), '300');
  const full = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(25000) });
  assert.equal(full.status, 200); assert.ok((await full.arrayBuffer()).byteLength > 0);
  const range = await fetch(url, { headers: { Range: 'bytes=0-31' }, redirect: 'error', signal: AbortSignal.timeout(25000) });
  assert.equal(range.status, 206); assert.equal((await range.arrayBuffer()).byteLength, 32);
  url.search = '';
  const unsigned = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(25000) });
  assert.ok([401, 403].includes(unsigned.status)); await unsigned.body?.cancel();
}
async function save(a, other, bytes, index, saved) {
  stage = `save-${index + 1}`;
  const setup = await call('POST', `${BASE}/sessions`, a, { requestId: `${run}-create-${index}` });
  const id = setup.sessionId; sessions.add(id); a.sessionIds ??= new Set(); a.sessionIds.add(id);
  const front = await call('POST', `${sp(id)}/devices`, a, { role: 'front', kind: 'camera', ready: true, consentVersion: 1 });
  const player = await call('POST', `${sp(id)}/devices`, a, { role: 'player', kind: 'player', ready: true, consentVersion: 1 });
  const start = await call('POST', `${sp(id)}/start`, a, { requestId: `${run}-start-${index}`, deviceId: player.deviceId,
    fullPlaylist: true, playlistId: run, queue: [{ songKey: 'synthetic:owned-api-smoke' }] });
  assert.equal(start.replacesId, index === 3 ? saved[0] : null);
  for (const dto of [setup, start]) assert.ok(dto.limits.maxSessionBytes === 4 * 1024 ** 3 &&
    dto.limits.maxChunkBytes === 8 * 1024 ** 2 && dto.limits.maxChunks === 8192 && dto.limits.maxDurationMs === 3600000);
  // Use the server's scheduled start and a real two-second wall interval. No timing guard overrides.
  await delay(Math.max(0, start.startAtMs - Date.now()));
  const chunks = [], split = Math.ceil(bytes.length / 2);
  for (let part = 0; part < 2; part++) {
    const data = bytes.subarray(part * split, (part + 1) * split);
    const declaration = { index: part, byteSize: data.length, elapsedMs: part * 1000, mimeType: 'video/webm' };
    const signed = await call('POST', `${dp(id, front.deviceId)}/chunks`, a, declaration);
    const response = await fetch(signed.uploadUrl, { method: 'PUT', body: data, redirect: 'error',
      headers: { 'content-type': 'video/webm', 'content-length': String(data.length) }, signal: AbortSignal.timeout(25000) });
    assert.ok(response.ok, 'real presigned PUT'); await response.body?.cancel();
    chunks.push({ index: part, objectRef: signed.objectRef, byteSize: data.length, elapsedMs: declaration.elapsedMs });
  }
  await delay(Math.max(0, start.startAtMs + 2000 - Date.now()));
  // The existing API carries timeline events in end.markers. Known no scored hits
  // for non-person synthetic footage: do not invent game hits or authored-note evidence.
  await call('POST', `${sp(id)}/end`, a, { requestId: `${run}-end-${index}`, deviceId: player.deviceId,
    reason: 'complete', elapsedMs: 2000, scoredHitTimesMs: [],
    markers: [{ type: 'song', atMs: 0 }, { type: 'end', atMs: 2000 }] });
  assert.deepEqual((await call('GET', BASE, a)).slots.map(s => s.id), saved);
  if (index === 3) await playback(a, saved[0]);
  const result = await call('POST', `${dp(id, front.deviceId)}/finalize`, a, { chunks, mimeType: 'video/webm',
    actualStartMs: start.startAtMs, actualEndMs: start.startAtMs + 2000, elapsedMs: 2000, clockUncertaintyMs: 20, pauses: [] });
  assert.equal(result.cameraCount, 0, 'dispatch must not claim worker commit');
  // Observe pending replacement after actual SubmitJob, not merely before dispatch.
  const pending = await store.read(a.id);
  if (index === 3) {
    assert.equal(pending.sessions[id].committed, undefined, 'must observe pending fourth before durable commit');
    assert.deepEqual((await call('GET', BASE, a)).slots.map(s => s.id), saved);
    await playback(a, saved[0]); check('fourth-dispatched-oldest-still-readable-before-durable-commit');
  }
  await observeJobs(a);
  const deviceId = front.deviceId, key = jobKey(a, id, deviceId);
  await until('connected-finalize-analysis-settlement', async () => {
    await observeJobs(a);
    const own = await store.read(a.id), d = own.sessions[id]?.devices?.[deviceId];
    const admission = (await store.read(PROJECT)).analysisAdmission?.jobs?.[key];
    return own.sessions[id]?.committed && d?.analysisCompleted && admission?.status === 'finished';
  });
  const state = await store.read(a.id), device = state.sessions[id].devices[deviceId];
  const admission = (await store.read(PROJECT)).analysisAdmission.jobs[key];
  const fj = await describe(device.cloudFinalization.id, { kind: 'finalize', athleteId: a.id, sessionId: id, deviceId });
  const aj = await describe(admission.providerId, { kind: 'analyze', athleteId: a.id, sessionId: id, deviceId });
  assert.equal(fj.status, 'SUCCEEDED'); assert.equal(aj.status, 'SUCCEEDED');
  assert.ok(admission.chargedMicrousd > 0 && admission.chargedMicrousd <= admission.reserved);
  assert.equal(device.analysis.status, 'insufficient_visibility');
  assert.equal(device.analysis.reason, 'no_usable_pose_measurements');
  // Provider observations are read-only. Settlement itself must have come through
  // the installed EventBridge consumer; this runner never dispatches an event.
  const taskArn = aj.container?.taskArn ?? aj.attempts?.at(-1)?.container?.taskArn;
  const match = /^(arn:[^:]+:ecs:[^:]+:[^:]+:)task\/([^/]+)\/[^/]+$/.exec(taskArn ?? ''); assert.ok(match);
  const E = await import('@aws-sdk/client-ecs');
  const task = (await new E.ECSClient({ region: REGION, ignoreConfiguredEndpointUrls: true }).send(new E.DescribeTasksCommand({
    cluster: `${match[1]}cluster/${match[2]}`, tasks: [taskArn] }))).tasks?.[0];
  assert.ok(task?.lastStatus === 'STOPPED' && task.pullStartedAt instanceof Date && task.stoppedAt instanceof Date);
  assert.equal(admission.chargedMicrousd, Math.max(60, Math.ceil((task.stoppedAt - task.pullStartedAt) / 1000)) * admission.rate);
  saved.push(id); if (saved.length > 3) {
    const replaced = saved.shift(); await call('GET', `${BASE}/${replaced}/playback?view=front`, a, undefined, 404);
  }
  const listed = await call('GET', BASE, a); assert.equal(listed.limit, 3);
  assert.deepEqual(listed.slots.map(s => s.id), saved);
  const feedback = await call('GET', `${BASE}/${id}`, a);
  assert.ok(feedback.cameraCount === 1 && feedback.views.some(v => v.view === 'front') && !feedback.views.some(v => v.view === 'side'));
  await call('GET', `${BASE}/${id}/playback?view=side`, a, undefined, 404);
  await playback(a, id);
  await call('GET', `${BASE}/${id}`, other, undefined, 404);
  await call('GET', `${BASE}/${id}/playback?view=front`, other, undefined, 404);
  await call('DELETE', `${BASE}/${id}`, other); // idempotent foreign no-op is the actual contract
  assert.equal((await call('GET', `${BASE}/${id}`, a)).id, id);
  proof.sessions.push({ id, deviceId, status: 'saved-analyzed-settled', analysis: device.analysis.status,
    finalizeJobId: fj.jobId, analysisJobId: aj.jobId });
  check(`slot-${index + 1}-real-upload-finalize-model-settlement-private-get-range-and-foreign-denial`);
}
async function exportOwnData(a, foreign, saved, bytes) {
  stage = 'account-data-export';
  const data = await call('GET', '/v1/me/data', a);
  assert.equal(data.schemaVersion, 1); assert.equal(data.account?.athleteId, a.id);
  assert.equal(data.account?.email, a.email);
  const serialized = JSON.stringify(data); // RAM only, including newly signed grants.
  for (const identity of [foreign.id, foreign.sub, foreign.email]) assert.ok(!serialized.includes(identity), 'no foreign actor in export');
  assert.ok(Array.isArray(data.files));
  // Pin ownership to actual durable saved recordings, never accept arbitrary keys
  // or download capabilities merely because the export claims ownership.
  const state = await store.read(a.id), keys = new Map();
  assert.ok(Array.isArray(data.recordings?.sessions));
  assert.deepEqual(data.recordings.sessions.map(s => s.id).sort(), [...saved].sort());
  assert.ok(!serialized.includes(PROJECT), 'global compute history is not personal export');
  const split = Math.ceil(bytes.length / 2);
  for (const id of saved) {
    const session = state.sessions[id]; assert.ok(session?.committed && !session.deleted && !session.replaced);
    const metadata = data.recordings.sessions.find(s => s.id === id);
    assert.equal(metadata.committed, true); assert.equal(metadata.state, session.state);
    assert.deepEqual(Object.keys(metadata.devices).sort(), Object.keys(session.devices).sort());
    for (const [deviceId, d] of Object.entries(session.devices)) {
      const participant = metadata.devices[deviceId];
      assert.equal(participant.role, d.role); assert.equal(participant.kind, d.kind);
      if (d.analysisCompleted) {
        assert.equal(participant.analysisCompleted, true);
        assert.deepEqual(participant.analysis, d.analysis, 'actual derived personal analysis exported');
      }
      const candidates = Object.entries(d.chunks ?? {}).map(([index, c]) => ({ key: c.key,
        kind: 'recording-chunk', bytes: bytes.subarray(Number(index) * split, (Number(index) + 1) * split) }));
      if (d.finalized && d.videoKey) candidates.push({ key: d.videoKey, kind: 'recording-video', bytes });
      for (const candidate of candidates) {
        // Exact existing objects only. Finalized source chunks are normally gone;
        // still-present owned chunks must follow the final DTO, not be ignored.
        try { await s3.send(new S.HeadObjectCommand({ Bucket: env.RECORDINGS_BUCKET, Key: candidate.key })); }
        catch (error) { if (error.name === 'NotFound' || error.$metadata?.httpStatusCode === 404) continue; throw error; }
        keys.set(candidate.key, { ...candidate, sessionId: id, deviceId });
      }
    }
  }
  assert.equal(data.files.length, keys.size, 'all and only physically present owned recording files exported');
  const downloaded = new Set();
  for (const file of data.files) {
    const expected = keys.get(file.key); assert.ok(expected && !downloaded.has(file.key)); downloaded.add(file.key);
    assert.equal(file.kind, expected.kind); assert.equal(file.sessionId, expected.sessionId); assert.equal(file.deviceId, expected.deviceId);
    assert.equal(file.expiresIn, 300); assert.ok(file.expiresAt > Date.now() && file.expiresAt <= Date.now() + 300000);
    const url = new URL(file.downloadUrl); assert.equal(url.protocol, 'https:');
    assert.equal(url.searchParams.get('X-Amz-Expires'), '300');
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(25000) });
    assert.equal(response.status, 200);
    const actual = Buffer.from(await response.arrayBuffer()); assert.ok(actual.equals(expected.bytes), 'actual private recording export bytes');
  }
  proof.export = { status: 'owned-recording-metadata-and-private-downloads-verified', recordingCount: saved.length, fileCount: downloaded.size };
  check('actual-account-data-owned-recording-metadata-and-private-byte-downloads-no-foreign-data');
}
async function assertOwnedAccountAbsent(a) {
  assert.equal(await athletes.get(a.id), null, 'deleted athlete must not rebootstrap');
  for (const link of [`ident#cognito:${a.sub}`, `email#${a.email}`]) {
    assert.equal(await get('aerobeat-athletes', { athleteId: link }), undefined, 'deleted identity alias absent');
  }
}
async function deleteOwnAccount(a) {
  stage = `account-api-delete-${a.kind}`;
  // Actual paired014 route is DELETE /v1/me, not /v1/me/account.
  // A 202 pending identity cleanup is NOT a completed API-delete pass.
  const removed = await call('DELETE', '/v1/me', a);
  assert.equal(removed.deleted, true); assert.ok(removed.retention);
  a.apiDeleted = true; // finally must not use this revoked JWT for media cleanup.
  await assertOwnedAccountAbsent(a);
  for (const [method, path, body] of [['GET', '/v1/me'], ['GET', '/v1/me/data'],
    ['GET', BASE], ['PUT', '/v1/me/age', { month: 1, year: 1988 }]]) {
    await call(method, path, a, body, 401);
    await assertOwnedAccountAbsent(a);
  }
  try {
    await cognito.send(new C.AdminGetUserCommand({ UserPoolId: POOL, Username: a.email }));
    throw new Error('Deleted own Cognito identity remains');
  } catch (error) { if (error.name !== 'UserNotFoundException') throw error; }
  a.rowsRemoved = true; a.apiDeleteVerified = true;
  check(`${a.kind}-actual-account-delete-original-jwt-denied-no-athlete-rebootstrap`);
}
async function cleanup() {
  cleaning = true;
  const errors = [], summary = { actorsCreated: actors.filter(a => a.created).length, accountsRemoved: 0,
    accountsDeletedViaApi: actors.filter(a => a.apiDeleteVerified).length,
    recordingsDeleted: 0, mediaObjectsRemaining: 0, ledgerHistoryPreserved: false };
  // A lost AdminCreateUser response can still have created a user. Reconcile the
  // unique owned candidate against provider creation time, never blindly delete.
  for (const a of actors.filter(a => !a.created)) try {
    const user = await cognito.send(new C.AdminGetUserCommand({ UserPoolId: POOL, Username: a.email }));
    const attrs = Object.fromEntries(user.UserAttributes.map(x => [x.Name, x.Value]));
    assert.ok(attrs.email === a.email && user.UserCreateDate?.getTime() >= began - 1000 && attrs.sub);
    a.created = true; a.sub = attrs.sub;
  } catch (error) {
    if (error.name !== 'UserNotFoundException') errors.push(failure(`create-reconciliation-${a.kind}`, error));
  }
  summary.actorsCreated = actors.filter(a => a.created).length;
  // Reconcile BEFORE erasing identifiers/media. A failure leaves owned IDs in the
  // sanitized result for the parent, never wipes the ledger or fabricates settlement.
  // Recover a just-bootstrapped owned ID if an HTTP response was lost. Never
  // infer ownership from an arbitrary supplied athlete ID or touch another row.
  for (const a of actors.filter(a => a.created && !a.id && a.sub)) try {
    const link = await get('aerobeat-athletes', { athleteId: `ident#cognito:${a.sub}` });
    if (link?.target) {
      const row = await athletes.get(link.target);
      assert.ok(row?.email === a.email && row.identities?.includes(`cognito:${a.sub}`));
      a.id = row.athleteId;
    }
  } catch (error) { a.recoveryFailed = true; errors.push(failure(`owned-id-recovery-${a.kind}`, error)); }
  for (const a of actors.filter(a => a.id)) {
    try {
      await observeJobs(a);
      await until('owned-jobs-terminal-and-settled', async () => {
        await observeJobs(a);
        for (const [id, expected] of jobs) {
          if (expected.athleteId !== a.id) continue;
          const j = await describe(id, expected); if (!terminal(j.status)) return false;
        }
        const ledger = (await store.read(PROJECT)).analysisAdmission;
        const own = await store.read(a.id);
        for (const [id, session] of Object.entries(own.sessions)) for (const deviceId of Object.keys(session.devices ?? {})) {
          const admission = ledger?.jobs?.[jobKey(a, id, deviceId)]; if (admission && admission.status !== 'finished') return false;
        }
        return !Object.values((await store.read(PROJECT)).recordingCloudPending ?? {}).some(p => p.athleteId === a.id);
      });
      const ownSessionIds = [...new Set([...Object.keys((await store.read(a.id)).sessions), ...(a.sessionIds ?? [])])];
      if (!a.apiDeleted) for (const id of ownSessionIds) {
        await call('DELETE', `${BASE}/${id}`, a); summary.recordingsDeleted++;
        await call('GET', `${BASE}/${id}/playback?view=front`, a, undefined, 404);
      }
      // Issued PUT capabilities last five minutes. Exercise the actual API sweeper
      // and allow scheduled cleanup; do not bypass expiry or delete a live journal.
      await until('owned-late-put-cleanup', async () => {
        if (!a.apiDeleted) await call('GET', BASE, a);
        const state = await store.read(a.id); return state.cleanup.length === 0;
      }, 600000);
      // Let already-due automatic schedules dispatch, then reconcile every own
      // cheap cleanup job. Unexpired abandoned-upload backstops are retained, not
      // deleted early; they contain only owned IDs and self-delete on execution.
      await until('owned-scheduled-cleanup-reconciled', async () => {
        const schedules = await ownedSchedules(a);
        proof.cleanupSchedules ??= {};
        proof.cleanupSchedules[a.kind] = schedules;
        if (schedules.some(s => s.dueAtMs <= Date.now() + 5000)) return false;
        await discoverCleanupJobs(a);
        for (const [id, expected] of jobs) if (expected.athleteId === a.id) {
          if (!terminal((await describe(id, expected)).status)) return false;
        }
        return true;
      }, 600000);
      for (const id of ownSessionIds) {
        const r = await s3.send(new S.ListObjectsV2Command({ Bucket: env.RECORDINGS_BUCKET, Prefix: `workout-recordings/${id}/`, MaxKeys: 1 }));
        summary.mediaObjectsRemaining += r.KeyCount ?? 0; assert.equal(r.KeyCount ?? 0, 0);
      }
      if (a.apiDeleted) {
        await assertOwnedAccountAbsent(a);
        for (const pk of [`ath#${a.id}`, `moderation#${a.id}`, `ref#${a.id}`]) {
          assert.equal((await query('aerobeat-social', 'pk', pk)).length, 0);
        }
        assert.equal((await query('aerobeat-activity', 'athleteId', a.id)).length, 0);
        a.rowsRemoved = true; continue;
      }
      // Failure-only fallback, NEVER evidence for successful DELETE /v1/me.
      // Existing owned account cleanup pattern: exact owned partitions/indexes only.
      const rows = [];
      for (const pk of [`ath#${a.id}`, `moderation#${a.id}`, `ref#${a.id}`]) {
        for (const row of await query('aerobeat-social', 'pk', pk)) {
          rows.push(['aerobeat-social', { pk, sk: row.sk }]);
          const p = row.p;
          if (p?.code) rows.push(['aerobeat-social', { pk: `code#${p.code.replace('-', '')}`, sk: 'key' }]);
          if (p?.handle) rows.push(['aerobeat-social', { pk: `handle#${(p.number ? `${p.handle}#${p.number}` : p.handle).toLowerCase()}`, sk: 'key' }]);
        }
      }
      for (const row of await query('aerobeat-activity', 'athleteId', a.id)) rows.push(['aerobeat-activity', { athleteId: a.id, sk: row.sk }]);
      rows.push(['aerobeat-meta', { pk: `rating#${a.id}` }]);
      for (const [table, Key] of rows) {
        const row = await get(table, Key);
        if (Key.sk === 'key') assert.ok(!row || row.athleteId === a.id, 'owned alias only');
        await doc.send(new D.DeleteCommand({ TableName: table, Key })); assert.equal(await get(table, Key), undefined);
      }
      const row = await athletes.get(a.id);
      assert.ok(!row || (row.email === a.email && row.identities?.includes(`cognito:${a.sub}`)));
      await athletes.remove(a.id); assert.equal(await athletes.get(a.id), null);
      for (const link of [`ident#cognito:${a.sub}`, `email#${a.email}`]) assert.equal(await get('aerobeat-athletes', { athleteId: link }), undefined);
      a.rowsRemoved = true;
    } catch (error) { errors.push(failure(`owned-cleanup-${a.kind}`, error)); }
  }
  for (const a of actors.filter(a => a.created)) try {
    // Preserve authentication for recovery when active jobs/owned rows remain.
    if (a.recoveryFailed || (a.id && !a.rowsRemoved)) continue;
    if (!a.apiDeleted) await cognito.send(new C.AdminDeleteUserCommand({ UserPoolId: POOL, Username: a.email }));
    try { await cognito.send(new C.AdminGetUserCommand({ UserPoolId: POOL, Username: a.email })); throw new Error('User remains'); }
    catch (error) { if (error.name !== 'UserNotFoundException') throw error; }
    summary.accountsRemoved++;
  } catch (error) { errors.push(failure(`cognito-cleanup-${a.kind}`, error)); }
  if (beforeLedger && store) try {
    const after = (await store.read(PROJECT)).analysisAdmission;
    for (const [key, value] of Object.entries(beforeLedger.jobs ?? {})) {
      assert.ok(after?.jobs?.[key]);
      if (value.status === 'finished') assert.ok(isDeepStrictEqual(after.jobs[key], value));
    }
    for (const [month, value] of Object.entries(beforeLedger.months ?? {})) assert.ok(after.months[month].charged >= value.charged);
    summary.ledgerHistoryPreserved = true;
  } catch (error) { errors.push(failure('ledger-history', error)); }
  if (flagsBefore) try { assert.deepEqual(await flags(), flagsBefore); }
  catch (error) { errors.push(failure('delivery-flags', error)); }
  summary.errors = errors; proof.cleanup = summary;
  if (summary.accountsRemoved !== summary.actorsCreated || errors.length) throw new Error('Cleanup incomplete');
}
try {
  scratch = await mkdtemp(join(tmpdir(), 'aerobeat-recording-api-'));
  const video = join(scratch, 'synthetic.webm');
  await promisify(execFile)('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=64x48:r=10',
    '-t', '2', '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-an', video], { timeout: 30000 });
  const bytes = await readFile(video);
  stage = 'installed-preflight';
  [C, D, B, S] = await Promise.all([import('@aws-sdk/client-cognito-identity-provider'), import('@aws-sdk/lib-dynamodb'),
    import('@aws-sdk/client-batch'), import('@aws-sdk/client-s3')]);
  const config = { region: REGION, ignoreConfiguredEndpointUrls: true, maxAttempts: 1 };
  // Lambda SDK is not a vendor dependency. This read-only CLI response remains
  // private RAM (environment included); Cognito authentication below uses SDK only.
  const { stdout } = await promisify(execFile)('aws', ['lambda', 'get-function-configuration',
    '--function-name', 'aerobeat-api', '--profile', 'aerobeat', '--region', REGION, '--output', 'json'],
  { encoding: 'utf8', timeout: 30000, env: { ...process.env, AWS_PAGER: '' } });
  const installed = JSON.parse(stdout);
  assert.ok(installed.CodeSha256 === SHA && installed.State === 'Active' && installed.LastUpdateStatus === 'Successful' && installed.Runtime === 'nodejs22.x');
  env = installed.Environment?.Variables;
  assert.ok(env?.USER_POOL_ID === POOL && env.USER_POOL_CLIENT_ID && env.RECORDINGS_BUCKET === 'aerobeat-recordings-843645575621');
  proof.installed = { codeSha256: installed.CodeSha256, revision: installed.RevisionId, status: installed.LastUpdateStatus };
  const { DynamoDBClient } = await import('@aws-sdk/client-dynamodb');
  doc = D.DynamoDBDocumentClient.from(new DynamoDBClient(config));
  cognito = new C.CognitoIdentityProviderClient(config); batch = new B.BatchClient(config); s3 = new S.S3Client(config);
  const { createDynamoAthleteStore } = await import('../../src/index.js');
  const { createS3WorkoutRecordingStore } = await import('../../src/workout-recording-storage.js');
  athletes = createDynamoAthleteStore({ table: 'aerobeat-athletes', doc });
  store = createS3WorkoutRecordingStore({ bucket: env.RECORDINGS_BUCKET, client: s3, prefix: env.RECORDINGS_STATE_PREFIX ?? 'workout-recording-state/' });
  flagsBefore = await flags(); assert.ok(!flagsBefore.email && !flagsBefore.sms, 'delivery flags must remain OFF');
  beforeLedger = structuredClone((await store.read(PROJECT)).analysisAdmission ?? { jobs: {}, months: {} });
  assert.ok(!beforeLedger.active && !beforeLedger.overrun, 'respect global-one and existing holds');
  const balance = beforeLedger.months[new Date().toISOString().slice(0, 7)];
  // Four worst-case reservations fit without exhausting/resetting the live cap.
  assert.ok((balance?.charged ?? 0) + (balance?.reserved ?? 0) + 4 * 28 * 7200 <= 10000000, 'existing analysis cap');
  check('installed-exact-code-runtime-delivery-off-existing-ledger-admission');
  stage = 'select-existing-password-auth-client';
  const audiences = [...new Set(String(env.USER_POOL_CLIENT_ID).split(';').map(id => id.trim()).filter(Boolean))];
  for (const id of audiences) {
    const client = (await cognito.send(new C.DescribeUserPoolClientCommand({ UserPoolId: POOL, ClientId: id }))).UserPoolClient;
    if (!client.ClientSecret && client.ExplicitAuthFlows?.includes('ALLOW_USER_PASSWORD_AUTH')) { singleClientId = id; break; }
  }
  assert.ok(singleClientId, 'existing secretless password-auth client required before actors');
  check('existing-configured-secretless-password-auth-client-selected-before-actors');
  stage = 'owned-actors';
  const owner = await make('owner'), foreign = await make('foreign');
  check('two-new-genuine-cognito-identities-ownership-before-test-entitlement-and-real-adult-route');
  const saved = [];
  for (let index = 0; index < 4; index++) await save(owner, foreign, bytes, index, saved);
  assert.equal(saved.length, 3); check('three-durable-slots-fourth-replaces-oldest-only-after-worker-commit');
  await exportOwnData(owner, foreign, saved, bytes);
  stage = 'delete';
  const last = saved.at(-1); await call('DELETE', `${BASE}/${last}`, owner);
  await call('GET', `${BASE}/${last}/playback?view=front`, owner, undefined, 404);
  assert.deepEqual((await call('GET', BASE, owner)).slots.map(s => s.id), saved.slice(0, -1)); check('owner-delete-removes-slot-and-playback');
  const foreignBefore = await athletes.get(foreign.id);
  const foreignSocialBefore = await query('aerobeat-social', 'pk', `ath#${foreign.id}`);
  const ledgerBeforeDeletion = (await store.read(PROJECT)).analysisAdmission;
  // Two other saved videos remain: account deletion, not prior per-recording
  // deletes or trusted fallback cleanup, must remove them through the real API.
  await deleteOwnAccount(owner);
  for (const id of saved.slice(0, -1)) {
    const objects = await s3.send(new S.ListObjectsV2Command({ Bucket: env.RECORDINGS_BUCKET,
      Prefix: `workout-recordings/${id}/`, MaxKeys: 1000 }));
    assert.ok(!(objects.Contents ?? []).some(o => o.Key.endsWith('/video')), 'account API removed retained video');
  }
  assert.deepEqual(await athletes.get(foreign.id), foreignBefore);
  assert.deepEqual(await query('aerobeat-social', 'pk', `ath#${foreign.id}`), foreignSocialBefore);
  assert.equal((await call('GET', '/v1/me', foreign)).athleteId, foreign.id);
  const preserved = await call('GET', '/v1/me/data', foreign);
  assert.equal(preserved.account?.athleteId, foreign.id); assert.equal(preserved.account?.email, foreign.email);
  assert.ok(!JSON.stringify(preserved).includes(owner.id), 'deleted owner data must not enter foreign export');
  const currentForeign = await cognito.send(new C.AdminGetUserCommand({ UserPoolId: POOL, Username: foreign.email }));
  assert.ok(currentForeign.Enabled && currentForeign.UserAttributes.some(x => x.Name === 'sub' && x.Value === foreign.sub));
  const afterDeletion = (await store.read(PROJECT)).analysisAdmission;
  for (const entry of proof.sessions) {
    const key = jobKey(owner, entry.id, entry.deviceId);
    assert.deepEqual(afterDeletion.jobs[key], ledgerBeforeDeletion.jobs[key], 'own settled analysis history survives account API deletion');
  }
  check('account-api-delete-preserves-foreign-identity-data-and-real-compute-history');
  await deleteOwnAccount(foreign);
  proof.status = 'passed';
} catch (error) {
  proof.failure = failure(stage, error); proof.status = 'failed';
} finally {
  try { if (doc) await cleanup(); } catch (error) { proof.cleanupFailure = failure('cleanup', error); proof.status = 'failed'; }
  if (scratch) await rm(scratch, { recursive: true, force: true });
  proof.actors = actors.map(a => ({ kind: a.kind, athleteId: a.id, sub: a.sub,
    status: a.rowsRemoved ? 'owned-rows-removed' : a.created ? 'created-see-cleanup' : 'creation-unconfirmed',
    accountApiDelete: a.apiDeleteVerified ? 'verified' : 'not-verified' }));
  proof.jobs = [...jobs].map(([id, j]) => ({ id, kind: j.kind, sessionId: j.sessionId, status: j.status ?? 'unknown' }));
  proof.ownedSessionIds = [...sessions]; proof.finishedAt = new Date().toISOString();
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, JSON.stringify(proof, null, 2) + '\n', { mode: 0o600 });
  console.log(JSON.stringify({ status: proof.status, checks: proof.checks.length, actors: actors.length,
    sessions: sessions.size, jobs: jobs.size, cleanup: proof.cleanup.accountsRemoved ?? 0 }));
  process.exitCode = proof.status === 'passed' ? 0 : 1;
}
