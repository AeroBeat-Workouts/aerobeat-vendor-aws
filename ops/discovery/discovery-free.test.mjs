import test from 'node:test';
import assert from 'node:assert/strict';
import { accounts, activity, athletes, lookup, meta } from './fixtures.mjs';
import { seed } from './seed.mjs';
import { deletes } from './remove.mjs';
import { createDynamoAthleteStore, createDynamoMetaStores, createDynamoActivityStore } from '../../src/index.js';

function offline() {
  const users = new Map(), rows = [], signed = [];
  const doc = { async send({ input: cmd, constructor }) {
    const table = rows.filter(r => r.TableName === cmd.TableName).map(r => r.Item);
    switch (constructor.name) {
      case 'GetCommand': return { Item: table.find(r => r.athleteId === cmd.Key.athleteId) };
      case 'TransactWriteCommand':
        for (const { Put } of cmd.TransactItems) {
          assert.match(Put.ConditionExpression, /^attribute_not_exists/);
          rows.push(Put);
        }
        return {};
      case 'ScanCommand': return { Items: table.filter(r => r.pk.startsWith(cmd.ExpressionAttributeValues[':p'])) };
      case 'QueryCommand': return { Items: table.filter(r => r.athleteId === cmd.ExpressionAttributeValues[':a'] && r.sk >= cmd.ExpressionAttributeValues[':s']) };
      default: assert.fail('unexpected storage operation');
    }
  } };
  const cognito = { async send({ input, constructor }) {
    switch (constructor.name) {
      case 'AdminGetUserCommand':
        if (!users.has(input.Username)) throw Object.assign(new Error(), { name: 'UserNotFoundException' });
        return users.get(input.Username);
      case 'AdminCreateUserCommand':
        assert.equal(input.MessageAction, 'SUPPRESS');
        assert(!users.has(input.Username));
        users.set(input.Username, { UserAttributes: [...input.UserAttributes, { Name: 'sub', Value: `sub-${users.size}` }] });
        return {};
      case 'AdminSetUserPasswordCommand': assert.match(input.Username, /^sub-/); return {};
      case 'InitiateAuthCommand':
        assert.equal(input.AuthParameters.USERNAME, accounts[0].email);
        return { AuthenticationResult: { IdToken: 'offline' } };
      default: assert.fail('unexpected identity operation');
    }
  } };
  async function fetch(url, opts) {
    assert.equal(opts.method, 'GET');
    const path = new URL(url).pathname;
    if (path === '/v1/playlists') return Response.json({ playlists: [
      { id: 'removed', removed: {}, songs: [] },
      ...['a', 'b', 'c', 'd'].map(id => ({ id, date: '2026-12-01', songs: [{ provider: 'beatsaver', mapId: id }] })),
    ] });
    assert(opts.headers.authorization === 'Bearer offline');
    signed.push(path);
    if (path === '/v1/me') {
      const store = createDynamoAthleteStore({ doc, table: athletes });
      return Response.json(await store.findOrCreateByIdentity('cognito:sub-0'));
    }
    if (path === '/v1/playlists/popular') return Response.json({ window: '30d',
      playlists: ['b', 'c', 'a', 'd'].map(id => ({ id, songs: [{ mapId: id }] })) });
    assert.equal(path, '/v1/workouts/for-you');
    return Response.json({ state: 'ready', basis: 'taste', workout: { songs: [{}], totalSeconds: 902 } });
  }
  return { users, rows, signed, doc, cognito, fetch };
}

test('24 suppressed Free identities, signed verification, stable replay and scoped delete plans', async () => {
  const io = offline();
  const first = await seed(io);
  assert.equal(first.inserted, 24);
  assert.deepEqual(first.signed.popular, ['b', 'c', 'a', 'd']);
  const snapshot = structuredClone(io.rows);
  assert.equal((await seed(io)).inserted, 0);
  assert.deepEqual(io.rows, snapshot);
  assert.equal(io.users.size, 24);
  const reads = ['/v1/me', '/v1/workouts/for-you', '/v1/playlists/popular'];
  assert.deepEqual(io.signed, [...reads, ...reads]);
  const store = createDynamoActivityStore({ doc: io.doc, table: activity, meta });
  const { picks } = createDynamoMetaStores({ doc: io.doc, table: meta });
  const counts = {};
  for (const account of accounts) {
    const owner = await lookup(io, account);
    const aid = owner.athlete.athleteId;
    const events = await store.recent(aid, new Date(Date.now() - 86400000).toISOString());
    assert.deepEqual(events.map(e => e.kind), ['song_play', 'playlist_play']);
    assert(events.every(e => e.testAccount === account.testAccount && e.sk === e.id && e.id.startsWith(`${e.at}#${account.testAccount}-`) && e.completed && !e.partial && e.context === 'workout'));
    const id = events[1].playlist;
    counts[id] = (counts[id] ?? 0) + 1;
    assert.equal(events[0].song, `beatsaver:${id}`);
    assert.equal((await picks.list(aid))[0].song, events[0].song);
    const plan = deletes(account, owner);
    assert.equal(plan.length, 6);
    for (const { Delete: d } of plan) {
      assert.equal(d.ExpressionAttributeValues[':marker'], account.testAccount);
      assert.match(d.ConditionExpression, /testAccount = :marker/);
      assert.equal(io.rows.filter(r => r.TableName === d.TableName && r.Item.testAccount === account.testAccount &&
        Object.entries(d.Key).every(([k, v]) => r.Item[k] === v)).length, 1);
    }
  }
  assert.deepEqual(counts, { b: 12, c: 6, a: 4, d: 2 });
});

test('reject a matching email without the Cognito marker before writes', async () => {
  const io = offline();
  io.users.set(accounts[0].email, { UserAttributes: [{ Name: 'sub', Value: 'foreign' }] });
  await assert.rejects(seed(io), { stage: 'Cognito ownership' });
  assert.equal(io.rows.length, 0);
});

test('reject tier changes instead of modifying an existing account', async () => {
  const io = offline();
  await seed(io);
  io.rows[0].Item.tier = 'paid';
  await assert.rejects(seed(io), { stage: 'Free athlete ownership' });
});
