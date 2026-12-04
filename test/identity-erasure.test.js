// Synthetic local integration: real signed JWT verification, account resolution,
// Dynamo athlete adapter, Friends domain and API handler. SDK transports are fake;
// this is not an installed Cognito/DynamoDB check and makes no AWS requests.
import assert from 'node:assert/strict';
import { generateKeyPairSync, createSign } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { AdminGetUserCommand, AdminDeleteUserCommand } from '@aws-sdk/client-cognito-identity-provider';
import { suite, test } from '../scripts/run-tests.js';
import { createDynamoAthleteStore } from '../src/index.js';
import { createCognitoIdentityProvider } from '../../aerobeat-vendor-cognito/src/index.js';
import { createAccounts } from '../../aerobeat-bsgen-service/src/domain/accounts.js';
import { createApi } from '../../aerobeat-bsgen-service/src/api/handler.js';
import { createFriends } from '../../aerobeat-bsgen-service/src/domain/friends.js';
import { createSessionTokens } from '../../aerobeat-bsgen-service/src/domain/device-auth.js';
import { createLocalSocialStore } from '../../aerobeat-bsgen-service/src/local/settings-picks.js';

const POOL = 'us-east-1_synthetic', CLIENT = 'synthetic-client';
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'synthetic', alg: 'RS256', use: 'sig' };
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
function signedToken(sub) {
  const header = b64({ alg: 'RS256', kid: 'synthetic' });
  const claims = b64({ iss: `https://cognito-idp.us-east-1.amazonaws.com/${POOL}`, aud: CLIENT,
    token_use: 'id', sub, exp: Math.floor(Date.now() / 1000) + 3600,
    email: `${sub}@synthetic.invalid`, email_verified: true });
  return `${header}.${claims}.${createSign('RSA-SHA256').update(`${header}.${claims}`).sign(privateKey).toString('base64url')}`;
}

async function harness() {
  const root = await mkdtemp(join(tmpdir(), 'under13-jwt-'));
  const items = new Map(), users = new Map(), providerCommands = [];
  let writes = 0, providerFailure;
  // Reuse the real Dynamo adapter; emulate only the SDK transport boundary.
  const doc = { async send(command) {
    const x = command.input, key = x.Item?.athleteId ?? x.Key?.athleteId;
    switch (command.constructor.name) {
      case 'GetCommand': return { Item: structuredClone(items.get(key)) };
      case 'PutCommand':
        if (x.ConditionExpression && items.has(key)) throw Object.assign(new Error('synthetic collision'), { name: 'ConditionalCheckFailedException' });
        writes++; items.set(key, structuredClone(x.Item)); return {};
      case 'DeleteCommand': writes++; items.delete(key); return {};
      default: throw new Error(`Unexpected athlete operation ${command.constructor.name}`);
    }
  } };
  const athletes = createDynamoAthleteStore({ table: 'synthetic-athletes', doc });
  const social = createLocalSocialStore({ root });
  const cognito = { async send(command) {
    providerCommands.push(command);
    assert.equal(command.input.UserPoolId, POOL);
    if (command instanceof AdminDeleteUserCommand) { users.delete(command.input.Username); return {}; }
    assert.ok(command instanceof AdminGetUserCommand);
    if (providerFailure) throw providerFailure;
    const user = users.get(command.input.Username);
    if (!user) throw Object.assign(new Error('synthetic deleted user'), { name: 'UserNotFoundException' });
    return structuredClone(user);
  } };
  const identity = createCognitoIdentityProvider({ region: 'us-east-1', userPoolId: POOL, clientId: CLIENT,
    fetch: async () => new Response(JSON.stringify({ keys: [jwk] })),
    getUser: sub => cognito.send(new AdminGetUserCommand({ UserPoolId: POOL, Username: sub })) });
  const sessionTokens = createSessionTokens('synthetic-session-test-key-not-a-live-secret');
  const accounts = createAccounts({ identity, athletes, sessionTokens });
  const friends = createFriends({ social, removeAccount: async id => {
    const athlete = await athletes.get(id);
    for (const ident of athlete?.identities ?? []) {
      await cognito.send(new AdminDeleteUserCommand({ UserPoolId: POOL, Username: ident.slice(8) }));
    }
    await athletes.remove(id);
  } });
  const api = createApi({ pipeline: {}, ...accounts, friends });
  const call = (method, path, token, body) => api.handle({ method, path, headers: { authorization: `Bearer ${token}` }, body });
  return { root, users, items, social, athletes, sessionTokens, providerCommands,
    call, writes: () => writes, failProvider: error => { providerFailure = error; },
    live(sub) { users.set(sub, { Enabled: true, UserAttributes: [{ Name: 'sub', Value: sub }] }); return signedToken(sub); },
    close: () => rm(root, { recursive: true, force: true }) };
}

suite('Under-13 erasure rejects old Cognito JWTs before account bootstrap');

test('same unexpired JWT gets /me401 and adult-age401 after under-13 removal, with zero new writes', async () => {
  const h = await harness();
  try {
    const jwt = h.live('erased-child');
    const first = await h.call('GET', '/v1/me', jwt);
    assert.equal(first.status, 200);
    const id = first.body.athleteId;
    assert.equal(first.body.ageRequired, true);
    assert.equal((await h.call('PUT', '/v1/me/age', jwt, { month: 1, year: 1990 })).status, 200);
    assert.ok(await h.social.getProfile(id));
    const deviceToken = h.sessionTokens.issue(id, 'id', Date.now());
    const removed = await h.call('PUT', '/v1/me/age', jwt, { month: 1, year: new Date().getUTCFullYear() - 5 });
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body, { band: 'under13', removed: true });
    assert.equal(h.users.has('erased-child'), false);
    assert.equal(await h.athletes.get(id), null);
    assert.equal(await h.social.getProfile(id), null);
    assert.equal(h.items.size, 0, 'athlete, identity and email links erased');
    const beforeWrites = h.writes(), socialBefore = await readFile(join(h.root, 'social.json'), 'utf8');
    const replay = await h.call('GET', '/v1/me', jwt);
    assert.equal(replay.status, 401, 'the ORIGINAL signed and unexpired JWT is not a new-user credential');
    assert.equal(replay.body.code, 'unauthenticated');
    assert.equal((await h.call('PUT', '/v1/me/age', jwt, { month: 1, year: 1990 })).status, 401);
    assert.equal((await h.call('GET', '/v1/me', deviceToken)).status, 401, 'removed abs1 athlete stays denied');
    assert.equal(h.writes(), beforeWrites, 'no athlete/index puts, updates or deletes on replay');
    assert.equal(h.items.size, 0);
    assert.equal(await readFile(join(h.root, 'social.json'), 'utf8'), socialBefore, 'no social/profile writes on replay');
  } finally { await h.close(); }
});

test('live brand-new sign-in bootstraps200 and existing sign-in stays200 with uncached lookups', async () => {
  const h = await harness();
  try {
    const jwt = h.live('live-adult');
    const first = await h.call('GET', '/v1/me', jwt);
    assert.equal(first.status, 200);
    assert.equal(first.body.tier, 'free');
    assert.equal(h.items.size, 3);
    const beforeWrites = h.writes();
    const second = await h.call('GET', '/v1/me', jwt);
    assert.equal(second.status, 200);
    assert.equal(second.body.athleteId, first.body.athleteId);
    assert.equal(h.writes(), beforeWrites);
    assert.equal(h.providerCommands.filter(c => c instanceof AdminGetUserCommand).length, 2);
  } finally { await h.close(); }
});

test('provider lookup failure fails closed before first-user bootstrap, then recovery can bootstrap', async () => {
  const h = await harness();
  try {
    const jwt = h.live('provider-outage');
    h.failProvider(new Error('synthetic provider outage'));
    assert.equal((await h.call('GET', '/v1/me', jwt)).status, 500);
    assert.equal((await h.call('PUT', '/v1/me/age', jwt, { month: 1, year: 1990 })).status, 500);
    assert.equal(h.writes(), 0);
    assert.equal(h.items.size, 0);
    assert.equal(await h.social.getProfile('provider-outage'), null);
    h.failProvider(undefined);
    assert.equal((await h.call('GET', '/v1/me', jwt)).status, 200);
  } finally { await h.close(); }
});

test('disabled or mismatched provider identity cannot bootstrap or correct age', async () => {
  const h = await harness();
  try {
    for (const user of [
      { Enabled: false, UserAttributes: [{ Name: 'sub', Value: 'not-active' }] },
      { Enabled: true, UserAttributes: [{ Name: 'sub', Value: 'somebody-else' }] },
    ]) {
      const jwt = h.live('not-active'); h.users.set('not-active', user);
      assert.equal((await h.call('GET', '/v1/me', jwt)).status, 401);
      assert.equal((await h.call('PUT', '/v1/me/age', jwt, { month: 1, year: 1990 })).status, 401);
      assert.equal(h.writes(), 0);
      assert.equal(h.items.size, 0);
    }
  } finally { await h.close(); }
});
