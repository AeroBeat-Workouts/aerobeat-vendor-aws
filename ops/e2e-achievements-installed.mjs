#!/usr/bin/env node
/**
 * SOURCE-ONLY operator runner, Bead3qr79 / achievements deployment plan.
 * AWS_PROFILE=aerobeat node ops/e2e-achievements-installed.mjs --run-owned
 * Default/--help: NO credential initialization, network or files.
 * Parent alone runs against frozen service4690541/vendor1a81875.
 *
 * One FRESH SUPPRESS Cognito actor; never shared Free/dev2. Secrets, password,
 * recipient, JWT and private response bodies remain in memory, never child argv,
 * environment, output or files. No subprocess or raw exception forwarding.
 * Normal private Save from actual public recommended refs, then exact normal
 * activity HTTP-test shape: playlist_play/completed:true/partial:false/context:
 * workout and retry-stable completionId. No client clock, audio, picks, generation,
 * email, Stripe, physical-workout or host completion-producer acceptance claim.
 * Finally: supported under13 removal ONLY this fresh actor; verify its separate
 * achievements partition cleared, then remove exact own remaining rows/identity.
 * No product imports, global baselines, fixtures, flags or new infrastructure.
 */
import { randomBytes, createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

const args = process.argv.slice(2);
if (!args.includes('--run-owned') || args.includes('--help')) {
  console.log('Opt-in: AWS_PROFILE=aerobeat node ops/e2e-achievements-installed.mjs --run-owned');
  console.log('ONE fresh suppressed actor; normal activity API; exact cleanup; no physical/host/Stripe claim.');
  process.exit(0);
}
if (args.some(arg => arg !== '--run-owned')) { console.error('Unsupported option'); process.exit(2); }
process.env.AWS_PROFILE ||= 'aerobeat';
const BASE = 'https://api.aerobeat-workouts.com', REGION = 'us-east-1';
const POOL = 'us-east-1_5vfqfRKzQ', CLIENT = '7nrgqs49odsj1g0lf8n9h0m5rr';
const nonce = randomBytes(12).toString('hex');
const username = `success+achievements${nonce}@simulator.amazonses.com`;
const title = `QA achievements ${nonce}`;
const state = { createRequested: false, sub: null, aid: null, playlistIds: [], activityIds: [], completionIds: [], rows: [] };
const result = { caseId: `achievements-${nonce}`, status: 'PENDING', assertions: [], http: [], cleanup: [] };
let sdk, doc, cognito, secret, admin, token, phase = 'initialization';
const table = name => `aerobeat-${name}`;
const completionKey = id => `completion#${createHash('sha256').update(id).digest('hex')}`;
function check(ok, assertion) {
  result.assertions.push({ assertion, pass: Boolean(ok) });
  if (!ok) { const error = new Error(); error.name = 'AssertionFailed'; throw error; }
}
function safeClass(error) {
  return ['AssertionFailed', 'TypeError', 'AbortError', 'TimeoutError', 'ConditionalCheckFailedException', 'ValidationException', 'AccessDeniedException', 'UserNotFoundException', 'CredentialsProviderError'].includes(error?.name) ? error.name : 'OperationFailed';
}
async function request(bearer, method, path, body) {
  const response = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(35000) });
  let data; try { data = await response.json(); } catch { data = null; }
  result.http.push({ operation: phase, method, status: response.status }); // Never path/body/recipient/token.
  return { status: response.status, data, headers: response.headers };
}
async function api(bearer, method, path, body, expected = 200) {
  const response = await request(bearer, method, path, body);
  check(response.status === expected, `${phase} HTTP${expected}`); return response.data;
}
async function get(name, key) { return (await doc.send(new sdk.GetCommand({ TableName: table(name), Key: key, ConsistentRead: true }))).Item; }
async function rows(name, field, value) {
  const items = []; let start;
  do {
    const out = await doc.send(new sdk.QueryCommand({ TableName: table(name), ConsistentRead: true,
      KeyConditionExpression: '#k = :v', ExpressionAttributeNames: { '#k': field }, ExpressionAttributeValues: { ':v': value }, ExclusiveStartKey: start }));
    items.push(...(out.Items ?? [])); start = out.LastEvaluatedKey;
  } while (start);
  return items;
}
function register(name, key) {
  if (!state.rows.some(row => row.name === name && isDeepStrictEqual(row.key, key))) state.rows.push({ name, key });
}
async function collection() {
  phase = 'read-own-achievements';
  const response = await request(token, 'GET', '/v1/me/achievements');
  check(response.status === 200, 'own achievements HTTP200');
  check(response.headers.get('cache-control') === 'private, no-store', 'own achievements private/no-store');
  check(Array.isArray(response.data?.achievements) && response.data.achievements.length === 4, 'four real catalog achievements');
  return response.data;
}
function complete(id, extra = {}) {
  return { kind: 'playlist_play', playlist: state.playlistIds[0], completed: true, partial: false, completionId: id, context: 'workout', ...extra };
}
async function post(body, expectedCounted, expectedStatus = 201) {
  phase = 'post-own-playlist-activity';
  if (body.completionId && !state.completionIds.includes(body.completionId)) {
    state.completionIds.push(body.completionId);
    register('social', { pk: `achievements#${state.aid}`, sk: completionKey(body.completionId) });
  }
  const before = Date.now();
  const response = await request(token, 'POST', '/v1/activity', body);
  // Register newly returned IDs BEFORE asserting any status or content.
  if (typeof response.data?.id === 'string') {
    state.activityIds.push(response.data.id);
    register('activity', { athleteId: state.aid, sk: response.data.id });
  }
  check(response.status === expectedStatus, `normal activity HTTP${expectedStatus}`);
  if (expectedStatus === 201) check(response.data?.achievements?.counted === expectedCounted, expectedCounted ? 'unique normal workout counted' : 'retry or negative context not counted');
  if (expectedCounted) {
    const stored = await get('social', { pk: `achievements#${state.aid}`, sk: completionKey(body.completionId) });
    // Actual serializer is {pk,sk,d}; read only our row, never seed an award/clock.
    const at = Date.parse(stored?.d?.at);
    check(Number.isFinite(at) && at >= before - 120000 && at <= Date.now() + 120000, 'actual award has current server timestamp without supplied clock');
  }
}
async function setTier(tier) {
  phase = `set-own-tier-${tier}`;
  await api(admin, 'POST', `/v1/admin/athletes/${state.aid}/tier`, { tier, reason: 'Owned synthetic achievements equip/retention check; no Stripe operation' });
  const me = await api(token, 'GET', '/v1/me');
  check(me.athleteId === state.aid && me.tier === tier, 'same bearer resolves current own server tier');
}
async function run() {
  sdk = { ...await import('@aws-sdk/client-cognito-identity-provider'), ...await import('@aws-sdk/client-secrets-manager'), ...await import('@aws-sdk/lib-dynamodb') };
  const { DynamoDBClient } = await import('@aws-sdk/client-dynamodb');
  doc = sdk.DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));
  cognito = new sdk.CognitoIdentityProviderClient({ region: REGION }); secret = new sdk.SecretsManagerClient({ region: REGION });
  phase = 'read-admin-secret';
  admin = (await secret.send(new sdk.GetSecretValueCommand({ SecretId: 'aerobeat-admin-token' }))).SecretString;
  phase = 'create-fresh-suppressed-actor'; state.createRequested = true;
  const created = await cognito.send(new sdk.AdminCreateUserCommand({ UserPoolId: POOL, Username: username, MessageAction: 'SUPPRESS',
    UserAttributes: [{ Name: 'email', Value: username }, { Name: 'email_verified', Value: 'true' }] }));
  state.sub = created.User.Attributes.find(a => a.Name === 'sub')?.Value;
  check(typeof state.sub === 'string', 'fresh Cognito identity registered');
  phase = 'authenticate-fresh-actor';
  const password = randomBytes(32).toString('base64url') + '!9aA';
  await cognito.send(new sdk.AdminSetUserPasswordCommand({ UserPoolId: POOL, Username: username, Password: password, Permanent: true }));
  const auth = await cognito.send(new sdk.InitiateAuthCommand({ ClientId: CLIENT, AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: username, PASSWORD: password } }));
  token = auth.AuthenticationResult.IdToken;
  const me = await api(token, 'GET', '/v1/me'); state.aid = me.athleteId;
  check(typeof state.aid === 'string' && me.tier === 'free', 'fresh actor starts real Free');
  phase = 'guest-collection-denied'; await api(null, 'GET', '/v1/me/achievements', undefined, 401);
  phase = 'admin-secret-not-athlete'; await api(admin, 'GET', '/v1/me/achievements', undefined, 401);
  let view = await collection();
  check(view.completedWorkouts === 0 && view.canEquipRewards === false && view.earnedThemeIds.length === 0 && view.achievements.every(a => a.earnedAt === null), 'fresh own collection has no guessed awards');
  check((await rows('social', 'pk', `achievements#${state.aid}`)).length === 0, 'fresh separate achievements partition empty');
  phase = 'read-known-public-workout-refs';
  const recommendation = await api(null, 'GET', '/v1/workouts/for-you');
  check(recommendation?.state === 'ready' && Array.isArray(recommendation.workout?.songs), 'actual known public refs available; no invented fallback');
  const refs = recommendation.workout.songs.map(({ provider, mapId }) => ({ provider, mapId }));
  check(refs.length > 0 && refs.every(ref => ref.provider === 'beatsaver' && /^[a-z0-9]+$/i.test(ref.mapId)), 'normal Save uses actual eligible public refs');
  phase = 'create-own-private-playlist';
  const saved = await request(token, 'POST', '/v1/music/playlists', { title, songs: refs });
  if (typeof saved.data?.id === 'string') { state.playlistIds.push(saved.data.id); register('social', { pk: `ath#${state.aid}`, sk: `mpl#${saved.data.id}` }); }
  check(saved.status === 201 && state.playlistIds.length === 1, 'fresh private playlist ID registered');
  check(isDeepStrictEqual(saved.data.songs, refs) && isDeepStrictEqual(saved.data.shares, []), 'normal private Save preserves refs with no shares');
  // Exact negative shapes from achievements-http.test.js; no client timestamp.
  const negatives = [{ completionId: undefined }, { completed: false }, { partial: true }, { context: 'preview' }, { context: 'test' }, { context: 'replay' }, { context: undefined }];
  for (let i = 0; i < negatives.length; i++) await post(complete(`ach-${nonce}-negative-${i}`, negatives[i]), false);
  await post(complete('bad id'), false, 400);
  check((await collection()).completedWorkouts === 0, 'incomplete preview test replay legacy contexts grant nothing');
  const firstId = `ach-${nonce}-run-1`;
  await post(complete(firstId), true);
  const first = await collection();
  check(first.completedWorkouts === 1 && Boolean(first.achievements.find(a => a.id === 'first-steps')?.earnedAt)
    && first.achievements.find(a => a.id === 'aero')?.earnedAt === null, 'first valid completion earns only first threshold');
  const firstRows = await rows('social', 'pk', `achievements#${state.aid}`);
  await post(complete(firstId), false); // Same stable completionId, not a new workout.
  check(isDeepStrictEqual(await collection(), first) && isDeepStrictEqual(await rows('social', 'pk', `achievements#${state.aid}`), firstRows), 'retry preserves exact collection and immutable completion row');
  for (let i = 2; i <= 5; i++) await post(complete(`ach-${nonce}-run-${i}`), true);
  const free = await collection();
  check(free.completedWorkouts === 5 && free.canEquipRewards === false && Boolean(free.achievements.find(a => a.id === 'aero')?.earnedAt)
    && free.earnedThemeIds.includes('frutiger-aero'), 'five unique normal completions earn Aero while Free cannot equip');
  const durable = await rows('social', 'pk', `achievements#${state.aid}`);
  check(durable.length === 5, 'exactly five actual durable conditional award rows');
  await setTier('paid');
  const paid = await collection();
  check(paid.canEquipRewards === true && isDeepStrictEqual({ ...paid, canEquipRewards: false }, free), 'supported paid tier enables equip without changing earned collection');
  await setTier('free');
  check(isDeepStrictEqual(await collection(), free) && isDeepStrictEqual(await rows('social', 'pk', `achievements#${state.aid}`), durable), 'downgrade retains complete earned collection and durable rows');
  result.counts = { completedWorkouts: 5, durableCompletions: durable.length, activityRequests: state.activityIds.length, ownPlaylists: state.playlistIds.length };
}
async function cleanup() {
  if (!doc || !state.createRequested) return;
  async function attempt(scope, fn) {
    try { await fn(); result.cleanup.push({ scope, status: 'ABSENT' }); }
    catch (error) { result.cleanup.push({ scope, status: 'FAILED', errorClass: safeClass(error) }); result.status = 'FAIL'; }
  }
  // Recover lost create or /me responses using ONLY this pre-registered username/sub.
  try {
    if (!state.sub) {
      try { const u = await cognito.send(new sdk.AdminGetUserCommand({ UserPoolId: POOL, Username: username })); state.sub = u.UserAttributes.find(a => a.Name === 'sub')?.Value; }
      catch (e) { if (e.name !== 'UserNotFoundException') throw e; }
    }
    if (!state.aid && state.sub) state.aid = (await get('athletes', { athleteId: `ident#cognito:${state.sub}` }))?.target;
  } catch (error) { result.cleanup.push({ scope: 'partial-identity-discovery', status: 'FAILED', errorClass: safeClass(error) }); result.status = 'FAIL'; }
  if (state.aid) {
    // Snapshot exact keys BEFORE supported destructive account removal, including
    // private Save/activity responses that may have been lost. Actor is fresh/owned.
    for (const [name, field, value, keyFields] of [
      ['social', 'pk', `ath#${state.aid}`, ['pk', 'sk']],
      ['social', 'pk', `achievements#${state.aid}`, ['pk', 'sk']],
      ['activity', 'athleteId', state.aid, ['athleteId', 'sk']],
    ]) {
      try { for (const row of await rows(name, field, value)) register(name, Object.fromEntries(keyFields.map(k => [k, row[k]]))); }
      catch (error) { result.cleanup.push({ scope: `own-${name}-key-discovery`, status: 'FAILED', errorClass: safeClass(error) }); result.status = 'FAIL'; }
    }
    if (token) await attempt('supported-account-removal-and-achievements', async () => {
      phase = 'cleanup-under13-fresh-actor-only';
      const removed = await api(token, 'PUT', '/v1/me/age', { month: 1, year: new Date().getUTCFullYear() - 5 });
      check(removed.removed === true && removed.band === 'under13', 'supported fresh-account removal invoked');
      check(!(await get('athletes', { athleteId: state.aid })), 'supported removal deleted own account');
      check((await rows('social', 'pk', `achievements#${state.aid}`)).length === 0, 'supported removal clears separate achievements partition');
    });
    // Do not authenticate with the old JWT again: that could recreate an account.
    register('athletes', { athleteId: state.aid });
    if (state.sub) register('athletes', { athleteId: `ident#cognito:${state.sub}` });
    register('usage', { subject: state.aid });
    register('meta', { pk: `rating#${state.aid}` });
    // Account removal may append owned audit/SMS-stop rows; discover exact leftovers.
    try { for (const row of await rows('social', 'pk', `ath#${state.aid}`)) register('social', { pk: row.pk, sk: row.sk }); }
    catch (error) { result.cleanup.push({ scope: 'own-post-removal-key-discovery', status: 'FAILED', errorClass: safeClass(error) }); result.status = 'FAIL'; }
  }
  for (const row of state.rows) await attempt(`own-row-${row.name}`, async () => {
    await doc.send(new sdk.DeleteCommand({ TableName: table(row.name), Key: row.key }));
    if (await get(row.name, row.key)) throw new Error();
  });
  await attempt('own-email-index-and-Cognito', async () => {
    const key = { athleteId: `email#${username}` }; // Memory only, never evidence output.
    await doc.send(new sdk.DeleteCommand({ TableName: table('athletes'), Key: key }));
    if (await get('athletes', key)) throw new Error();
    try { await cognito.send(new sdk.AdminDeleteUserCommand({ UserPoolId: POOL, Username: username })); }
    catch (e) { if (e.name !== 'UserNotFoundException') throw e; }
    try { await cognito.send(new sdk.AdminGetUserCommand({ UserPoolId: POOL, Username: username })); throw new Error(); }
    catch (e) { if (e.name !== 'UserNotFoundException') throw e; }
  });
  if (state.aid) for (const [name, field, value] of [['social', 'pk', `ath#${state.aid}`], ['social', 'pk', `achievements#${state.aid}`], ['activity', 'athleteId', state.aid]])
    await attempt(`own-${name}-partition`, async () => { if ((await rows(name, field, value)).length) throw new Error(); });
}
try { await run(); result.status = 'PASS'; }
catch (error) { result.status = 'FAIL'; result.failure = { phase, errorClass: safeClass(error) }; }
finally {
  try { await cleanup(); } catch (error) { result.status = 'FAIL'; result.cleanup.push({ scope: 'cleanup', status: 'FAILED', errorClass: safeClass(error) }); }
  result.ids = { actor: state.aid, playlists: state.playlistIds, activities: state.activityIds };
  token = undefined; admin = undefined;
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.status === 'PASS' ? 0 : 1;
}
