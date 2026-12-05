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
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { createS3WorkoutRecordingStore, createS3WorkoutRecordingMedia } from '../src/workout-recording-storage.js';
import { createWorkoutRecordingProcessor } from '../../aerobeat-bsgen-service/src/domain/workout-recording-processor.js';
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { suite, test } from '../scripts/run-tests.js';
import { createDynamoAthleteStore, createS3BlobStore } from '../src/index.js';
import { createLocalSocialStore, createLocalSettingsStore, createLocalPlaylistStore } from '../../aerobeat-bsgen-service/src/local/settings-picks.js';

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
let serial = 0;
async function fixture(fn, configuration = {}) {
  const root = await mkdtemp(join(tmpdir(), 'recording-lambda-'));
  const env = { ...process.env }, oldFetch = globalThis.fetch;
  const oldS3 = S3Client.prototype.send, oldCognito = CognitoIdentityProviderClient.prototype.send;
  const items = new Map(), objects = new Map(), commands = [], users = new Set();
  const globalKey = `__recordingCompositionStores${serial++}`;
  let hooks, lookups = 0;
  try {
    // No credential/provider chain or network is permitted in this fixture.
    for (const key of ['ADMIN_SECRET_ARN', 'STRIPE_SECRET_ARN', 'SESSION_SECRET_ARN', 'WORKER_LAUNCH_TEMPLATE']) delete process.env[key];
    Object.assign(process.env, { BUCKET: 'synthetic-recordings', USER_POOL_ID: POOL,
      USER_POOL_CLIENT_ID: CLIENT, AWS_REGION: 'us-east-1', AWS_ACCESS_KEY_ID: 'synthetic',
      AWS_SECRET_ACCESS_KEY: 'synthetic-not-a-live-key', AWS_EC2_METADATA_DISABLED: 'true', ADMIN_TOKEN: 'synthetic-admin' });
    globalThis.fetch = async url => {
      assert.equal(String(url), `https://cognito-idp.us-east-1.amazonaws.com/${POOL}/.well-known/jwks.json`, 'unexpected network request');
      return new Response(JSON.stringify({ keys: [jwk] }));
    };
    CognitoIdentityProviderClient.prototype.send = async function(command) {
      assert.equal(command.input.UserPoolId, POOL);
      if (command.constructor.name === 'AdminDeleteUserCommand') { users.delete(command.input.Username); return {}; }
      assert.equal(command.constructor.name, 'AdminGetUserCommand'); lookups++;
      if (!users.has(command.input.Username)) throw Object.assign(Error('synthetic deleted user'), { name: 'UserNotFoundException' });
      return { Enabled: true, UserAttributes: [{ Name: 'sub', Value: command.input.Username }] };
    };
    S3Client.prototype.send = async function(command) {
      const x = command.input; commands.push(command);
      assert.equal(x.Bucket, 'synthetic-recordings');
      switch (command.constructor.name) {
        case 'GetObjectCommand': {
          const entry = objects.get(x.Key);
          if (!entry) throw Object.assign(Error('synthetic absent object'), { name: 'NoSuchKey' });
          return { Body: Readable.from([entry.bytes]), ContentLength: entry.bytes.length, ETag: entry.etag };
        }
        case 'PutObjectCommand': {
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
        case 'DeleteObjectCommand': objects.delete(x.Key); return {};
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
        case 'DeleteCommand': items.delete(key); return {};
        default: throw Error(`Unexpected Dynamo transport operation ${command.constructor.name}`);
      }
    } };
    const athletes = createDynamoAthleteStore({ table: 'synthetic-athletes', doc });
    const social = createLocalSocialStore({ root }), settings = createLocalSettingsStore({ root });
    await settings.set(configuration);
    const stores = { athletes, social, settings, playlistStore: createLocalPlaylistStore({ root }),
      blobs: createS3BlobStore({ bucket: 'synthetic-recordings' }) };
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
    await fn({ call, ok, account, athletes, social, settings, objects, commands, users, root,
      worker, workerStore, workerClient, lookups: () => lookups,
      async coldStart() { handler = await loadLambda(); } });
  } finally {
    hooks?.deregister(); delete globalThis[globalKey]; globalThis.fetch = oldFetch;
    S3Client.prototype.send = oldS3; CognitoIdentityProviderClient.prototype.send = oldCognito;
    for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
    Object.assign(process.env, env);
    await rm(root, { recursive: true, force: true });
  }
}

suite('recordings through actual Lambda composition (source-only)');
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

test('unconfigured dispatch preserves manifests; manual real worker saves three slots, durable replacement, playback, delete and under-13 erasure', () => fixture(async h => {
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
    for (let retry = 0; retry < 2; retry++) {
      const result = await h.call('POST', `${devicePath(id, front.deviceId)}/finalize`, manifest, owner.jwt);
      assert.equal(result.status, 503, 'missing production consumer must not run inline assembly');
      assert.equal(result.body.code, 'compute_unavailable');
    }
    assert.ok(h.commands.slice(before).every(c => c.input.Key.startsWith('workout-recording-state/')), 'request path never reads chunks or uploads assembled video');
    const pending = (await h.workerStore.read(owner.id)).sessions[id].devices[front.deviceId];
    assert.deepEqual(pending.pendingFinalization.body, manifest, 'exact retryable manifest is durable despite dispatch503');
    assert.equal(pending.finalized, undefined);
    assert.deepEqual((await h.ok('GET', BASE, undefined, owner.jwt)).slots.map(s => s.id), saved.map(s => s.id), 'old slots survive pending replacement');
    if (index === 3) assert.equal((await h.call('GET', `${BASE}/${saved[0].id}/playback?view=front`, undefined, owner.jwt)).status, 200, 'oldest video remains available before replacement finalization');
    assert.equal((await h.worker().process(job)).processed, true, 'separate actual processor assembles silent media with ffprobe');
    assert.equal((await h.worker().process(job)).processed, false, 'identifier replay does not process twice');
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
}));

test('stored capacity overrides survive composition and freeze at create', () => fixture(async h => {
  const { jwt } = await h.account('configured');
  const setup = await h.ok('POST', `${BASE}/sessions`, { requestId: 'configured' }, jwt);
  for (const [key, value] of Object.entries({ maxSessionBytes: 777777777, maxChunkBytes: 123456, maxChunks: 333, maxDurationMs: 1800000 })) assert.equal(setup.limits[key], value);
  await h.settings.set({ 'recordings.maxSessionBytes': 999999999 });
  const player = await h.ok('POST', `${sessionPath(setup.sessionId)}/devices`, { role: 'front', kind: 'player', ready: true, consentVersion: 1 }, jwt);
  const started = await h.ok('POST', `${sessionPath(setup.sessionId)}/start`, { requestId: 'configured-start', deviceId: player.deviceId, fullPlaylist: true, playlistId: 'synthetic-playlist', queue: [{ songKey: 'synthetic:one' }] }, jwt);
  assert.equal(started.limits.maxSessionBytes, 777777777, 'session retains accepted effective capacity');
  assert.equal((await h.ok('GET', BASE, undefined, jwt)).limits.maxSessionBytes, 999999999, 'new operations see current override');
}, { 'recordings.maxSessionBytes': 777777777, 'recordings.maxChunkBytes': 123456, 'recordings.maxChunks': 333, 'recordings.maxDurationMs': 1800000 }));
