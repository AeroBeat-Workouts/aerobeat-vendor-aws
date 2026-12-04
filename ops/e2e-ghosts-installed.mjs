#!/usr/bin/env node
/**
 * SOURCE-ONLY operator proof for fbe96 / .plans/2026-12-03-ghosts-deployment.md.
 * AWS_PROFILE=aerobeat node ops/e2e-ghosts-installed.mjs --run-owned
 * Parent alone runs; default/help returns before ALL imports/credentials/network.
 * Two fresh SUPPRESS actors only. Supported age/profile/request/accept/consent and
 * tier APIs, never direct friendship/consent/ghost seeds. Numeric fixture mirrors
 * .backend2-ghosts/test/helpers/ghost-fixtures.js, NOT a physical athlete recording.
 * Secrets/JWTs/recipients/handles/codes/private bodies/signed URLs stay in memory;
 * no subprocess, files, raw errors, email/audio/video/picks/generation or flags.
 * Withdrawal denies NEW reads, not previously issued one-hour GET URLs. Pending
 * PUT grants also retain normal one-hour expiry; never reuse one after cleanup.
 * Account erasure deletes current objects, but is not retrospective grant expiry.
 */
const args = process.argv.slice(2);
if (!args.includes('--run-owned') || args.includes('--help')) {
  console.log('Opt-in: AWS_PROFILE=aerobeat node ops/e2e-ghosts-installed.mjs --run-owned');
  console.log('Two fresh actors; synthetic numeric bytes; current Friends; one-hour URL/late-PUT caveats; exact cleanup.');
  process.exit(0);
}
if (args.some(arg => arg !== '--run-owned')) { console.error('Unsupported option'); process.exit(2); }
const { randomBytes, createHash } = await import('node:crypto');
const { isDeepStrictEqual } = await import('node:util');
const { gzipSync } = await import('node:zlib');
process.env.AWS_PROFILE ||= 'aerobeat';
const BASE = 'https://api.aerobeat-workouts.com', REGION = 'us-east-1';
const POOL = 'us-east-1_5vfqfRKzQ', CLIENT = '7nrgqs49odsj1g0lf8n9h0m5rr';
const nonce = randomBytes(12).toString('hex'), actors = [], registered = [], ghosts = [];
const result = { caseId: `ghosts-${nonce}`, status: 'PENDING', assertions: [], http: [], cleanup: [], urlLifetimeSeconds: 3600 };
let sdk, doc, cognito, secret, s3, admin, phase = 'initialize', oldGetUrl;
const table = name => `aerobeat-${name}`;
const username = role => `success+ghosts${nonce}${role}@simulator.amazonses.com`;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function check(ok, assertion) {
  result.assertions.push({ assertion, pass: Boolean(ok) });
  if (!ok) { const error = new Error(); error.name = 'AssertionFailed'; throw error; }
}
function safeClass(e) {
  return ['AssertionFailed', 'TypeError', 'AbortError', 'TimeoutError', 'ConditionalCheckFailedException', 'ValidationException', 'AccessDeniedException', 'UserNotFoundException', 'CredentialsProviderError'].includes(e?.name) ? e.name : 'OperationFailed';
}
function register(name, key, indexOwner) { if (!registered.some(r => r.name === name && isDeepStrictEqual(r.key, key))) registered.push({ name, key, ...(indexOwner ? { indexOwner } : {}) }); }
async function get(name, key) { return (await doc.send(new sdk.GetCommand({ TableName: table(name), Key: key, ConsistentRead: true }))).Item; }
async function rows(name, field, value) {
  const out = []; let start;
  do {
    const page = await doc.send(new sdk.QueryCommand({ TableName: table(name), ConsistentRead: true, KeyConditionExpression: '#k = :v',
      ExpressionAttributeNames: { '#k': field }, ExpressionAttributeValues: { ':v': value }, ExclusiveStartKey: start }));
    out.push(...(page.Items ?? [])); start = page.LastEvaluatedKey;
  } while (start);
  return out;
}
async function notificationKeys(a) {
  const out = []; let start;
  do {
    const page = await doc.send(new sdk.QueryCommand({ TableName: table('social'), ConsistentRead: true, KeyConditionExpression: 'pk = :pk',
      FilterExpression: '#d.#a = :a', ProjectionExpression: 'pk, sk', ExpressionAttributeNames: { '#d': 'd', '#a': 'athleteId' },
      ExpressionAttributeValues: { ':pk': 'notifyq', ':a': a.aid }, ExclusiveStartKey: start }));
    out.push(...(page.Items ?? [])); start = page.LastEvaluatedKey;
  } while (start);
  return out;
}
async function discover(a) {
  if (!a.aid) return;
  for (const row of await rows('social', 'pk', `ath#${a.aid}`)) register('social', { pk: row.pk, sk: row.sk });
  for (const row of await notificationKeys(a)) register('social', row);
  // Key-only filtered discovery covers actual profile claims and exact per-actor
  // lookup/request counters, including partial setup. Never return foreign data.
  let start;
  do {
    const page = await doc.send(new sdk.ScanCommand({ TableName: table('social'), ConsistentRead: true,
      FilterExpression: '#a = :a OR begins_with(pk, :look) OR begins_with(pk, :req)', ProjectionExpression: 'pk, sk, #a',
      ExpressionAttributeNames: { '#a': 'athleteId' }, ExpressionAttributeValues: { ':a': a.aid, ':look': `look#${a.aid}#`, ':req': `req#${a.aid}#` }, ExclusiveStartKey: start }));
    for (const row of page.Items ?? []) register('social', { pk: row.pk, sk: row.sk }, row.athleteId === a.aid ? a.aid : undefined);
    start = page.LastEvaluatedKey;
  } while (start);
}
async function request(actor, method, path, body) {
  const bearer = actor === 'admin' ? admin : actor?.token;
  const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(35000) });
  let data; try { data = await r.json(); } catch { data = null; }
  result.http.push({ role: actor === 'admin' ? 'admin' : actor?.role ?? 'guest', operation: phase, method, status: r.status });
  return { status: r.status, data, headers: r.headers };
}
async function api(actor, method, path, body, expected = 200) {
  const r = await request(actor, method, path, body);
  // Discover random profile/notification/index IDs before response assertions.
  if (method !== 'GET' && actor !== 'admin' && actors.some(a => a.aid)) for (const a of actors) await discover(a);
  check(r.status === expected, `${phase} HTTP${expected}`); return r.data;
}
async function newActor(role) {
  const a = { role }; actors.push(a); // Register mutation intention before Cognito.
  phase = `create-suppressed-${role}`;
  const created = await cognito.send(new sdk.AdminCreateUserCommand({ UserPoolId: POOL, Username: username(role), MessageAction: 'SUPPRESS',
    UserAttributes: [{ Name: 'email', Value: username(role) }, { Name: 'email_verified', Value: 'true' }] }));
  a.sub = created.User.Attributes.find(x => x.Name === 'sub')?.Value;
  check(typeof a.sub === 'string', 'fresh Cognito sub registered');
  phase = `authenticate-${role}`;
  const password = randomBytes(32).toString('base64url') + '!9aA';
  await cognito.send(new sdk.AdminSetUserPasswordCommand({ UserPoolId: POOL, Username: username(role), Password: password, Permanent: true }));
  a.token = (await cognito.send(new sdk.InitiateAuthCommand({ ClientId: CLIENT, AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: username(role), PASSWORD: password } }))).AuthenticationResult.IdToken;
  const me = await request(a, 'GET', '/v1/me'); a.aid = me.data?.athleteId;
  check(me.status === 200 && typeof a.aid === 'string' && me.data.tier === 'free', 'fresh actor identity registered and real Free');
  phase = `adult-Friends-${role}`;
  const age = await api(a, 'PUT', '/v1/me/age', { month: 1, year: 1990 });
  check(age.band === 'adult' && age.profile?.enabled === true, 'normal adult setup enables Friends');
  return a;
}
async function tier(a, value) {
  phase = `own-tier-${a.role}-${value}`;
  await api('admin', 'POST', `/v1/admin/athletes/${a.aid}/tier`, { tier: value, reason: 'Owned synthetic Ghosts current-tier test; no Stripe operation' });
  check((await api(a, 'GET', '/v1/me')).tier === value, 'same bearer resolves authoritative current tier');
}
function fixture() {
  // Explicitly SYNTHETIC numeric camera protocol, same small fixture shape as HTTP
  // contract tests. No camera/video frames, real person, audio or physical run.
  const root = () => ({ schema: 'aerobeat/ab_judgement_capture', version: 2, capturedAt: '2026-12-03T00:00:00Z', build: {}, song: { packageId: 'synthetic-song' }, run: { purpose: 'play', state: 'completed' }, options: {}, summary: {}, judgements: [], movement: null });
  const calibration = { schema: 'aerobeat/calibration_model', version: 1, grid: {}, subgrid: {}, interpretation: {}, bounds: null, normalizedNoseBaseline: null };
  const header = root(), initial = root(); initial.run.state = 'calibrating';
  const metadata = { capture: initial, configuration: { synthetic: true }, equipment: {}, equipmentIdentity: {}, initialCalibrationModel: calibration };
  const data = { inputs: [{ schema: 'aerobeat/body_grid_service_snapshot', version: 1, calibration: {}, tracking: {}, anchors: [], entries: [] }],
    rawPoses: [{ sourceId: 'synthetic-camera', timestampMs: 10, mirrored: false, landmarks: [{ name: 'nose', x: .5, y: .4, confidence: 1 }] }],
    models: [calibration], configurations: [{ synthetic: true }], equipmentHeaders: [], equipment: [], observations: [[10, 0, 0, 0, 0]],
    ticks: [[10, .01, 1, 1, 0, -1, 0, 0, 0, 1000, 0]], metadata: [metadata], states: ['playing'] };
  const counts = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));
  header.movement = { schema: 'aerobeat/play_movement_recording', version: 2, coordinateSpaces: { raw: 'camera_preview_top_left', calibrated: 'athlete_top_left', equipment: 'judge_world' },
    tickFields: ['timestampMs', 'audioContextSeconds', 'audioPositionSeconds', 'audioPlaying', 'inputIndex', 'equipmentIndex', 'rawPoseIndex', 'modelIndex', 'configurationIndex', 'renderTimelineMs', 'stateIndex'],
    observationFields: ['timestampMs', 'inputIndex', 'rawPoseIndex', 'modelIndex', 'configurationIndex'], equipmentValueFields: ['x', 'y', 'z', 'scale', 'qx', 'qy', 'qz', 'qw'],
    status: 'completed', reason: null, complete: true, finalSessionState: 'completed', tickCount: 1, measuredFrames: 1,
    estimatedBytes: 1000, pendingBytes: 0, pendingHighWaterBytes: 1000, storedBytes: 500, metadata, states: data.states, counts };
  return gzipSync([{ type: 'header', format: 'aerobeat-movement-jsonl', version: 1, header },
    ...Object.entries(data).flatMap(([table, values]) => values.map((row, index) => ({ type: 'row', table, index, row }))),
    { type: 'footer', counts, complete: true }].map(e => JSON.stringify(e)).join('\n') + '\n');
}
async function bytesAt(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(35000) });
  return { status: r.status, bytes: Buffer.from(await r.arrayBuffer()) }; // URL never leaves memory.
}
async function run() {
  sdk = { ...await import('@aws-sdk/client-cognito-identity-provider'), ...await import('@aws-sdk/client-secrets-manager'), ...await import('@aws-sdk/client-s3'), ...await import('@aws-sdk/lib-dynamodb') };
  const { DynamoDBClient } = await import('@aws-sdk/client-dynamodb');
  doc = sdk.DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));
  cognito = new sdk.CognitoIdentityProviderClient({ region: REGION }); secret = new sdk.SecretsManagerClient({ region: REGION }); s3 = new sdk.S3Client({ region: REGION });
  admin = (await secret.send(new sdk.GetSecretValueCommand({ SecretId: 'aerobeat-admin-token' }))).SecretString;
  phase = 'verify-no-generic-delivery';
  const settings = await api('admin', 'GET', '/v1/admin/settings');
  check(settings['notify.email.enabled'] !== true && settings['notify.sms.enabled'] !== true, 'generic mail/SMS remain OFF, never dispatched or changed');
  const owner = await newActor('owner'), friend = await newActor('friend');
  phase = 'normal-owner-handle';
  const profile = await api(owner, 'PUT', '/v1/friends/me', { handle: 'qaGhostFixture', enabled: true, searchable: true });
  check(typeof profile.handle === 'string', 'normal searchable owner handle registered');
  async function befriend() {
    // Handle route avoids automatic code/invite referral bookkeeping. Still the
    // normal human request/accept protocol; no direct graph/consent writes.
    phase = 'normal-Friend-request'; await api(friend, 'POST', '/v1/friends/requests', { handle: profile.handle });
    phase = 'normal-Friend-accept'; check((await api(owner, 'POST', `/v1/friends/requests/${friend.aid}/accept`, {})).friends === true, 'both fresh actors consent through supported Friends routes');
  }
  await befriend();
  const bytes = fixture();
  const compatibleIdentity = { package: `synthetic-${nonce}`, variant: 'original', chart: 'Expert', mode: 'flow', ruleset: 'v1', recipe: 'synthetic-r1', mapHash: `synthetic-${nonce}`, scoreIdentityHash: `synthetic-${nonce}`, modifiers: [], inputKind: 'camera', gameSetup: { equipment: 'wrist' } };
  const requestId = `synthetic-${nonce}`, id = hash(JSON.stringify([owner.aid, requestId]));
  const ghost = { id, owner: owner.aid, pendingKey: `ghosts/pending/${id}.gz`, objectKey: `ghosts/published/${id}.gz` };
  ghosts.push(ghost); // Known deterministic ID/keys BEFORE create or PUT.
  for (const sk of ['meta', 'withdrawn']) register('social', { pk: `ghost#${id}`, sk });
  register('social', { pk: `ath#${owner.aid}`, sk: `ghost#${id}` });
  phase = 'normal-per-run-consent-create';
  const created = await api(owner, 'POST', '/v1/ghosts', { requestId, shareWithFriends: true, completed: true,
    format: 'aerobeat/play_movement_recording', schemaVersion: 2, byteSize: bytes.length, compatibleIdentity, score: 123 }, 201);
  const uploadUrl = created.uploadUrl; // Never logged or persisted.
  const parsed = new URL(uploadUrl); ghost.bucket = parsed.hostname.split('.')[0];
  check(created.ghostId === id && created.expiresIn === 3600 && /^aerobeat-charts-\d+$/.test(ghost.bucket)
    && decodeURIComponent(parsed.pathname.slice(1)) === ghost.pendingKey, 'normal upload grant matches registered own private object and one-hour lifetime');
  phase = 'private-numeric-PUT';
  const uploaded = await fetch(uploadUrl, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: bytes, signal: AbortSignal.timeout(35000) });
  await uploaded.arrayBuffer(); check(uploaded.status === 200, 'actual size-locked private PUT accepted synthetic numeric bytes');
  phase = 'normal-complete';
  check((await api(owner, 'POST', `/v1/ghosts/${id}/complete`, {})).published === true, 'actual installed validator publishes numeric fixture');
  phase = 'own-private-list';
  const listed = await request(owner, 'GET', '/v1/ghosts');
  check(listed.status === 200 && listed.headers.get('cache-control') === 'private, no-store'
    && listed.data.ghosts.length === 1 && listed.data.ghosts[0].ghostId === id && listed.data.ghosts[0].published === true
    && listed.data.ghosts[0].downloadUrl === undefined && isDeepStrictEqual(listed.data.ghosts[0].compatibleIdentity, compatibleIdentity), 'owner lists real published ID/identity without movement URL');
  phase = 'Free-Friend-denied';
  await api(friend, 'POST', '/v1/friends/ghosts/find', { compatibleIdentity }, 403);
  await api(friend, 'GET', `/v1/ghosts/${id}`, undefined, 403);
  await tier(friend, 'paid');
  async function find() { phase = 'current-paid-Friend-find'; return api(friend, 'POST', '/v1/friends/ghosts/find', { compatibleIdentity }); }
  check((await find()).ghosts.some(g => g.ghostId === id && g.downloadUrl === undefined), 'current paid Friend finds compatible ghost metadata only');
  phase = 'current-paid-Friend-read';
  const read = await api(friend, 'GET', `/v1/ghosts/${id}`); oldGetUrl = read.downloadUrl;
  check(read.expiresIn === 3600 && isDeepStrictEqual(read.compatibleIdentity, compatibleIdentity), 'paid current-Friend read issues private one-hour grant');
  const downloaded = await bytesAt(oldGetUrl);
  check(downloaded.status === 200 && isDeepStrictEqual(downloaded.bytes, bytes), 'actual private S3 bytes equal original synthetic numeric fixture');
  phase = 'late-PUT-cannot-replace-published';
  const late = await fetch(uploadUrl, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: Buffer.alloc(bytes.length, 1), signal: AbortSignal.timeout(35000) });
  await late.arrayBuffer(); check(late.status === 200, 'pending PUT grant remains valid before normal expiry');
  check(isDeepStrictEqual((await bytesAt(oldGetUrl)).bytes, bytes), 'late PUT cannot replace separate validated published bytes');
  phase = 'supported-current-unfriend'; await api(friend, 'DELETE', `/v1/friends/${owner.aid}`);
  check((await find()).ghosts.length === 0, 'removed Friend no longer finds ghost');
  phase = 'removed-Friend-read-denied'; await api(friend, 'GET', `/v1/ghosts/${id}`, undefined, 404);
  await befriend();
  check((await find()).ghosts.some(g => g.ghostId === id), 'normal request/accept restores current-Friend eligibility');
  phase = 'normal-owner-withdrawal'; await api(owner, 'DELETE', `/v1/ghosts/${id}`);
  phase = 'withdrawn-new-read-denied';
  for (const a of [owner, friend]) await api(a, 'GET', `/v1/ghosts/${id}`, undefined, 404);
  check((await find()).ghosts.length === 0, 'withdrawal removes new discovery');
  phase = 'prior-URL-not-retroactively-revoked';
  check((await bytesAt(oldGetUrl)).status === 200, 'previous GET grant still valid before expiry; NOT a revocation claim');
  result.counts = { actors: 2, ghosts: 1, syntheticCompressedBytes: bytes.length };
}
async function cleanup() {
  if (!doc) return;
  async function attempt(scope, fn) {
    try { await fn(); result.cleanup.push({ scope, status: 'CHECKED' }); }
    catch (e) { result.cleanup.push({ scope, status: 'FAILED', errorClass: safeClass(e) }); result.status = 'FAIL'; }
  }
  for (const a of actors) {
    await attempt(`discover-${a.role}`, async () => {
      if (!a.sub) {
        try { const u = await cognito.send(new sdk.AdminGetUserCommand({ UserPoolId: POOL, Username: username(a.role) })); a.sub = u.UserAttributes.find(x => x.Name === 'sub')?.Value; }
        catch (e) { if (e.name !== 'UserNotFoundException') throw e; }
      }
      if (!a.aid && a.sub) a.aid = (await get('athletes', { athleteId: `ident#cognito:${a.sub}` }))?.target;
      await discover(a);
      if (a.aid) {
        for (const row of await rows('activity', 'athleteId', a.aid)) register('activity', { athleteId: row.athleteId, sk: row.sk });
        for (const row of await rows('social', 'pk', `achievements#${a.aid}`)) register('social', { pk: row.pk, sk: row.sk });
      }
    });
    if (a.aid && a.token) await attempt(`supported-erasure-${a.role}`, async () => {
      phase = `under13-ONLY-fresh-${a.role}`;
      // Use raw request here: do not do actor API discovery after deletion/re-auth.
      const r = await request(a, 'PUT', '/v1/me/age', { month: 1, year: new Date().getUTCFullYear() - 5 });
      check(r.status === 200 && r.data?.removed === true && r.data.band === 'under13', 'supported fresh-account erasure succeeds');
      check(!(await get('athletes', { athleteId: a.aid })), 'supported erasure removed own account');
      for (const ghost of ghosts.filter(g => g.owner === a.aid)) {
        check(!(await get('social', { pk: `ghost#${ghost.id}`, sk: 'meta' })) && (await rows('social', 'pk', `ath#${a.aid}`)).every(r => r.sk !== `ghost#${ghost.id}`), 'supported erasure removed ghost metadata/pointer before fallback');
        for (const Key of [ghost.pendingKey, ghost.objectKey]) if (ghost.bucket) {
          try { await s3.send(new sdk.HeadObjectCommand({ Bucket: ghost.bucket, Key })); check(false, 'supported erasure physically removes own numeric object'); }
          catch (e) { if (e.$metadata?.httpStatusCode !== 404) throw e; }
        }
        if (oldGetUrl) check([403, 404].includes((await bytesAt(oldGetUrl)).status), 'erasure removes bytes behind previously issued GET URL now (not expiry proof)');
      }
    });
    // Never authenticate the removed actor again. Read/discover only SDK own keys.
    if (a.aid) {
      await attempt(`post-erasure-discovery-${a.role}`, () => discover(a));
      register('athletes', { athleteId: a.aid });
      if (a.sub) register('athletes', { athleteId: `ident#cognito:${a.sub}` });
      register('usage', { subject: a.aid });
    }
  }
  for (const row of registered) await attempt(`delete-own-${row.name}`, async () => {
    try {
      await doc.send(new sdk.DeleteCommand({ TableName: table(row.name), Key: row.key, ...(row.indexOwner ? {
        ConditionExpression: 'attribute_not_exists(pk) OR #a = :a', ExpressionAttributeNames: { '#a': 'athleteId' }, ExpressionAttributeValues: { ':a': row.indexOwner },
      } : {}) }));
    } catch (e) {
      // Supported removal releases handles/codes. A newly reclaimed foreign index
      // must NOT be deleted; only this actor's claim is required to be absent.
      if (!row.indexOwner || e.name !== 'ConditionalCheckFailedException') throw e;
    }
    const retained = await get(row.name, row.key);
    if (retained && (!row.indexOwner || retained.athleteId === row.indexOwner)) throw new Error();
  });
  for (const g of ghosts) if (g.bucket) for (const Key of [g.pendingKey, g.objectKey]) await attempt('own-object-absence', async () => {
    await s3.send(new sdk.DeleteObjectCommand({ Bucket: g.bucket, Key }));
    try { await s3.send(new sdk.HeadObjectCommand({ Bucket: g.bucket, Key })); throw new Error(); }
    catch (e) { if (e.$metadata?.httpStatusCode !== 404) throw e; }
  });
  for (const a of actors) await attempt(`identity-absence-${a.role}`, async () => {
    const key = { athleteId: `email#${username(a.role)}` };
    await doc.send(new sdk.DeleteCommand({ TableName: table('athletes'), Key: key }));
    if (await get('athletes', key)) throw new Error();
    try { await cognito.send(new sdk.AdminDeleteUserCommand({ UserPoolId: POOL, Username: username(a.role) })); }
    catch (e) { if (e.name !== 'UserNotFoundException') throw e; }
    try { await cognito.send(new sdk.AdminGetUserCommand({ UserPoolId: POOL, Username: username(a.role) })); throw new Error(); }
    catch (e) { if (e.name !== 'UserNotFoundException') throw e; }
    if (a.aid) {
      for (const [name, field, value] of [['social', 'pk', `ath#${a.aid}`], ['social', 'pk', `achievements#${a.aid}`], ['activity', 'athleteId', a.aid]]) if ((await rows(name, field, value)).length) throw new Error();
      if ((await notificationKeys(a)).length) throw new Error();
    }
  });
}
try { await run(); result.status = 'PASS'; }
catch (e) { result.status = 'FAIL'; result.failure = { phase, errorClass: safeClass(e) }; }
finally {
  try { await cleanup(); } catch (e) { result.status = 'FAIL'; result.cleanup.push({ scope: 'cleanup', status: 'FAILED', errorClass: safeClass(e) }); }
  result.ids = { actors: actors.map(a => ({ role: a.role, id: a.aid })), ghosts: ghosts.map(g => g.id) };
  for (const a of actors) a.token = undefined;
  admin = undefined; oldGetUrl = undefined;
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.status === 'PASS' ? 0 : 1;
}
