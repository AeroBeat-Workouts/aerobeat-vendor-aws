#!/usr/bin/env node
/**
 * OWNED installed DMCA operator exercise (source-only until an operator runs it).
 *   AWS_PROFILE=aerobeat node ops/e2e-dmca-installed.mjs --run-owned
 * Default/help performs NO AWS, HTTP, email, SDK initialization or file writes.
 * Requires the deployed exact-owned POST /v1/admin/dmca/notices/:id/restore seam;
 * NEVER calls /v1/admin/dmca/run (that endpoint can restore unrelated notices).
 *
 * Bootstrap limits: generated PCM WAV, owned catalog/package bytes and ready/pick
 * rows are synthetic. Normal upload completion/generation is deliberately NOT run:
 * a miss there can wake paid workers. Real API intake, presigned PUT/GET, removal,
 * account decisions, quarantine/put-back and SES receipts are not simulated.
 * Historical dates modify ONLY a newly created notice row. This does NOT prove ten
 * real production days elapsed. Nov16 +10/+14 US business days = Dec1/Dec7,2026.
 * Run during that window only; dates are fixed, never shift a global service clock.
 *
 * A private .tmp/dmca-owned-<nonce>.json checkpoint holds IDs/keys only (no contacts,
 * footer, bodies, credentials or URLs). On interrupted cleanup, give that file to
 * the operator: reconstruct simulator usernames from nonce+role below, remove only
 * listed rows/objects and exact ath#/music#/mapRef partitions, verify absence.
 * It is not a receipt/custody framework, and is deliberately not committed.
 */
import { randomBytes, createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const args = process.argv.slice(2);
if (!args.includes('--run-owned') || args.includes('--help')) {
  console.log('Opt-in only: AWS_PROFILE=aerobeat node ops/e2e-dmca-installed.mjs --run-owned');
  console.log('Creates only fresh synthetic fixtures; actual SES delivery; exact-owned restore route required.');
  process.exit(0);
}
if (args.some(a => a !== '--run-owned')) throw new Error('Unknown option');
process.env.AWS_PROFILE ||= 'aerobeat';
const BASE = 'https://api.aerobeat-workouts.com';
const REGION = 'us-east-1', POOL = 'us-east-1_5vfqfRKzQ', CLIENT = '7nrgqs49odsj1g0lf8n9h0m5rr';
const nonce = randomBytes(12).toString('hex');
const checkpoint = new URL(`../.tmp/dmca-owned-${nonce}.json`, import.meta.url);
const state = { nonce, accounts: [], songs: [], notices: [], deliveries: [], rows: [], blobs: [], cleanup: [] };
const result = { caseId: `dmca-${nonce}`, assertions: [], cleanup: [], historicalFixture: '2026-11-16 receipt; Dec1-Dec7 window; NOT ten elapsed production days' };
let doc, s3, cognito, secret, sdk, bucket, admin, helper, owner, reviewer;
let phase = 'initialization';
function safeErrorClass(error) {
  const allowed = ['Error', 'TypeError', 'AssertionError', 'AbortError', 'TimeoutError', 'ConditionalCheckFailedException',
    'ValidationException', 'AccessDeniedException', 'ResourceNotFoundException', 'CredentialsProviderError', 'NoSuchKey', 'NotFound', 'UserNotFoundException'];
  return allowed.includes(error?.name) ? error.name : 'OtherError';
}
const hash = b => createHash('sha256').update(b).digest('hex');
const reason = 'SYNTHETIC OWNED DMCA acceptance; no real claim';
const email = role => `success+dmca${nonce}${role}@simulator.amazonses.com`;
const N = id => `/v1/admin/dmca/notices/${encodeURIComponent(id)}`;
const A = id => `/v1/admin/dmca/accounts/${id}`;
const S = id => `/v1/admin/dmca/strikes/${id}`;
const T = name => `aerobeat-${name}`;
async function save() {
  await mkdir(new URL('../.tmp/', import.meta.url), { recursive: true });
  // Runtime secrets/contacts are in separate objects, NEVER in this checkpoint.
  await writeFile(checkpoint, JSON.stringify(state, null, 2), { mode: 0o600 });
}
function check(ok, label, detail) {
  result.assertions.push({ assertion: label, pass: Boolean(ok), ...(detail === undefined ? {} : { detail }) });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`);
  if (!ok) { const error = new Error('AssertionFailed'); error.name = 'AssertionError'; throw error; }
}
async function api(token, method, path, body, expected = 200, label) {
  label ??= `${method} ${path.replace(/\/athletes\/[^/]+/, '/athletes/<owned>')} status`;
  phase = label;
  const r = await fetch(BASE + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(35000) });
  const bytes = Buffer.from(await r.arrayBuffer());
  let data; try { data = JSON.parse(bytes.toString()); } catch { data = null; }
  if (expected !== null) check(r.status === expected, label, { status: r.status, expected });
  return { status: r.status, data, bytes, headers: r.headers };
}
async function call(token, method, path, body, status = 200, label) { return (await api(token, method, path, body, status, label)).data; }
async function get(table, key) { return (await doc.send(new sdk.GetCommand({ TableName: T(table), Key: key, ConsistentRead: true }))).Item; }
async function trackRow(table, key) {
  if (!state.rows.some(r => r.table === table && JSON.stringify(r.key) === JSON.stringify(key))) {
    state.rows.push({ table, key }); await save();
  }
}
async function putNew(table, key, item) {
  phase = `fixture-${table}-row-bootstrap`;
  await trackRow(table, key);
  await doc.send(new sdk.PutCommand({ TableName: T(table), Item: { ...item, ...key },
    ConditionExpression: 'attribute_not_exists(#k)', ExpressionAttributeNames: { '#k': Object.keys(key)[0] } }));
}
async function partition(table, field, value) {
  const rows = []; let start;
  do {
    const out = await doc.send(new sdk.QueryCommand({ TableName: T(table), ConsistentRead: true,
      KeyConditionExpression: '#k = :v', ExpressionAttributeNames: { '#k': field }, ExpressionAttributeValues: { ':v': value }, ExclusiveStartKey: start }));
    rows.push(...(out.Items ?? [])); start = out.LastEvaluatedKey;
  } while (start);
  return rows;
}
async function ownedNotificationRows(partitionName, filter, values, names = {}) {
  const rows = []; let start;
  do {
    const page = await doc.send(new sdk.QueryCommand({ TableName: T('social'), ConsistentRead: true,
      KeyConditionExpression: 'pk = :pk', FilterExpression: filter,
      ExpressionAttributeNames: { '#sk': 'sk', '#d': 'd', '#nid': 'notificationId', '#copy': 'copyright', ...names },
      ExpressionAttributeValues: { ':pk': partitionName, ...values },
      ProjectionExpression: '#sk, #d.#nid, #d.#copy', ExclusiveStartKey: start }));
    rows.push(...(page.Items ?? []).map(row => ({ sk: row.sk, ...row.d }))); start = page.LastEvaluatedKey;
  } while (start);
  return rows; // DynamoDB projects only IDs, never bodies/contacts, and filters to owned IDs.
}
async function trackBlob(key) { if (!state.blobs.includes(key)) { state.blobs.push(key); await save(); } }
async function putBlob(key, bytes) {
  phase = 'fixture-private-blob-bootstrap';
  await trackBlob(key);
  await s3.send(new sdk.PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, IfNoneMatch: '*', Tagging: 'project=aerobeat' }));
}
async function rawGet(url) {
  phase = 'private-presigned-GET'; // Never copy the URL into diagnostics.
  const r = await fetch(url, { signal: AbortSignal.timeout(35000) });
  const bytes = Buffer.from(await r.arrayBuffer());
  return { status: r.status, bytes };
}
async function newAccount(role, tier) {
  const f = { role }; state.accounts.push(f); await save(); // registry BEFORE Cognito mutation
  const username = email(role);
  const created = await cognito.send(new sdk.AdminCreateUserCommand({ UserPoolId: POOL, Username: username, MessageAction: 'SUPPRESS',
    UserAttributes: [{ Name: 'email', Value: username }, { Name: 'email_verified', Value: 'true' }] }));
  f.sub = created.User.Attributes.find(a => a.Name === 'sub').Value; await save();
  const password = randomBytes(32).toString('base64url') + '!9aA';
  await cognito.send(new sdk.AdminSetUserPasswordCommand({ UserPoolId: POOL, Username: username, Password: password, Permanent: true }));
  const auth = await cognito.send(new sdk.InitiateAuthCommand({ ClientId: CLIENT, AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: username, PASSWORD: password } }));
  const token = auth.AuthenticationResult.IdToken;
  const me = await call(token, 'GET', '/v1/me'); f.aid = me.athleteId; await save();
  check(me.tier === 'free', 'fresh account starts free');
  await call(admin, 'POST', `/v1/admin/athletes/${encodeURIComponent(username)}/tier`, { tier, reason });
  check((await call(token, 'GET', '/v1/me')).tier === tier, 'supported authoritative tier applied to own account');
  // No profile/age initialization needed for this non-social test; avoids code/handle indexes.
  return { ...f, token };
}
function wav(index) {
  // Real short decodable mono PCM, unique random samples, never third-party audio.
  const pcm = randomBytes(16000); const b = Buffer.alloc(44 + pcm.length);
  b.write('RIFF'); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(pcm.length, 40); pcm.copy(b, 44);
  b.writeUInt16LE(index, 44); return b;
}
async function newSong(index, config, identity) {
  const bytes = wav(index), sha = hash(bytes), ref = { provider: 'upload', mapId: sha };
  const recipe = identity.normalizeRecipe({ bsgenVersion: config.STABLE_VERSION, weightsHash: config.STABLE_WEIGHTS });
  const intermediateKey = identity.bsIntermediateKey(recipe, ref, sha);
  const converterFp = identity.converterFingerprint({ converterVersion: config.CONVERTER_VERSION, profileHash: config.CONVERTER_PROFILE ?? 'default' });
  const chartKey = identity.chartKey(intermediateKey, converterFp);
  const objectKey = `library-audio/${owner.aid}/${sha}.wav`, retainedKey = `dmca-retained/${owner.aid}/${sha}.wav`;
  const packageKey = `owned-dmca-fixtures/${nonce}/${chartKey}.json`;
  const packageBytes = Buffer.from(JSON.stringify({ syntheticOwnedFixture: true, caseId: result.caseId, packages: [], manifest: { audioSha256: sha } }));
  const f = { sha, chartKey, objectKey, retainedKey, packageKey, packageSha256: hash(packageBytes), audioBytes: bytes.length, packageBytes: packageBytes.length };
  state.songs.push(f); await save();
  for (const key of [objectKey, retainedKey, packageKey, `upload-meta/${sha}.json`]) await trackBlob(key);
  // Register both library rows BEFORE the normal upload API creates them.
  await trackRow('social', { pk: `ath#${owner.aid}`, sk: `music#${sha}` });
  await trackRow('social', { pk: `music#${sha}`, sk: `own#${owner.aid}` });
  const upload = await call(owner.token, 'POST', '/v1/music/uploads', { sha256: sha, bytes: bytes.length, ext: 'wav', title: `Synthetic ${nonce}-${index}`, artist: 'Owned fixture', attest: true }, 201);
  const put = await fetch(upload.uploadUrl, { method: 'PUT', headers: upload.headers, body: bytes, signal: AbortSignal.timeout(35000) });
  await put.arrayBuffer(); check(put.ok, 'real private audio presigned upload');
  // Bootstrap ONLY owned ready/catalog fixtures; never call complete/retry/requests/generation.
  await putBlob(packageKey, packageBytes);
  await putBlob(`upload-meta/${sha}.json`, Buffer.from(JSON.stringify({ title: 'Synthetic owned audio', ext: 'wav', objectKey, bytes: bytes.length })));
  await putNew('catalog', { chartKey }, { ...ref, mapRef: `upload#${sha}`, intermediateKey, converterFingerprint: converterFp,
    inputDigest: sha, recipe, packageBlobKey: packageKey, packageSha256: f.packageSha256, stars: recipe.stars, createdAt: new Date().toISOString() });
  await putNew('meta', { pk: `pick#${owner.aid}#upload:${sha}` }, { at: Date.now(), via: 'owned-fixture' });
  phase = 'fixture-ready-row-update';
  // createDynamoSocialStore.put stores domain data in d; catalog/meta picks are flat.
  await doc.send(new sdk.UpdateCommand({ TableName: T('social'), Key: { pk: `ath#${owner.aid}`, sk: `music#${sha}` },
    UpdateExpression: 'SET #d.#s = :r', ConditionExpression: '#d.#key = :k',
    ExpressionAttributeNames: { '#d': 'd', '#s': 'state', '#key': 'objectKey' }, ExpressionAttributeValues: { ':r': 'ready', ':k': objectKey } }));
  const audio = await call(owner.token, 'GET', `/v1/maps/upload/${sha}/audio?as=url`);
  const oldUrl = audio.url; check(typeof oldUrl === 'string', 'installed audio returns private URL');
  const original = await rawGet(oldUrl); check(original.status === 200 && hash(original.bytes) === sha, 'original private audio SHA and bytes accessible');
  const pkg = await api(owner.token, 'GET', `/v1/maps/upload/${sha}/package`);
  check(hash(pkg.bytes) === f.packageSha256 && pkg.headers.get('x-aerobeat-sha256') === f.packageSha256, 'original installed package bytes and SHA header');
  return { ...f, oldUrl };
}
async function historical(id, changes) {
  check(state.notices.includes(id), 'historical fixture restricted to registered own notice');
  const key = { pk: 'dmca', sk: `notice#${id}` };
  phase = 'historical-owned-notice-seed';
  const row = await get('social', key), n = row?.d;
  check(n?.id === id, 'owned fixture row exists before historical seed');
  const next = { ...row, d: changes(n) }; // Preserve pk/sk/exp and every wrapper attribute.
  // The status condition must use the same serialized domain path as the service.
  await doc.send(new sdk.PutCommand({ TableName: T('social'), Item: next, ConditionExpression: '#d.#s = :s',
    ExpressionAttributeNames: { '#d': 'd', '#s': 'status' }, ExpressionAttributeValues: { ':s': n.status } }));
}
async function run() {
  // The time condition is checked before any off-machine operations or fixture creation.
  check(Date.now() >= Date.parse('2026-12-01T00:00:00Z') && Date.now() <= Date.parse('2026-12-07T23:59:59Z'), 'fixed synthetic due-window run date');
  sdk = { ...await import('@aws-sdk/client-cognito-identity-provider'), ...await import('@aws-sdk/client-s3'),
    ...await import('@aws-sdk/client-secrets-manager'), ...await import('@aws-sdk/lib-dynamodb') };
  const { DynamoDBClient } = await import('@aws-sdk/client-dynamodb');
  doc = sdk.DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));
  s3 = new sdk.S3Client({ region: REGION }); cognito = new sdk.CognitoIdentityProviderClient({ region: REGION }); secret = new sdk.SecretsManagerClient({ region: REGION });
  helper = await import('./lib/dmca-email-proof.mjs');
  const identity = await import('../../aerobeat-bsgen-service/src/domain/identity.js');
  // Read actual installed identity configuration, not source defaults. CLI output stays in memory.
  const { stdout } = await promisify(execFile)(process.env.AWS_CLI ?? 'aws', ['lambda', 'get-function-configuration', '--function-name', 'aerobeat-api', '--region', REGION, '--output', 'json'], { maxBuffer: 1024 * 1024, env: { ...process.env, AWS_PAGER: '' } });
  const config = JSON.parse(stdout).Environment.Variables;
  bucket = config.BUCKET; check(/^aerobeat-charts-\d+$/.test(bucket) && config.TABLE_PREFIX === 'aerobeat-', 'installed project storage configuration');
  check(config.STABLE_VERSION && config.STABLE_WEIGHTS && config.CONVERTER_VERSION, 'installed cache identity pins present');
  state.bucket = bucket; await save();
  admin = (await secret.send(new sdk.GetSecretValueCommand({ SecretId: 'aerobeat-admin-token' }))).SecretString;
  const settings = await call(admin, 'GET', '/v1/admin/settings');
  check(settings['notify.email.enabled'] !== true && settings['notify.sms.enabled'] !== true, 'generic email and SMS remain OFF');
  owner = await newAccount('owner', 'paid'); reviewer = await newAccount('reviewer', 'admin');
  const op = reviewer.token; // actual own human-review identity, NOT a spoofed audit header
  check(!(await get('athletes', { athleteId: owner.aid })).billingRef, 'fresh fixture has no Stripe customer; portal check cannot create paid resources');
  const billingBefore = await api(owner.token, 'POST', '/v1/billing/portal', {}, null);
  check(billingBefore.status === 404 && billingBefore.data?.code === 'provider_not_found', 'fresh account reaches billing but has no subscription to manage');
  const originals = [];
  for (let i = 0; i < 3; i++) originals.push(await newSong(i, config, identity));
  // Public suspicious notice stays received/pending, never auto-rejects or acts on hints.
  const pub = await call(null, 'POST', '/v1/dmca/notices', { claimant: { name: 'Synthetic rights holder', email: email('claimant'), address: 'Synthetic fixture address only', phone: '+1 202 555 0100' },
    work: `SYNTHETIC OWNED DMCA ${nonce}`, locations: 'Suspicious unresolved synthetic location', signature: 'Synthetic rights holder', statements: { goodFaith: true, accuracyAuthority: true },
    context: { songKeys: [`upload:${originals[0].sha}`] } }, 201);
  state.notices.push(pub.id); await trackRow('social', { pk: 'dmca', sk: `notice#${pub.id}` });
  check(pub.status === 'received' && Object.keys(pub).sort().join(',') === 'id,status', 'public receipt pending-only with no contacts exposed');
  await historical(pub.id, n => ({ ...n, receivedAt: new Date(Date.now() - 49 * 3600000).toISOString() }));
  await call(owner.token, 'GET', '/v1/admin/dmca/review-queue', undefined, 403, 'unauthorized protected review queue denied');
  const queue = await call(op, 'GET', '/v1/admin/dmca/review-queue');
  const pending = queue.notices.find(n => n.id === pub.id);
  check(pending?.ageHours >= 49 && pending.urgency === 'overdue' && pending.requiresHumanReview && pending.requiresTargetResolution, 'protected aged queue reports age urgency and human work');
  check((await call(op, 'GET', N(pub.id))).status === 'received', 'suspicious public intake never automatically rejected');
  await call(owner.token, 'POST', `${N(pub.id)}/reject`, { reason }, 403, 'unauthorized protected review decision denied');
  const closed = await call(op, 'POST', `${N(pub.id)}/reject`, { reason: 'SYNTHETIC ONLY: actual operator review; unresolved test location' });
  check(closed.log.some(e => e.action === 'rejected' && e.by === reviewer.aid), 'actual protected review recorded with authenticated reviewer');
  check(!(await call(op, 'GET', '/v1/admin/dmca/review-queue')).notices.some(n => n.id === pub.id), 'reviewed notice exits pending queue');
  for (let i = 0; i < originals.length; i++) {
    const f = originals[i], id = `dmca-${nonce}-${i}`;
    state.notices.push(id); await trackRow('social', { pk: 'dmca', sk: `notice#${id}` });
    await call(op, 'POST', '/v1/admin/dmca/notices', { id, claimant: { name: 'Synthetic rights holder', contact: email('claimant') }, work: reason, items: [{ kind: 'song', key: `upload:${f.sha}` }] });
    await call(owner.token, 'POST', `${N(id)}/action`, {}, 403, 'unauthorized content removal denied');
    let plan;
    // byMap is eventually consistent: bounded read-only wait, never enqueue work.
    for (let attempt = 0; attempt < 10; attempt++) {
      plan = await call(op, 'GET', `${N(id)}/plan`);
      if (plan.songs[0]?.charts === 1) break;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    check(plan.playlists.length === 0 && plan.days.length === 0 && plan.songs.length === 1 && plan.songs[0].key === `upload:${f.sha}`
      && plan.songs[0].uploaders === 1 && plan.songs[0].charts === 1 && plan.songs[0].objects.every(o => state.blobs.includes(o.key)),
      'destructive preflight limited to owned audio/package and no calendars');
    const action = await call(op, 'POST', `${N(id)}/action`, {});
    check(action.notice.result.uploaders.length === 1 && action.notice.result.uploaders[0] === owner.aid, 'action affected only owned uploader');
    for (const notificationId of action.notice.result.notificationIds) state.deliveries.push({ notificationId, noticeId: id, kind: 'notice' });
    await save();
    const old = await rawGet(f.oldUrl); check([403, 404].includes(old.status), 'actual old presigned audio GET fails during quarantine');
    await call(owner.token, 'GET', `/v1/maps/upload/${f.sha}/audio`, undefined, 410, 'removed audio API denied');
    await call(owner.token, 'GET', `/v1/maps/upload/${f.sha}/package`, undefined, 410, 'removed package API denied');
    const retained = await s3.send(new sdk.GetObjectCommand({ Bucket: bucket, Key: f.retainedKey }));
    check(hash(await retained.Body.transformToByteArray()) === f.sha, 'retained private audio has original SHA');
  }
  check((await call(op, 'GET', S(owner.aid))).strikes === 0, 'three raw allegations are NOT three strikes');
  await call(op, 'POST', A(owner.aid), { decision: 'terminate', reason }, 400, 'unconfirmed allegations cannot terminate account');
  for (const id of state.notices.slice(1)) {
    await call(owner.token, 'POST', S(owner.aid), { noticeId: id, decision: 'confirmed', reason }, 403, 'unauthorized strike review denied');
    const first = await call(op, 'POST', S(owner.aid), { noticeId: id, decision: 'confirmed', reason });
    const repeat = await call(op, 'POST', S(owner.aid), { noticeId: id, decision: 'confirmed', reason });
    check(JSON.stringify(first) === JSON.stringify(repeat), 'confirmed strike review idempotent');
  }
  check((await call(op, 'GET', S(owner.aid))).strikes === 3, 'three human confirmed strikes counted');
  check((await call(owner.token, 'GET', '/v1/me')).athleteId === owner.aid, 'threshold alone does not terminate before human account decision');
  await call(owner.token, 'POST', A(owner.aid), { decision: 'terminate', reason }, 403, 'unauthorized termination denied');
  const terminated = await call(op, 'POST', A(owner.aid), { decision: 'terminate', reason });
  check(terminated.terminated && terminated.by === reviewer.aid, 'actual explicit human account termination');
  await call(op, 'POST', A(owner.aid), { decision: 'reinstate', reason }, 400, 'reinstatement refused while three confirmed strikes remain');
  check(JSON.stringify(await call(op, 'POST', A(owner.aid), { decision: 'terminate', reason })) === JSON.stringify(terminated), 'termination idempotent');
  await call(owner.token, 'GET', '/v1/me', undefined, 403, 'old bearer me denied after termination');
  const billingAfter = await api(owner.token, 'POST', '/v1/billing/portal', {}, null);
  check(billingAfter.status === billingBefore.status && billingAfter.data?.code === billingBefore.data?.code && billingAfter.status !== 403, 'billing access unchanged with same old bearer');
  check((await get('athletes', { athleteId: owner.aid })).tier === 'paid', 'termination retains account and paid tier data');
  const counterBody = { from: { name: 'Synthetic uploader', email: email('owner'), address: 'Synthetic fixture address only', phone: '+1 202 555 0100' },
    material: 'Owned synthetic private audio formerly in fixture library', signature: 'Synthetic uploader', jurisdiction: 'Federal district court for my synthetic US address', statements: { mistakePerjury: true, jurisdictionConsent: true, serviceConsent: true } };
  const restoreId = state.notices.at(-1), lawsuitId = state.notices[1];
  const counter = await call(op, 'POST', `${N(restoreId)}/counter`, counterBody);
  check(counter.counter.notificationId && counter.counter.claimantCopy === 'queued', 'actual API counter forwarding notification ID retained');
  state.deliveries.push({ notificationId: counter.counter.notificationId, noticeId: restoreId, kind: 'counter_notice' }); await save();
  check((await call(op, 'GET', S(owner.aid))).strikes === 2, 'disputed confirmed strike stops counting');
  await call(op, 'POST', S(owner.aid), { noticeId: restoreId, decision: 'confirmed', reason }, 400, 'disputed material cannot be confirmed');
  await call(op, 'POST', `${N(restoreId)}/restore`, {}, 400, 'early exact-owned put-back held');
  // Correlate ACTUAL API IDs, not fabricated receipt writes. Helper dispatches only
  // these real owned queue entries through Pico source library -> SES -> deployed
  // event receiver. This is NOT proof the main Lambda itself sent the messages.
  check(state.deliveries.some(i => i.kind === 'notice') && state.deliveries.some(i => i.kind === 'counter_notice'), 'both API copyright notification kinds registered');
  phase = 'copyright-provider-delivery';
  const delivery = await helper.deliverCopyrightAndAwait({ items: state.deliveries, timeoutMs: 180000 });
  check(delivery.items.length === state.deliveries.length && state.deliveries.every(item => delivery.items.some(d =>
    d.notificationId === item.notificationId && d.noticeId === item.noticeId && d.kind === item.kind && Number.isFinite(Date.parse(d.deliveredAt)))),
    'both copyright kinds have actual SES delivery via deployed receiver (Pico dispatcher)');
  result.deliveryCases = delivery.items.map(({ notificationId, noticeId, kind }) => ({ notificationId, noticeId, kind, status: 'Delivery' }));
  await historical(restoreId, n => ({ ...n, counter: { ...n.counter, receivedAt: '2026-11-16T00:00:00.000Z', restoreAfter: '2026-12-01T00:00:00.000Z', restoreBy: '2026-12-07T00:00:00.000Z' } }));
  const restored = await call(op, 'POST', `${N(restoreId)}/restore`, {});
  const restoredNotice = restored.notice ?? restored;
  check(restoredNotice.status === 'restored', 'exact-owned historical due notice restored by installed API');
  await call(owner.token, 'GET', '/v1/me', undefined, 403, 'put-back does NOT silently reinstate terminated account');
  const standing = await call(op, 'GET', S(owner.aid));
  check(standing.items.find(s => s.noticeId === restoreId)?.status === 'reversed' && standing.strikes === 2, 'put-back reverses strike and standing');
  await call(op, 'POST', S(owner.aid), { noticeId: restoreId, decision: 'confirmed', reason }, 400, 'reversed strike cannot be reconfirmed');
  await call(op, 'POST', A(owner.aid), { decision: 'reinstate', reason });
  check((await call(owner.token, 'GET', '/v1/me')).athleteId === owner.aid, 'explicit human reinstatement permits old bearer');
  const f = originals.at(-1);
  const audio = await call(owner.token, 'GET', `/v1/maps/upload/${f.sha}/audio?as=url`);
  const fresh = await rawGet(audio.url);
  check(fresh.status === 200 && fresh.bytes.length === f.audioBytes && hash(fresh.bytes) === f.sha, 'same original audio bytes return without reupload');
  const pkg = await api(owner.token, 'GET', `/v1/maps/upload/${f.sha}/package`);
  check(pkg.bytes.length === f.packageBytes && hash(pkg.bytes) === f.packageSha256 && pkg.headers.get('x-aerobeat-sha256') === f.packageSha256, 'same original package bytes and SHA return');
  result.hashes = { audio: f.sha, package: f.packageSha256 };
  await call(op, 'POST', `${N(lawsuitId)}/counter`, counterBody);
  const lawsuitCounter = await call(op, 'GET', N(lawsuitId));
  if (lawsuitCounter.counter.notificationId) { state.deliveries.push({ notificationId: lawsuitCounter.counter.notificationId, noticeId: lawsuitId, kind: 'counter_notice' }); await save(); }
  await historical(lawsuitId, n => ({ ...n, counter: { ...n.counter, receivedAt: '2026-11-16T00:00:00.000Z', restoreAfter: '2026-12-01T00:00:00.000Z', restoreBy: '2026-12-07T00:00:00.000Z' } }));
  await call(op, 'POST', `${N(lawsuitId)}/lawsuit`, { note: 'SYNTHETIC ONLY court-action hold; no actual lawsuit' });
  await call(op, 'POST', `${N(lawsuitId)}/restore`, {}, 400, 'court-action exception holds even with historical due dates');
  check([403, 404].includes((await rawGet(originals[0].oldUrl)).status), 'court-action original private URL remains inaccessible');
  await call(owner.token, 'GET', `/v1/maps/upload/${originals[0].sha}/package`, undefined, 410, 'court-action package remains inaccessible');
  const afterSettings = await call(admin, 'GET', '/v1/admin/settings');
  check(afterSettings['notify.email.enabled'] === settings['notify.email.enabled'] && afterSettings['notify.sms.enabled'] === settings['notify.sms.enabled'], 'generic delivery flags untouched');
}
async function cleanup() {
  if (!doc) return;
  async function attempt(label, fn) {
    const field = label.includes('discovery') ? 'completed' : 'absent';
    try { await fn(); result.cleanup.push({ scope: label, [field]: true }); }
    catch (error) { result.cleanup.push({ scope: label, [field]: false, errorClass: safeErrorClass(error) }); }
  }
  // Recover partial setup, including an API /me response lost after creation.
  for (const f of state.accounts) await attempt(`partial-identity-discovery-${f.role}`, async () => {
    if (!f.sub) {
      try {
        const user = await cognito.send(new sdk.AdminGetUserCommand({ UserPoolId: POOL, Username: email(f.role) }));
        f.sub = user.UserAttributes.find(a => a.Name === 'sub')?.Value;
      } catch (e) { if (e.name !== 'UserNotFoundException') throw e; }
    }
    if (f.sub && !f.aid) f.aid = (await get('athletes', { athleteId: `ident#cognito:${f.sub}` }))?.target;
    await save();
  });
  // Discover only exact owned partitions and persist their keys before deleting.
  for (const f of state.accounts) if (f.aid) await attempt(`account-partition-discovery-${f.role}`, async () => {
    for (const row of await ownedNotificationRows('notifyq', '#d.#a = :a', { ':a': f.aid }, { '#a': 'athleteId' }))
      await trackRow('social', { pk: 'notifyq', sk: row.sk });
    for (const row of await partition('social', 'pk', `ath#${f.aid}`)) await trackRow('social', { pk: row.pk, sk: row.sk });
    for (const row of await partition('activity', 'athleteId', f.aid)) await trackRow('activity', { athleteId: row.athleteId, sk: row.sk });
    await trackRow('athletes', { athleteId: f.aid });
    if (f.sub) await trackRow('athletes', { athleteId: `ident#cognito:${f.sub}` });
    // No age/profile/handle calls in this runner, hence no shared code/handle keys.
    for (const table of ['usage']) await trackRow(table, { subject: f.aid });
  });
  // Recover a public receipt whose HTTP response was lost; only its unique owned
  // work marker is queried, with key-only projection (no claimant details).
  await attempt('public-receipt-discovery', async () => {
    let start;
    do {
      const page = await doc.send(new sdk.QueryCommand({ TableName: T('social'), ConsistentRead: true,
        KeyConditionExpression: 'pk = :pk', FilterExpression: '#d.#w = :w', ProjectionExpression: 'sk',
        ExpressionAttributeNames: { '#d': 'd', '#w': 'work' }, ExpressionAttributeValues: { ':pk': 'dmca', ':w': `SYNTHETIC OWNED DMCA ${nonce}` }, ExclusiveStartKey: start }));
      for (const row of page.Items ?? []) {
        const id = row.sk.slice('notice#'.length);
        if (!state.notices.includes(id)) state.notices.push(id);
        await trackRow('social', { pk: 'dmca', sk: row.sk });
      }
      start = page.LastEvaluatedKey;
    } while (start);
  });
  for (const id of state.notices) await attempt('owned-notification-discovery', async () => {
    const filter = '#d.#copy.#notice = :id', values = { ':id': id }, names = { '#notice': 'noticeId' };
    for (const row of await ownedNotificationRows('notifyq', filter, values, names))
      await trackRow('social', { pk: 'notifyq', sk: row.sk });
    for (const row of await ownedNotificationRows('notifydelivery', filter, values, names)) {
      if (row.sk === row.notificationId && !state.deliveries.some(i => i.notificationId === row.notificationId))
        state.deliveries.push({ notificationId: row.notificationId, noticeId: id, kind: row.copyright.kind });
    }
    await save();
  });
  for (const f of state.songs) await attempt('owned-takedown-partition-discovery', async () => {
    for (const row of await partition('takedowns', 'mapRef', `upload#${f.sha}`)) await trackRow('takedowns', { mapRef: row.mapRef, sk: row.sk });
  });
  if (helper && state.deliveries.length) await attempt('owned-copyright-receipts', async () => { await helper.cleanupCopyrightReceipts({ items: state.deliveries }); });
  for (const r of state.rows) await attempt(`row-${r.table}`, async () => {
    await doc.send(new sdk.DeleteCommand({ TableName: T(r.table), Key: r.key }));
    if (await get(r.table, r.key)) throw new Error('StillPresent');
  });
  // Email index contains a recipient: derive in memory, never persist or print key.
  for (const f of state.accounts) await attempt(`identity-${f.role}`, async () => {
    const key = { athleteId: `email#${email(f.role)}` };
    await doc.send(new sdk.DeleteCommand({ TableName: T('athletes'), Key: key }));
    if (await get('athletes', key)) throw new Error('StillPresent');
    try { await cognito.send(new sdk.AdminDeleteUserCommand({ UserPoolId: POOL, Username: email(f.role) })); }
    catch (e) { if (e.name !== 'UserNotFoundException') throw e; }
    try { await cognito.send(new sdk.AdminGetUserCommand({ UserPoolId: POOL, Username: email(f.role) })); throw new Error('StillPresent'); }
    catch (e) { if (e.name !== 'UserNotFoundException') throw e; }
  });
  for (const key of state.blobs) if (bucket) await attempt('owned-blob', async () => {
    await s3.send(new sdk.DeleteObjectCommand({ Bucket: bucket, Key: key }));
    try { await s3.send(new sdk.HeadObjectCommand({ Bucket: bucket, Key: key })); throw new Error('StillPresent'); }
    catch (e) { if (e.$metadata?.httpStatusCode !== 404) throw e; }
  });
  for (const f of state.accounts) if (f.aid) await attempt(`owned-partitions-${f.role}`, async () => {
    if ((await partition('social', 'pk', `ath#${f.aid}`)).length || (await partition('activity', 'athleteId', f.aid)).length
      || (await ownedNotificationRows('notifyq', '#d.#a = :a', { ':a': f.aid }, { '#a': 'athleteId' })).length) throw new Error('StillPresent');
  });
  for (const f of state.songs) await attempt('owned-content-partitions', async () => {
    if ((await partition('social', 'pk', `music#${f.sha}`)).length || (await partition('takedowns', 'mapRef', `upload#${f.sha}`)).length) throw new Error('StillPresent');
  });
  for (const id of state.notices) await attempt('owned-notification-queue', async () => {
    if ((await ownedNotificationRows('notifyq', '#d.#copy.#notice = :id', { ':id': id }, { '#notice': 'noticeId' })).length) throw new Error('StillPresent');
  });
  state.cleanup = result.cleanup; await save();
}
try { await run(); result.status = 'PASS'; }
catch (error) {
  result.status = 'FAIL'; result.failure = { phase, errorClass: safeErrorClass(error) };
  console.log(`FAIL runner phase=${phase} errorClass=${result.failure.errorClass}; private exception withheld`);
}
finally {
  try { await cleanup(); } catch { result.cleanup.push({ scope: 'cleanup-runner', absent: false }); }
  if (result.cleanup.some(r => r.absent === false || r.completed === false)) result.status = 'FAIL';
  // Only assertions/status/hash/case IDs/redacted cleanup leave process memory.
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.status === 'PASS' ? 0 : 1;
}
