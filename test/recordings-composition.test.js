// SOURCE-ONLY: actual Lambda -> API -> accounts/Friends/recordings -> S3 adapters.
// Signed synthetic JWTs and fake SDK transports; no AWS, models or deployment.
// Do not recreate Lambda's composition here: only its createAwsStores dependency
// is replaced. Use the normal sibling layout; preload the owning review resolver
// when validating a pinned service/Cognito tuple.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { generateKeyPairSync, createSign, createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { createS3WorkoutRecordingStore, createS3WorkoutRecordingMedia } from '../src/workout-recording-storage.js';
import { createWorkoutRecordingProcessor } from '../../aerobeat-bsgen-service/src/domain/workout-recording-processor.js';
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { suite, test } from '../scripts/run-tests.js';
import { createDynamoAthleteStore, createS3BlobStore } from '../src/index.js';
import { createLocalSocialStore, createLocalSettingsStore, createLocalPlaylistStore, createLocalActivityStore, createLocalRatingStore, createLocalPickStore, createLocalKv } from '../../aerobeat-bsgen-service/src/local/settings-picks.js';
import { createLocalUsageStore } from '../../aerobeat-bsgen-service/src/local/usage-store.js';

const BASE = '/v1/workout-recordings';
const sessionPath = id => `${BASE}/sessions/${id}`;
const devicePath = (id, device) => `${sessionPath(id)}/devices/${device}`;
const POOL = 'us-east-1_recordingtest', CLIENT = 'recording-composition-test';
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'recording-test', alg: 'RS256', use: 'sig' };
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
function token(sub) {
  const header = b64({ alg: 'RS256', kid: jwk.kid });
  const claims = b64({ iss: `https://cognito-idp.us-east-1.amazonaws.com/${POOL}`, aud: CLIENT,
    token_use: 'id', sub, exp: Math.floor(Date.now() / 1000) + 3600,
    email: `${sub}@synthetic.invalid`, email_verified: true });
  const input = `${header}.${claims}`;
  return `${input}.${createSign('RSA-SHA256').update(input).sign(privateKey).toString('base64url')}`;
}
const PROJECT = '__private_recording_analysis_compute__';
const RUNTIME_ENV = {
  RECORDINGS_BUCKET: 'synthetic-recordings',
  RECORDINGS_ANALYZE_QUEUE_ARN: 'arn:aws:batch:us-east-1:000000000000:job-queue/recording-analysis',
  RECORDINGS_ANALYZE_JOB_DEFINITION_ARN: 'arn:aws:batch:us-east-1:000000000000:job-definition/recording-analysis:1',
  RECORDINGS_FINALIZE_QUEUE_ARN: 'arn:aws:batch:us-east-1:000000000000:job-queue/recording-finalize',
  RECORDINGS_FINALIZE_JOB_DEFINITION_ARN: 'arn:aws:batch:us-east-1:000000000000:job-definition/recording-finalize:1',
  RECORDINGS_SCHEDULE_GROUP: 'synthetic-recording-cleanup',
  RECORDINGS_DEADLINE_ROLE_ARN: 'arn:aws:iam::000000000000:role/recording-deadline',
  RECORDINGS_CLEANUP_ROLE_ARN: 'arn:aws:iam::000000000000:role/recording-cleanup',
};
let serial = 0;
async function fixture(fn, configuration = {}, { cloud = true, exhaustedBudget = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'recording-lambda-'));
  const env = { ...process.env }, oldFetch = globalThis.fetch;
  const oldS3 = S3Client.prototype.send, oldCognito = CognitoIdentityProviderClient.prototype.send;
  const items = new Map(), objects = new Map(), commands = [], users = new Set(), deletionEvents = [];
  let failRecordingStateWrites = false;
  const globalKey = `__recordingCompositionStores${serial++}`;
  let hooks, lookups = 0;
  const restoreCloud = [], submissions = [], schedules = [], providerJobs = new Map(), tasks = new Map();
  const cloudCommands = [];
  try {
    // Real SDK classes and runtime factory; only SDK send transports are replaced.
    // Missing SDK dependencies are a real setup failure, never a fake module/skip.
    const { BatchClient } = await import('@aws-sdk/client-batch');
    const { ECSClient } = await import('@aws-sdk/client-ecs');
    const { SchedulerClient } = await import('@aws-sdk/client-scheduler');
    for (const [Client, send] of [
      [BatchClient, async command => {
        cloudCommands.push(command);
        const x = command.input;
        switch (command.constructor.name) {
          case 'SubmitJobCommand': {
            const jobId = `synthetic-job-${submissions.length + 1}`;
            submissions.push({ ...structuredClone(x), jobId });
            // SDK provider facts match the approved existing Batch definitions.
            const analyze = x.parameters.kind === 'analyze';
            providerJobs.set(jobId, { ...structuredClone(x), jobId, status: 'SUBMITTED',
              container: { command: structuredClone(x.containerOverrides.command), resourceRequirements: [
                { type: 'VCPU', value: analyze ? '2' : '1' },
                { type: 'MEMORY', value: analyze ? '4096' : '2048' },
              ] } });
            return { jobId, jobName: x.jobName };
          }
          case 'DescribeJobsCommand': return { jobs: x.jobs.map(id => providerJobs.get(id)).filter(Boolean).map(j => structuredClone(j)) };
          case 'TerminateJobCommand': return {};
          default: throw Error(`Unexpected Batch transport operation ${command.constructor.name}`);
        }
      }],
      [ECSClient, async command => {
        cloudCommands.push(command);
        assert.equal(command.constructor.name, 'DescribeTasksCommand');
        return { tasks: command.input.tasks.map(id => tasks.get(id)).filter(Boolean).map(t => structuredClone(t)) };
      }],
      [SchedulerClient, async command => {
        cloudCommands.push(command);
        assert.equal(command.constructor.name, 'CreateScheduleCommand');
        schedules.push(structuredClone(command.input));
        return { ScheduleArn: 'arn:aws:scheduler:us-east-1:000000000000:schedule/synthetic' };
      }],
    ]) {
      const original = Client.prototype.send;
      restoreCloud.push(() => { Client.prototype.send = original; });
      Client.prototype.send = send;
    }
    for (const key of Object.keys(process.env)) if (key.startsWith('RECORDINGS_')) delete process.env[key];
    if (cloud) Object.assign(process.env, RUNTIME_ENV);
    // No credential/provider chain or network is permitted in this fixture.
    for (const key of ['ADMIN_SECRET_ARN', 'STRIPE_SECRET_ARN', 'SESSION_SECRET_ARN', 'WORKER_LAUNCH_TEMPLATE']) delete process.env[key];
    Object.assign(process.env, { BUCKET: 'synthetic-charts', USER_POOL_ID: POOL,
      USER_POOL_CLIENT_ID: CLIENT, AWS_REGION: 'us-east-1', AWS_ACCESS_KEY_ID: 'synthetic',
      AWS_SECRET_ACCESS_KEY: 'synthetic-not-a-live-key', AWS_EC2_METADATA_DISABLED: 'true', ADMIN_TOKEN: 'synthetic-admin' });
    globalThis.fetch = async url => {
      assert.equal(String(url), `https://cognito-idp.us-east-1.amazonaws.com/${POOL}/.well-known/jwks.json`, 'unexpected network request');
      return new Response(JSON.stringify({ keys: [jwk] }));
    };
    CognitoIdentityProviderClient.prototype.send = async function(command) {
      assert.equal(command.input.UserPoolId, POOL);
      if (command.constructor.name === 'AdminDeleteUserCommand') {
        deletionEvents.push({ kind: 'identity', username: command.input.Username,
          recordingKeys: [...objects.keys()].filter(key => key.startsWith('workout-recordings/')) });
        users.delete(command.input.Username); return {};
      }
      assert.equal(command.constructor.name, 'AdminGetUserCommand'); lookups++;
      if (!users.has(command.input.Username)) throw Object.assign(Error('synthetic deleted user'), { name: 'UserNotFoundException' });
      return { Enabled: true, UserAttributes: [{ Name: 'sub', Value: command.input.Username }] };
    };
    S3Client.prototype.send = async function(command) {
      const x = command.input; commands.push(command);
      const key = x.Key ?? x.Prefix ?? '';
      const privateRecording = key.startsWith('workout-recording-state/') || key.startsWith('workout-recordings/');
      assert.equal(x.Bucket, privateRecording ? RUNTIME_ENV.RECORDINGS_BUCKET : 'synthetic-charts',
        privateRecording ? 'all recording state/media must use private recording bucket, never chart bucket' : 'non-recording blobs remain in chart bucket');
      switch (command.constructor.name) {
        case 'ListObjectsV2Command': return { Contents: [...objects.entries()]
          .filter(([key]) => key.startsWith(x.Prefix ?? ''))
          .map(([Key, entry]) => ({ Key, Size: entry.bytes.length })), IsTruncated: false };
        case 'HeadObjectCommand': {
          const entry = objects.get(x.Key);
          if (!entry) throw Object.assign(Error('synthetic absent object'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } });
          return { ContentLength: entry.bytes.length, ETag: entry.etag };
        }
        case 'GetObjectCommand': {
          const entry = objects.get(x.Key);
          if (!entry) throw Object.assign(Error('synthetic absent object'), { name: 'NoSuchKey' });
          return { Body: Readable.from([entry.bytes]), ContentLength: entry.bytes.length, ETag: entry.etag };
        }
        case 'PutObjectCommand': {
          if (failRecordingStateWrites && x.Key.startsWith('workout-recording-state/')) {
            throw Object.assign(Error('synthetic recording cleanup persistence failure'), { code: 'provider_unavailable' });
          }
          const prior = objects.get(x.Key);
          if ((x.IfNoneMatch === '*' && prior) || (x.IfMatch && prior?.etag !== x.IfMatch)) {
            throw Object.assign(Error('synthetic CAS conflict'), { name: 'PreconditionFailed', $metadata: { httpStatusCode: 412 } });
          }
          const parts = [];
          if (typeof x.Body === 'string' || x.Body instanceof Uint8Array) parts.push(Buffer.from(x.Body));
          else for await (const part of x.Body) parts.push(Buffer.from(part));
          const bytes = Buffer.concat(parts), etag = `"${createHash('sha256').update(bytes).digest('hex')}"`;
          objects.set(x.Key, { bytes, etag }); return { ETag: etag };
        }
        case 'DeleteObjectCommand':
          deletionEvents.push({ kind: 'object', key: x.Key }); objects.delete(x.Key); return {};
        default: throw Error(`Unexpected S3 transport operation ${command.constructor.name}`);
      }
    };
    const doc = { async send(command) {
      const x = command.input, key = x.Item?.athleteId ?? x.Key?.athleteId;
      switch (command.constructor.name) {
        case 'GetCommand': return { Item: structuredClone(items.get(key)) };
        case 'PutCommand':
          if (x.ConditionExpression && items.has(key)) throw Object.assign(Error('synthetic collision'), { name: 'ConditionalCheckFailedException' });
          items.set(key, structuredClone(x.Item)); return {};
        case 'UpdateCommand': {
          const row = items.get(key); assert.ok(row, 'updating actual athlete');
          for (const assignment of x.UpdateExpression.replace(/^SET /, '').split(', ')) {
            const [field, value] = assignment.split(' = ');
            row[x.ExpressionAttributeNames?.[field] ?? field] = structuredClone(x.ExpressionAttributeValues[value]);
          }
          return {};
        }
        case 'TransactWriteCommand': {
          // Actual athlete adapter's atomic removal marker/email-alias transaction.
          // Check the whole batch before changing the fake SDK backing data.
          for (const operation of x.TransactItems) {
            if (operation.Put) {
              const put = operation.Put, prior = items.get(put.Item.athleteId);
              assert.equal(put.Item.deleting, true, 'only the real removal transaction is expected');
              assert.ok(prior && !prior.deleting);
              assert.deepEqual(prior.identities, put.ExpressionAttributeValues[':ids']);
            } else {
              assert.ok(operation.Delete, 'unexpected transaction operation');
              const del = operation.Delete;
              assert.equal(items.get(del.Key.athleteId)?.target, del.ExpressionAttributeValues[':id']);
            }
          }
          for (const { Put: put, Delete: del } of x.TransactItems) {
            if (put) {
              deletionEvents.push({ kind: 'marker', athleteId: put.Item.athleteId });
              items.set(put.Item.athleteId, structuredClone(put.Item));
            } else items.delete(del.Key.athleteId);
          }
          return {};
        }
        case 'DeleteCommand': items.delete(key); return {};
        default: throw Error(`Unexpected Dynamo transport operation ${command.constructor.name}`);
      }
    } };
    const athletes = createDynamoAthleteStore({ table: 'synthetic-athletes', doc });
    const social = createLocalSocialStore({ root }), settings = createLocalSettingsStore({ root });
    await settings.set(configuration);
    const stores = { athletes, social, settings, playlistStore: createLocalPlaylistStore({ root }),
      activity: createLocalActivityStore({ root }), ratings: createLocalRatingStore({ root }),
      picks: createLocalPickStore({ root }), usage: createLocalUsageStore({ root }), kv: createLocalKv({ root }),
      blobs: createS3BlobStore({ bucket: 'synthetic-charts' }) };
    globalThis[globalKey] = stores;
    const lambdaUrl = new URL('../src/lambda.js', import.meta.url);
    const storeModule = `data:text/javascript,${encodeURIComponent(`export async function createAwsStores() { return globalThis[${JSON.stringify(globalKey)}]; }`)}`;
    hooks = registerHooks({ resolve(specifier, context, next) {
      if (context.parentURL?.startsWith(lambdaUrl.href) && specifier === './index.js') return { url: storeModule, shortCircuit: true };
      return next(specifier, context);
    } });
    let coldStart = 0;
    const loadLambda = async () => (await import(`${lambdaUrl.href}?recording-composition=${serial}-${coldStart++}`)).handler;
    let handler = await loadLambda();
    async function call(method, path, body, jwt) {
      const url = new URL(path, 'https://synthetic.invalid');
      const response = await handler({ requestContext: { http: { method } }, rawPath: url.pathname,
        queryStringParameters: Object.fromEntries(url.searchParams),
        headers: { 'content-type': 'application/json', ...(jwt ? { authorization: `Bearer ${jwt}` } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: response.statusCode, headers: response.headers,
        body: JSON.parse(Buffer.from(response.body, response.isBase64Encoded ? 'base64' : 'utf8').toString()) };
    }
    async function ok(method, path, body, jwt) {
      const r = await call(method, path, body, jwt);
      assert.equal(r.status, 200, `${method} ${path}: ${JSON.stringify(r.body)}`); return r.body;
    }
    async function account(name, tier = 'paid', age = 'adult') {
      users.add(name); const jwt = token(name);
      const me = await ok('GET', '/v1/me', undefined, jwt);
      await athletes.setTier(me.athleteId, tier);
      if (age) await social.putProfile(me.athleteId, { ageBand: age });
      return { jwt, id: me.athleteId };
    }
    // Separately launched real worker, not a replacement for Lambda composition.
    // It reads only the identifier job and the persisted S3 manifest/media.
    const workerClient = new S3Client({});
    const workerStore = createS3WorkoutRecordingStore({ bucket: 'synthetic-recordings', client: workerClient });
    const workerMedia = createS3WorkoutRecordingMedia({ bucket: 'synthetic-recordings', client: workerClient });
    const worker = () => createWorkoutRecordingProcessor({ store: workerStore, media: workerMedia });
    if (exhaustedBudget) {
      // Explicit synthetic PRIOR ledger fixture, not generated billing or a mocked
      // budget decision. Real admission/preview must read and preserve this state.
      await workerStore.transact(PROJECT, state => {
        state.analysisAdmission = { months: { [new Date().toISOString().slice(0, 7)]: { charged: 10000000, reserved: 0 } }, jobs: {}, active: null, overrun: false };
      });
    }
    async function terminal(jobId, status = 'SUCCEEDED') {
      const job = providerJobs.get(jobId); assert.ok(job, 'provider knows submitted job');
      job.status = status;
      // Deliberately invalid HTTP JSON: private provider handling must precede HTTP.
      return handler({ source: 'aws.batch', 'detail-type': 'Batch Job State Change', detail: { jobId, status },
        rawPath: '/v1/workout-recordings', requestContext: { http: { method: 'POST' } },
        headers: { 'content-type': 'application/json' }, body: 'not HTTP JSON' });
    }
    async function saveRecording(owner) {
      const path = join(root, 'account-removal-silent.webm');
      await promisify(execFile)('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=64x48:r=10',
        '-t', '1', '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-an', path], { timeout: 30000 });
      const bytes = await readFile(path);
      const { sessionId } = await ok('POST', `${BASE}/sessions`, { requestId: 'delete-save' }, owner.jwt);
      const { deviceId } = await ok('POST', `${sessionPath(sessionId)}/devices`, { role: 'front', kind: 'player', ready: true, consentVersion: 1 }, owner.jwt);
      const start = await ok('POST', `${sessionPath(sessionId)}/start`, { requestId: 'delete-start', deviceId,
        fullPlaylist: true, playlistId: 'synthetic-playlist', queue: [{ songKey: 'synthetic:one' }] }, owner.jwt);
      const chunk = await ok('POST', `${devicePath(sessionId, deviceId)}/chunks`, { index: 0, byteSize: bytes.length, elapsedMs: 0, mimeType: 'video/webm' }, owner.jwt);
      const chunkKey = decodeURIComponent(new URL(chunk.uploadUrl).pathname.slice(1));
      await workerClient.send(new PutObjectCommand({ Bucket: RUNTIME_ENV.RECORDINGS_BUCKET, Key: chunkKey, Body: bytes }));
      await ok('POST', `${sessionPath(sessionId)}/end`, { requestId: 'delete-end', deviceId, reason: 'complete', elapsedMs: 1000 }, owner.jwt);
      await ok('POST', `${devicePath(sessionId, deviceId)}/finalize`, {
        chunks: [{ index: 0, objectRef: chunk.objectRef, byteSize: bytes.length, elapsedMs: 0 }], mimeType: 'video/webm',
        actualStartMs: start.startAtMs, actualEndMs: start.startAtMs + 1000, elapsedMs: 1000, clockUncertaintyMs: 20, pauses: [],
      }, owner.jwt);
      assert.equal((await worker().process({ athleteId: owner.id, sessionId, deviceId, kind: 'finalize' })).processed, true);
      const key = (await workerStore.read(owner.id)).sessions[sessionId].devices[deviceId].videoKey;
      assert.deepEqual(objects.get(key)?.bytes, bytes, 'actual processor published private video before account deletion');
      return { sessionId, deviceId, key, chunkKey, bytes };
    }
    async function downloadRecording(downloadUrl) {
      // Consume the actual presigner output through the existing SDK transport.
      // This is offline object retrieval, not live S3 signature/permission proof.
      const url = new URL(downloadUrl);
      assert.equal(url.protocol, 'https:');
      assert.equal(url.hostname, `${RUNTIME_ENV.RECORDINGS_BUCKET}.s3.us-east-1.amazonaws.com`);
      assert.equal(url.searchParams.get('X-Amz-Expires'), '300');
      assert.ok(url.searchParams.get('X-Amz-Signature'));
      const result = await workerClient.send(new GetObjectCommand({ Bucket: RUNTIME_ENV.RECORDINGS_BUCKET,
        Key: decodeURIComponent(url.pathname.slice(1)) }));
      const parts = []; for await (const part of result.Body) parts.push(Buffer.from(part));
      return Buffer.concat(parts);
    }
    await fn({ call, ok, account, athletes, social, settings, objects, commands, users, root,
      worker, workerStore, workerClient, submissions, schedules, providerJobs, tasks, cloudCommands, terminal,
      saveRecording, downloadRecording, deletionEvents, failRecordingStateWrites: value => { failRecordingStateWrites = value; },
      event: event => handler(event), lookups: () => lookups,
      async coldStart() { handler = await loadLambda(); } });
  } finally {
    for (const restore of restoreCloud.reverse()) restore();
    hooks?.deregister(); delete globalThis[globalKey]; globalThis.fetch = oldFetch;
    S3Client.prototype.send = oldS3; CognitoIdentityProviderClient.prototype.send = oldCognito;
    for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
    Object.assign(process.env, env);
    await rm(root, { recursive: true, force: true });
  }
}

suite('recordings through actual Lambda composition (source-only)');
test('absent runtime configuration leaves recording API503 without inventing a fallback controller', () => fixture(async h => {
  const { jwt } = await h.account('unconfigured');
  const before = h.commands.length;
  const response = await h.call('GET', BASE, undefined, jwt);
  assert.equal(response.status, 503);
  assert.equal(response.body.code, 'compute_unavailable');
  assert.equal(h.commands.length, before);
  assert.equal(h.submissions.length, 0);
  assert.deepEqual(await h.event({ source: 'aws.batch', 'detail-type': 'Batch Job State Change', detail: { jobId: 'unknown', status: 'SUCCEEDED' } }), { handled: false });
}, {}, { cloud: false }));
test('signed identity, current tier, age and ownership guard the actual composed routes', () => fixture(async h => {
  const owner = await h.account('owner'), other = await h.account('other');
  const noAge = await h.account('no-age', 'paid', null), child = await h.account('child', 'paid', 'under13');
  assert.equal((await h.call('GET', BASE)).status, 401);
  assert.equal((await h.call('GET', BASE, undefined, 'synthetic-admin')).status, 401, 'admin secret is not an athlete');
  assert.equal((await h.call('GET', BASE, undefined, noAge.jwt)).body.code, 'age_required');
  assert.equal((await h.call('GET', BASE, undefined, child.jwt)).status, 403);
  const setup = await h.ok('POST', `${BASE}/sessions`, { requestId: 'owner-create' }, owner.jwt);
  const id = setup.sessionId;
  assert.equal((await h.call('GET', `${BASE}/${id}`, undefined, other.jwt)).status, 404);
  assert.equal((await h.call('POST', `${sessionPath(id)}/devices`, { role: 'front', consentVersion: 1 }, other.jwt)).status, 404);
  assert.equal((await h.call('DELETE', `${BASE}/${id}`, undefined, other.jwt)).status, 200);
  assert.equal((await h.ok('GET', `${BASE}/${id}`, undefined, owner.jwt)).id, id);
  await h.athletes.setTier(owner.id, 'free');
  assert.equal((await h.call('POST', `${BASE}/sessions`, { requestId: 'spoof', tier: 'paid', paid: true }, owner.jwt)).status, 403);
  assert.equal((await h.call('POST', `${sessionPath(id)}/devices`, { role: 'front', consentVersion: 1 }, owner.jwt)).status, 403);
  assert.equal((await h.call('POST', `${sessionPath(id)}/start`, { requestId: 'spoof-start', tier: 'paid' }, owner.jwt)).status, 403);
  await h.athletes.setTier(owner.id, 'paid');
  assert.equal((await h.ok('POST', `${BASE}/sessions`, { requestId: 'owner-create' }, owner.jwt)).sessionId, id);
  h.users.delete('owner');
  const before = h.commands.length;
  assert.equal((await h.call('GET', BASE, undefined, owner.jwt)).status, 401, 'original unexpired JWT must fail current-user check');
  assert.equal(h.commands.length, before, 'deleted identity reaches no recording storage');
  assert.ok(h.lookups() >= 10, 'Cognito standing is checked on every signed request');
  assert.ok(h.commands.some(c => c.constructor.name === 'PutObjectCommand' && c.input.IfNoneMatch === '*'), 'actual conditional S3 snapshot adapter writes');
}));

test('actual under-13 age correction forgets recording setup and rejects original JWT replay', () => fixture(async h => {
  const { jwt, id } = await h.account('age-correction');
  const setup = await h.ok('POST', `${BASE}/sessions`, { requestId: 'before-correction' }, jwt);
  await h.ok('POST', `${sessionPath(setup.sessionId)}/devices`, { role: 'front', kind: 'camera', ready: true, consentVersion: 1 }, jwt);
  const removed = await h.ok('PUT', '/v1/me/age', { month: 1, year: new Date().getUTCFullYear() - 5 }, jwt);
  assert.deepEqual(removed, { band: 'under13', removed: true });
  assert.equal(await h.athletes.get(id), null);
  assert.equal(await h.social.getProfile(id), null);
  assert.equal(h.users.has('age-correction'), false);
  const snapshots = [...h.objects.entries()].filter(([key]) => key.startsWith('workout-recording-state/'));
  assert.equal(snapshots.length, 1, 'actual S3 snapshot was exercised');
  const state = JSON.parse(snapshots[0][1].bytes.toString());
  assert.deepEqual(state.slots, []);
  assert.ok(Object.values(state.sessions).every(s => s.deleted && Object.keys(s.devices).length === 0), 'no participant/media metadata survives erasure');
  const commands = h.commands.length;
  for (const [method, path, body] of [['GET', BASE], ['POST', `${BASE}/sessions`, { requestId: 'replay' }], ['PUT', '/v1/me/age', { month: 1, year: 1990 }]]) {
    assert.equal((await h.call(method, path, body, jwt)).status, 401, 'original signed unexpired JWT cannot recreate the account');
  }
  assert.equal(h.commands.length, commands, 'denied replays never reach S3');
}));

test('DELETE /v1/me physically removes saved recording bytes before minimizing or deleting identity', () => fixture(async h => {
  const owner = await h.account('self-delete');
  const { key, chunkKey } = await h.saveRecording(owner);
  const before = h.deletionEvents.length;
  const result = await h.ok('DELETE', '/v1/me', undefined, owner.jwt);
  assert.equal(result.deleted, true);
  assert.equal(h.objects.has(key), false, 'self-account path awaits actual private video deletion');
  assert.equal(h.objects.has(chunkKey), false);
  const events = h.deletionEvents.slice(before);
  const mediaDelete = events.findIndex(e => e.kind === 'object' && e.key === key);
  const marker = events.findIndex(e => e.kind === 'marker' && e.athleteId === owner.id);
  const identity = events.findIndex(e => e.kind === 'identity' && e.username === 'self-delete');
  assert.ok(mediaDelete >= 0 && marker > mediaDelete && identity > marker, 'physical deletion precedes atomic minimization and Cognito invalidation');
  assert.deepEqual(events[identity].recordingKeys, [], 'no owned recording bytes remain at actual Cognito delete');
  assert.equal(await h.athletes.get(owner.id), null);
  const erased = await h.workerStore.read(owner.id);
  assert.deepEqual(erased.slots, []);
  assert.ok(Object.values(erased.sessions).every(s => s.deleted && Object.keys(s.devices).length === 0));
  assert.ok(h.schedules.some(s => s.Name.startsWith('ab-rec-clean-')), 'late-PUT retry remains durable after self-deletion');
  assert.equal((await h.call('GET', '/v1/me', undefined, owner.jwt)).status, 401);
}, {}, { exhaustedBudget: true }));

test('recording cleanup persistence failure prevents DELETE /v1/me finalization and allows signed retry', () => fixture(async h => {
  const owner = await h.account('self-delete-retry');
  const { key } = await h.saveRecording(owner);
  const before = h.deletionEvents.length;
  h.failRecordingStateWrites(true);
  const failed = await h.call('DELETE', '/v1/me', undefined, owner.jwt);
  assert.ok(failed.status >= 400, 'application cleanup failure is neither success nor identity-pending202');
  assert.notEqual(failed.body.deletionPending, true);
  assert.equal(h.objects.has(key), true, 'failed cleanup has not fabricated physical erasure');
  assert.equal(h.users.has('self-delete-retry'), true);
  assert.equal((await h.athletes.get(owner.id)).deleting, undefined, 'no irreversible deletion marker before cleanup');
  assert.ok(h.deletionEvents.slice(before).every(e => e.kind !== 'marker' && e.kind !== 'identity'));
  assert.equal((await h.call('GET', '/v1/me', undefined, owner.jwt)).status, 200, 'current credential remains usable for retry');
  h.failRecordingStateWrites(false);
  assert.equal((await h.ok('DELETE', '/v1/me', undefined, owner.jwt)).deleted, true);
  assert.equal(h.objects.has(key), false);
  assert.equal(h.users.has('self-delete-retry'), false);
}, {}, { exhaustedBudget: true }));

test('account export downloads own finalized video and unfinished chunks with analysis; deletion preserves B and the cost ledger', () => fixture(async h => {
  const a = await h.account('export-a'), b = await h.account('export-b');
  const savedA = await h.saveRecording(a), savedB = await h.saveRecording(b);
  // Trusted persisted synthetic measurements exercise export, not model inference.
  const analysis = { status: 'ready', observations: [{ metric: 'knee-flexion', value: 41, unit: 'degrees' }], pointer: null };
  await h.workerStore.transact(a.id, state => {
    state.sessions[savedA.sessionId].devices[savedA.deviceId].analysis = analysis;
  });
  async function unfinished(owner) {
    const { sessionId } = await h.ok('POST', `${BASE}/sessions`, { requestId: 'unfinished-export' }, owner.jwt);
    const { deviceId } = await h.ok('POST', `${sessionPath(sessionId)}/devices`,
      { role: 'front', kind: 'player', ready: true, consentVersion: 1 }, owner.jwt);
    await h.ok('POST', `${sessionPath(sessionId)}/start`, { requestId: 'unfinished-start', deviceId,
      fullPlaylist: true, playlistId: 'synthetic-playlist', queue: [{ songKey: 'synthetic:one' }] }, owner.jwt);
    const bytes = Buffer.from(`synthetic unfinished private camera bytes for ${owner.id}`);
    const declared = await h.ok('POST', `${devicePath(sessionId, deviceId)}/chunks`,
      { index: 0, byteSize: bytes.length, elapsedMs: 0, mimeType: 'video/webm' }, owner.jwt);
    const key = decodeURIComponent(new URL(declared.uploadUrl).pathname.slice(1));
    await h.workerClient.send(new PutObjectCommand({ Bucket: RUNTIME_ENV.RECORDINGS_BUCKET, Key: key, Body: bytes }));
    // Metadata without an uploaded object must not yield a broken download grant.
    const absent = await h.ok('POST', `${devicePath(sessionId, deviceId)}/chunks`,
      { index: 1, byteSize: 8, elapsedMs: 100, mimeType: 'video/webm' }, owner.jwt);
    return { sessionId, deviceId, key, bytes, absentKey: decodeURIComponent(new URL(absent.uploadUrl).pathname.slice(1)) };
  }
  const sourceA = await unfinished(a), sourceB = await unfinished(b);
  const snapshotKeyA = `workout-recording-state/${createHash('sha256').update(a.id).digest('hex')}.json`;
  const rawSnapshotA = () => JSON.parse(h.objects.get(snapshotKeyA).bytes.toString('utf8'));
  assert.deepEqual(rawSnapshotA().sessions[savedA.sessionId].devices[savedA.deviceId].analysis, analysis,
    'derived personal analysis exists in actual persisted S3 snapshot JSON before export');
  const ledger = structuredClone(await h.workerStore.read(PROJECT));
  const bState = structuredClone(await h.workerStore.read(b.id));
  const beforeExport = h.commands.length;
  const exported = await h.call('GET', '/v1/me/data', undefined, a.jwt);
  assert.equal(exported.status, 200);
  assert.equal(exported.headers['cache-control'], 'private, no-store');
  const data = exported.body;
  assert.deepEqual(data.recordings.sessions.map(s => s.id).sort(), [savedA.sessionId, sourceA.sessionId].sort());
  const savedMetadata = data.recordings.sessions.find(s => s.id === savedA.sessionId);
  assert.deepEqual(savedMetadata.devices[savedA.deviceId].analysis, analysis, 'personal derived analysis is in the actual account export');
  const ownFiles = data.files.filter(f => f.kind.startsWith('recording-'));
  assert.deepEqual(ownFiles.map(f => f.key).sort(), [savedA.key, sourceA.key].sort(), 'only physically present owned recording objects receive downloads');
  for (const [recording, kind] of [[savedA, 'recording-video'], [sourceA, 'recording-chunk']]) {
    const file = ownFiles.find(f => f.key === recording.key);
    assert.equal(file.kind, kind); assert.equal(file.sessionId, recording.sessionId); assert.equal(file.deviceId, recording.deviceId);
    assert.equal(file.expiresIn, 300);
    assert.ok(file.expiresAt > Date.now() && file.expiresAt <= Date.now() + 300000);
    assert.deepEqual(await h.downloadRecording(file.downloadUrl), recording.bytes, 'actual exported URL selects byte-identical private S3 object');
  }
  assert.equal(h.objects.has(savedA.chunkKey), false, 'finalizer has already removed original finalized source chunk');
  assert.ok(!ownFiles.some(f => [savedA.chunkKey, sourceA.absentKey, savedB.key, sourceB.key].includes(f.key)));
  assert.ok(h.commands.slice(beforeExport).some(c => c.constructor.name === 'HeadObjectCommand'), 'actual adapter checks object existence');
  assert.ok(!JSON.stringify(data).includes(b.id), 'A export does not expose B account/session data');
  assert.ok(!JSON.stringify(data).includes(PROJECT), 'project compute ledger is not personal export');
  const bExport = await h.ok('GET', '/v1/me/data', undefined, b.jwt);
  assert.deepEqual(bExport.files.filter(f => f.kind.startsWith('recording-')).map(f => f.key).sort(), [savedB.key, sourceB.key].sort());

  const deleted = await h.ok('DELETE', '/v1/me', undefined, a.jwt);
  assert.equal(deleted.deleted, true);
  for (const file of ownFiles) {
    assert.equal(h.objects.has(file.key), false);
    await assert.rejects(h.downloadRecording(file.downloadUrl), { name: 'NoSuchKey' }, 'old unversioned grant cannot retrieve removed current object');
  }
  const erased = await h.workerStore.read(a.id);
  assert.deepEqual(erased.slots, []);
  assert.ok(Object.values(erased.sessions).every(s => s.deleted && Object.keys(s.devices).length === 0), 'raw participant metadata and derived analysis are erased');
  assert.ok(!JSON.stringify(rawSnapshotA()).includes('knee-flexion'), 'actual persisted snapshot JSON no longer contains personal analysis after forget');
  for (const path of ['/v1/me', '/v1/me/data', BASE]) assert.equal((await h.call('GET', path, undefined, a.jwt)).status, 401);
  assert.deepEqual(await h.workerStore.read(b.id), bState, 'B private session/analysis state remains unchanged');
  for (const recording of [savedB, sourceB]) assert.deepEqual(h.objects.get(recording.key)?.bytes, recording.bytes);
  assert.equal((await h.call('GET', '/v1/me/data', undefined, b.jwt)).status, 200);
  assert.deepEqual(await h.workerStore.read(PROJECT), ledger, 'account export/removal preserves exact charged compute history');
}, {}, { exhaustedBudget: true }));

test('flat production capacity reaches create/start and signed chunk admission', () => fixture(async h => {
  const { jwt } = await h.account('capacity');
  const list = await h.ok('GET', BASE, undefined, jwt);
  const expected = { maxSessionBytes: 4 * 1024 ** 3, maxChunkBytes: 8 * 1024 ** 2, maxChunks: 8192, maxDurationMs: 3600000 };
  const setup = await h.ok('POST', `${BASE}/sessions`, { requestId: 'capacity' }, jwt);
  const id = setup.sessionId;
  const camera = await h.ok('POST', `${sessionPath(id)}/devices`, { role: 'front', kind: 'camera', ready: true, consentVersion: 1 }, jwt);
  const player = await h.ok('POST', `${sessionPath(id)}/devices`, { role: 'player', kind: 'player', ready: true, consentVersion: 1 }, jwt);
  const start = await h.ok('POST', `${sessionPath(id)}/start`, { requestId: 'start', deviceId: player.deviceId, fullPlaylist: true, playlistId: 'synthetic-playlist', queue: [{ songKey: 'synthetic:one' }] }, jwt);
  for (const response of [list, setup, start]) for (const [key, value] of Object.entries(expected)) assert.equal(response.limits[key], value, `${key} is a flat production default`);
  assert.equal(start.recordingId, id); assert.equal(start.reservedSlot, id);
  const chunk = await h.ok('POST', `${devicePath(id, camera.deviceId)}/chunks`, { index: 8191, byteSize: expected.maxChunkBytes, elapsedMs: 0, mimeType: 'video/webm' }, jwt);
  const signed = new URL(chunk.uploadUrl);
  assert.equal(signed.searchParams.get('X-Amz-Expires'), '300');
  assert.match(signed.searchParams.get('X-Amz-SignedHeaders'), /content-length/);
  assert.match(signed.searchParams.get('X-Amz-SignedHeaders'), /content-type/);
  assert.equal((await h.call('POST', `${devicePath(id, camera.deviceId)}/chunks`, { index: 8192, byteSize: 1, elapsedMs: 0, mimeType: 'video/webm' }, jwt)).status, 400);
}));

test('actual runtime SDK enqueue and monthly denial preserve manual-worker saves, three slots, replacement, playback, delete and under-13 erasure', () => fixture(async h => {
  const owner = await h.account('saved-owner'), other = await h.account('saved-other');
  const videoPath = join(h.root, 'synthetic-silent.webm');
  await promisify(execFile)('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=64x48:r=10',
    '-t', '1', '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-an', videoPath], { timeout: 30000 });
  const bytes = await readFile(videoPath), saved = [];
  for (let index = 0; index < 4; index++) {
    const setup = await h.ok('POST', `${BASE}/sessions`, { requestId: `save-${index}` }, owner.jwt);
    const id = setup.sessionId;
    const front = await h.ok('POST', `${sessionPath(id)}/devices`, { role: 'front', kind: 'camera', ready: true, consentVersion: 1 }, owner.jwt);
    const player = await h.ok('POST', `${sessionPath(id)}/devices`, { role: 'player', kind: 'player', ready: true, consentVersion: 1 }, owner.jwt);
    const start = await h.ok('POST', `${sessionPath(id)}/start`, { requestId: `start-${index}`, deviceId: player.deviceId,
      fullPlaylist: true, playlistId: 'synthetic-playlist', queue: [{ songKey: 'synthetic:one' }] }, owner.jwt);
    assert.equal(start.replacesId, index === 3 ? saved[0].id : null);
    for (const response of [setup, start]) {
      assert.equal(response.analysis.reason, 'monthly_compute_budget');
      assert.equal(response.analysis.status, 'unavailable');
      assert.equal(response.analysis.message, 'Analysis is paused this month.');
      assert.ok(response.analysis.nextMonthAtMs > Date.now());
      for (const field of ['charged', 'reserved', 'rate', 'providerId']) assert.equal(Object.hasOwn(response.analysis, field), false, 'budget warning contains no private ledger fields');
    }
    const chunks = [];
    const split = Math.ceil(bytes.length / 2);
    for (let part = 0; part < 2; part++) {
      const data = bytes.subarray(part * split, (part + 1) * split);
      const declaration = { index: part, byteSize: data.length, elapsedMs: part * 500, mimeType: 'video/webm' };
      const declared = await h.ok('POST', `${devicePath(id, front.deviceId)}/chunks`, declaration, owner.jwt);
      const key = decodeURIComponent(new URL(declared.uploadUrl).pathname.slice(1));
      // Browser S3 PUT represented only at the SDK transport boundary, no HTTP server.
      await h.workerClient.send(new PutObjectCommand({ Bucket: 'synthetic-recordings', Key: key, Body: data, ContentLength: data.length, ContentType: 'video/webm' }));
      chunks.push({ index: part, objectRef: declared.objectRef, byteSize: data.length, elapsedMs: declaration.elapsedMs });
    }
    await h.ok('POST', `${sessionPath(id)}/end`, { requestId: `end-${index}`, deviceId: player.deviceId, reason: 'complete', elapsedMs: 1000 }, owner.jwt);
    const manifest = { chunks, mimeType: 'video/webm', actualStartMs: start.startAtMs,
      actualEndMs: start.startAtMs + 1000, elapsedMs: 1000, clockUncertaintyMs: 20, pauses: [] };
    const job = { athleteId: owner.id, sessionId: id, deviceId: front.deviceId, kind: 'finalize' };
    const before = h.commands.length;
    const beforeSubmit = h.submissions.length;
    for (let retry = 0; retry < 2; retry++) {
      const result = await h.ok('POST', `${devicePath(id, front.deviceId)}/finalize`, manifest, owner.jwt);
      assert.equal(result.cameraCount, 0, 'Batch acceptance is not video finalization');
    }
    assert.equal(h.submissions.length, beforeSubmit + 1, 'real runtime submits finalizer once despite duplicate manifest');
    const submitted = h.submissions.at(-1);
    assert.equal(submitted.jobQueue, RUNTIME_ENV.RECORDINGS_FINALIZE_QUEUE_ARN);
    assert.deepEqual(submitted.parameters, { kind: 'finalize', athleteId: owner.id, sessionId: id, deviceId: front.deviceId });
    assert.equal(submitted.retryStrategy.attempts, 1);
    assert.ok(h.commands.slice(before).every(c => c.input.Key.startsWith('workout-recording-state/')), 'request path never reads chunks or uploads assembled video');
    const pending = (await h.workerStore.read(owner.id)).sessions[id].devices[front.deviceId];
    assert.deepEqual(pending.pendingFinalization.body, manifest, 'exact worker manifest is durable before successful enqueue acknowledgement');
    assert.equal(pending.cloudFinalization.id, submitted.jobId);
    assert.equal(pending.finalized, undefined);
    assert.deepEqual((await h.ok('GET', BASE, undefined, owner.jwt)).slots.map(s => s.id), saved.map(s => s.id), 'old slots survive pending replacement');
    if (index === 3) assert.equal((await h.call('GET', `${BASE}/${saved[0].id}/playback?view=front`, undefined, owner.jwt)).status, 200, 'oldest video remains available before replacement finalization');
    assert.equal((await h.worker().process(job)).processed, true, 'separate actual processor assembles silent media with ffprobe');
    assert.equal((await h.worker().process(job)).processed, false, 'identifier replay does not process twice');
    assert.deepEqual(await h.terminal(submitted.jobId), { handled: true }, 'real Lambda forwards authoritative Batch event before malformed HTTP body is parsed');
    assert.deepEqual(await h.terminal(submitted.jobId), { handled: true }, 'terminal delivery is replay-safe');
    assert.equal(h.submissions.length, beforeSubmit + 1, 'monthly-denied analysis never submits while cheap save succeeds');
    const feedback = await h.ok('GET', `${BASE}/${id}`, undefined, owner.jwt);
    assert.equal(feedback.analysis.reason, 'monthly_compute_budget');
    assert.equal(feedback.analysis.message, 'Analysis is paused this month.');
    assert.ok(h.schedules.some(s => s.Name.startsWith('ab-rec-clean-')), 'actual runtime schedules durable late-PUT cleanup');
    const cleanup = h.schedules.filter(s => s.Name.startsWith('ab-rec-clean-')).at(-1);
    assert.equal(cleanup.Target.RoleArn, RUNTIME_ENV.RECORDINGS_CLEANUP_ROLE_ARN);
    assert.equal(cleanup.Target.Arn, 'arn:aws:scheduler:::aws-sdk:batch:submitJob');
    assert.equal(cleanup.ActionAfterCompletion, 'DELETE');
    assert.deepEqual(JSON.parse(cleanup.Target.Input).Parameters, { kind: 'cleanup', athleteId: owner.id });
    saved.push({ id, key: pending.videoKey }); if (saved.length > 3) {
      const replaced = saved.shift();
      assert.equal((await h.call('GET', `${BASE}/${replaced.id}/playback?view=front`, undefined, owner.jwt)).status, 404);
      assert.equal(h.objects.has(replaced.key), false, 'replaced media deleted through actual S3 adapter');
    }
    await h.coldStart();
    const list = await h.ok('GET', BASE, undefined, owner.jwt);
    assert.deepEqual(list.slots.map(s => s.id), saved.map(s => s.id), 'cold Lambda retains exactly three durable slots');
    assert.equal(list.limit, 3);
    const playback = await h.ok('GET', `${BASE}/${id}/playback?view=front`, undefined, owner.jwt);
    const key = decodeURIComponent(new URL(playback.url).pathname.slice(1));
    assert.deepEqual(h.objects.get(key).bytes, bytes, 'real assembled playback object is byte-identical');
    assert.equal(new URL(playback.url).searchParams.get('X-Amz-Expires'), '300');
    assert.equal((await h.call('GET', `${BASE}/${id}/playback?view=front`, undefined, other.jwt)).status, 404);
    assert.equal((await h.ok('GET', `${BASE}/${id}`, undefined, owner.jwt)).analysis.status, 'unavailable', 'saved media never claims model readiness');
  }
  const last = saved.at(-1);
  await h.athletes.setTier(owner.id, 'free');
  assert.equal((await h.call('GET', `${BASE}/${last.id}/playback?view=front`, undefined, owner.jwt)).status, 200, 'downgrade retains private playback');
  await h.ok('DELETE', `${BASE}/${last.id}`, undefined, owner.jwt);
  assert.equal(h.objects.has(last.key), false, 'delete awaits actual private media removal after downgrade');
  await h.coldStart();
  assert.deepEqual((await h.ok('GET', BASE, undefined, owner.jwt)).slots.map(s => s.id), saved.slice(0, -1).map(s => s.id));
  assert.equal((await h.call('GET', `${BASE}/${last.id}/playback?view=front`, undefined, owner.jwt)).status, 404);

  const remaining = saved.slice(0, -1);
  assert.equal(remaining.length, 2);
  for (const r of remaining) assert.equal(h.objects.has(r.key), true, 'saved private video exists before age correction');
  const removed = await h.ok('PUT', '/v1/me/age', { month: 1, year: new Date().getUTCFullYear() - 5 }, owner.jwt);
  assert.deepEqual(removed, { band: 'under13', removed: true });
  for (const r of remaining) assert.equal(h.objects.has(r.key), false, 'recordings.forget removes saved private videos through real S3 adapter');
  assert.equal([...h.objects.keys()].some(key => key.startsWith('workout-recordings/')), false, 'neither chunks nor saved video remain');
  assert.equal(await h.athletes.get(owner.id), null);
  assert.equal(await h.social.getProfile(owner.id), null);
  assert.equal(h.users.has('saved-owner'), false, 'actual Lambda Cognito removal executed');
  const erased = await h.workerStore.read(owner.id);
  assert.deepEqual(erased.slots, []);
  assert.ok(Object.values(erased.sessions).every(s => s.deleted && Object.keys(s.devices).length === 0), 'saved participant and video references erased');
  await h.coldStart();
  const beforeReplay = h.commands.length;
  for (const [method, path, body] of [
    ['GET', '/v1/me'], ['GET', BASE], ['GET', `${BASE}/${remaining[0].id}/playback?view=front`],
    ['POST', `${BASE}/sessions`, { requestId: 'erased-recreate' }], ['PUT', '/v1/me/age', { month: 1, year: 1990 }],
  ]) assert.equal((await h.call(method, path, body, owner.jwt)).status, 401, 'same original unexpired JWT is rejected after saved-recording erasure');
  assert.equal(h.commands.length, beforeReplay, 'erased-user JWT replays never touch recording S3');
  const ledger = (await h.workerStore.read(PROJECT)).analysisAdmission;
  assert.equal(ledger.months[new Date().toISOString().slice(0, 7)].charged, 10000000, 'prior charged history is preserved, never replaced with synthetic settlement');
  assert.equal(ledger.months[new Date().toISOString().slice(0, 7)].reserved, 0);
  assert.deepEqual(ledger.jobs, {}, 'monthly denial creates no model reservation');
}, {}, { exhaustedBudget: true }));

test('real provider event admits analysis once and missing trusted ECS timing keeps the reservation held', () => fixture(async h => {
  const { jwt, id: athleteId } = await h.account('provider-events');
  const videoPath = join(h.root, 'provider-silent.webm');
  await promisify(execFile)('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=green:s=64x48:r=10',
    '-t', '1', '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-an', videoPath], { timeout: 30000 });
  const bytes = await readFile(videoPath);
  const setup = await h.ok('POST', `${BASE}/sessions`, { requestId: 'provider-save' }, jwt), sessionId = setup.sessionId;
  const camera = await h.ok('POST', `${sessionPath(sessionId)}/devices`, { role: 'front', kind: 'player', ready: true, consentVersion: 1 }, jwt);
  const deviceId = camera.deviceId;
  const started = await h.ok('POST', `${sessionPath(sessionId)}/start`, { requestId: 'provider-start', deviceId,
    fullPlaylist: true, playlistId: 'synthetic-playlist', queue: [{ songKey: 'synthetic:one' }] }, jwt);
  const chunk = await h.ok('POST', `${devicePath(sessionId, deviceId)}/chunks`, { index: 0, byteSize: bytes.length, elapsedMs: 0, mimeType: 'video/webm' }, jwt);
  await h.workerClient.send(new PutObjectCommand({ Bucket: 'synthetic-recordings', Key: decodeURIComponent(new URL(chunk.uploadUrl).pathname.slice(1)), Body: bytes }));
  await h.ok('POST', `${sessionPath(sessionId)}/end`, { requestId: 'provider-end', deviceId, reason: 'complete', elapsedMs: 1000 }, jwt);
  await h.ok('POST', `${devicePath(sessionId, deviceId)}/finalize`, { chunks: [{ index: 0, objectRef: chunk.objectRef, byteSize: bytes.length, elapsedMs: 0 }],
    mimeType: 'video/webm', actualStartMs: started.startAtMs, actualEndMs: started.startAtMs + 1000, elapsedMs: 1000, clockUncertaintyMs: 20, pauses: [] }, jwt);
  const finalize = h.submissions.at(-1);
  assert.equal(finalize.parameters.kind, 'finalize');
  assert.deepEqual(await h.event({ source: 'aws.batch', 'detail-type': 'Batch Job State Change', detail: { jobId: finalize.jobId, status: 'SUCCEEDED' } }), { handled: false }, 'untrusted event cannot promote nonterminal authoritative provider job');
  await h.worker().process({ athleteId, sessionId, deviceId, kind: 'finalize' }); // Explicit manual cheap worker; NO model execution.
  const authoritative = h.providerJobs.get(finalize.jobId), originalQueue = authoritative.jobQueue;
  authoritative.jobQueue = 'foreign-queue';
  assert.deepEqual(await h.terminal(finalize.jobId), { handled: false }, 'foreign authoritative queue cannot enter dispatcher');
  authoritative.jobQueue = originalQueue;
  assert.deepEqual(await h.terminal(finalize.jobId), { handled: true });
  const analyze = h.submissions.at(-1);
  assert.equal(h.submissions.length, 2);
  assert.equal(analyze.parameters.kind, 'analyze');
  assert.equal(analyze.jobQueue, RUNTIME_ENV.RECORDINGS_ANALYZE_QUEUE_ARN);
  assert.deepEqual(analyze.parameters, { kind: 'analyze', athleteId, sessionId, deviceId });
  assert.equal((await h.ok('GET', `${BASE}/${sessionId}`, undefined, jwt)).analysis.status, 'queued');
  const deadline = h.schedules.find(s => s.Name === `ab-rec-deadline-${analyze.jobId}`);
  assert.equal(deadline.Target.RoleArn, RUNTIME_ENV.RECORDINGS_DEADLINE_ROLE_ARN);
  assert.equal(deadline.Target.Arn, 'arn:aws:scheduler:::aws-sdk:batch:terminateJob');
  assert.deepEqual(JSON.parse(deadline.Target.Input), { JobId: analyze.jobId, Reason: 'Recording end-to-end deadline' });
  const before = structuredClone((await h.workerStore.read(PROJECT)).analysisAdmission);
  assert.ok(before.active); assert.equal(Object.keys(before.jobs).length, 1);
  assert.equal(before.months[new Date().toISOString().slice(0, 7)].reserved, 28 * 7200);
  assert.deepEqual(await h.terminal(analyze.jobId), { handled: true, held: 'missing_trusted_timing' });
  const taskArn = 'arn:aws:ecs:us-east-1:000000000000:task/synthetic-recordings/task-one';
  h.providerJobs.get(analyze.jobId).container.taskArn = taskArn;
  h.tasks.set(taskArn, { taskArn, lastStatus: 'STOPPED', cpu: '2048', memory: '4096' }); // Legitimate resources, deliberately NO provider timing; never manufacture a bill.
  assert.deepEqual(await h.terminal(analyze.jobId), { handled: true, held: 'missing_trusted_timing' });
  const describe = h.cloudCommands.find(c => c.constructor.name === 'DescribeTasksCommand');
  assert.equal(describe.input.cluster, 'arn:aws:ecs:us-east-1:000000000000:cluster/synthetic-recordings');
  assert.deepEqual((await h.workerStore.read(PROJECT)).analysisAdmission, before, 'terminal status alone never settles missing provider billing time');
  await h.terminal(finalize.jobId);
  assert.equal(h.submissions.length, 2, 'replayed provider events never resubmit an admitted job');
  const next = await h.ok('POST', `${BASE}/sessions`, { requestId: 'busy-but-saving' }, jwt);
  assert.equal(next.analysis.reason, 'analysis_busy', 'global active reservation remains advisory to saving');
  await h.ok('GET', `${BASE}/${sessionId}/playback?view=front`, undefined, jwt);
}));

// Production fixes the approved capacity and budget. Stored settings still reach
// the actual runtime, but cannot replace its trusted capacity limits.
test('locked runtime capacity cannot be overridden by stored settings and remains frozen per session', () => fixture(async h => {
  const { jwt, id: athleteId } = await h.account('configured');
  const expected = { maxSessionBytes: 4 * 1024 ** 3, maxChunkBytes: 8 * 1024 ** 2, maxChunks: 8192, maxDurationMs: 3600000 };
  const setup = await h.ok('POST', `${BASE}/sessions`, { requestId: 'configured' }, jwt);
  const adminSettings = await h.ok('GET', '/v1/admin/settings', undefined, 'synthetic-admin');
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(setup.limits[key], value, 'stored settings cannot lower locked runtime capacity');
    assert.equal(adminSettings[`recordings.${key}`], setup.limits[key], 'admin settings match actual controller limits');
  }
  const updated = await h.ok('PUT', '/v1/admin/settings', { reason: 'Synthetic recording settings regression',
    changes: { 'recordings.maxSessionBytes': 8 * 1024 ** 3, 'recordings.maxChunkBytes': 16 * 1024 ** 2,
      'recordings.maxChunks': 16384, 'recordings.maxDurationMs': 7200000, 'tiers.paid.dailyNewSongs': 23 } }, 'synthetic-admin');
  assert.equal(updated['tiers.paid.dailyNewSongs'], 23, 'runtime wrapper preserves original settings.set and unrelated settings');
  const player = await h.ok('POST', `${sessionPath(setup.sessionId)}/devices`, { role: 'front', kind: 'player', ready: true, consentVersion: 1 }, jwt);
  const started = await h.ok('POST', `${sessionPath(setup.sessionId)}/start`, { requestId: 'configured-start', deviceId: player.deviceId, fullPlaylist: true, playlistId: 'synthetic-playlist', queue: [{ songKey: 'synthetic:one' }] }, jwt);
  const listed = await h.ok('GET', BASE, undefined, jwt);
  await h.coldStart();
  await h.ok('GET', BASE, undefined, jwt);
  const currentAdminSettings = await h.ok('GET', '/v1/admin/settings', undefined, 'synthetic-admin');
  assert.equal(currentAdminSettings['tiers.paid.dailyNewSongs'], 23, 'unrelated setting survives cold init');
  const persisted = (await h.workerStore.read(athleteId)).sessions[setup.sessionId];
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(started.limits[key], value, 'existing session remains fixed after settings change');
    assert.equal(listed.limits[key], value, 'stored settings cannot raise locked runtime capacity');
    assert.equal(updated[`recordings.${key}`], value, 'admin settings response uses the same fixed profile');
    assert.equal(currentAdminSettings[`recordings.${key}`], listed.limits[key], 'admin settings still match controller after stored changes and cold init');
    assert.equal(persisted.limits[key], value, 'accepted limits persist across Lambda cold init');
  }
}, { 'recordings.maxSessionBytes': 777777777, 'recordings.maxChunkBytes': 123456, 'recordings.maxChunks': 333, 'recordings.maxDurationMs': 1800000 }));
