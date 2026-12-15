// AWS_PROFILE=aerobeat node ops/discovery/seed.mjs --seed
import { randomBytes, randomUUID } from 'node:crypto';
import { AdminCreateUserCommand, AdminSetUserPasswordCommand, InitiateAuthCommand } from '@aws-sdk/client-cognito-identity-provider';
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { normalizeEvent } from '../../../aerobeat-bsgen-service/src/domain/activity.js';
import { accounts, activity, athletes, check, cli, lookup, meta, pool } from './fixtures.mjs';

async function get(io, path, token) {
  const response = await io.fetch(`https://api.aerobeat-workouts.com/v1/${path}`, {
    method: 'GET', redirect: 'error', signal: AbortSignal.timeout(35000),
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  check(response.status === 200, `${path} HTTP ${response.status}`);
  return response.json();
}

// One atomic insert per identity. No overwrites, partial history or duplicate runs.
export function fixture({ testAccount, email }, sub, playlist, now) {
  const athleteId = randomUUID(), identity = `cognito:${sub}`;
  const createdAt = new Date(now).toISOString();
  const songs = playlist.songs.map(s => `beatsaver:${s.mapId.toLowerCase()}`);
  const events = [...songs.map(song => ({ kind: 'song_play', song })),
    { kind: 'playlist_play', completionId: `${testAccount}-workout` }].map((body, i) => {
    const event = normalizeEvent({ ...body, playlist: playlist.id, completed: true, partial: false,
      context: 'workout', difficulty: 'Hard' }, athleteId, () => now - (songs.length - i) * 1000);
    // Dynamo recent/since compare the ISO prefix of sk. Keep the fixture prefix in the suffix.
    const id = `${event.at}#${testAccount}-${i}`;
    return { ...event, id, sk: id, testAccount };
  });
  const pick = `pick#${athleteId}#${songs[0]}`;
  const athlete = { athleteId, kind: 'athlete', tier: 'free', identities: [identity], email, createdAt,
    updatedAt: createdAt, testAccount, discoveryEvents: events.map(e => e.id), discoveryPick: pick };
  const put = (TableName, Item) => ({ Put: { TableName, Item,
    ConditionExpression: TableName === meta ? 'attribute_not_exists(pk)' : 'attribute_not_exists(athleteId)' } });
  return [put(athletes, athlete),
    put(athletes, { athleteId: `ident#${identity}`, kind: 'identity', target: athleteId, testAccount }),
    put(athletes, { athleteId: `email#${email}`, kind: 'email', target: athleteId, testAccount }),
    ...events.map(e => put(activity, e)), put(meta, { pk: pick, via: 'playlist', at: now, testAccount })];
}

async function verify(io, athlete, password) {
  const auth = await io.cognito.send(new InitiateAuthCommand({ ClientId: '7nrgqs49odsj1g0lf8n9h0m5rr',
    AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: athlete.email, PASSWORD: password } }));
  const token = auth.AuthenticationResult?.IdToken;
  check(token, 'sign-in');
  const me = await get(io, 'me', token);
  check(me.athleteId === athlete.athleteId && me.tier === 'free', 'signed Free binding');
  const { state, basis, workout } = await get(io, 'workouts/for-you', token);
  check(state === 'ready' && basis === 'taste' && workout?.songs?.length > 0 && Number.isFinite(workout.totalSeconds), 'personalized workout');
  const { window, playlists } = await get(io, 'playlists/popular', token);
  check(window === '30d' && Array.isArray(playlists) && playlists.length && playlists.every(p => p.id && p.songs?.length), 'signed Popular');
  return { status: 200, state, basis, songs: workout.songs.length, seconds: workout.totalSeconds,
    popular: playlists.map(p => p.id) };
}

export async function seed(io) {
  const archive = await get(io, 'playlists'); // Public released archive, not the schedule or chart catalog.
  const playlists = archive.playlists.filter(p => !p.removed && p.id && p.date && p.songs?.length &&
    p.songs.every(s => s.provider === 'beatsaver' && typeof s.mapId === 'string' && /^[a-f0-9]+$/i.test(s.mapId)));
  check(playlists.length, 'released songs');
  let inserted = 0, verification;
  for (const [i, account] of accounts.entries()) {
    const { email, testAccount } = account;
    let owner = await lookup(io, account);
    if (!owner) {
      await io.cognito.send(new AdminCreateUserCommand({ UserPoolId: pool, Username: email, MessageAction: 'SUPPRESS',
        UserAttributes: [{ Name: 'email', Value: email }, { Name: 'email_verified', Value: 'true' }, { Name: 'name', Value: testAccount }] }));
      owner = await lookup(io, account);
      check(owner, 'new identity');
    }
    // Only the verification identity needs a new ephemeral password on a rerun.
    let password;
    if (!owner.athlete || i === 0) {
      password = randomBytes(32).toString('base64url') + '!9aA';
      await io.cognito.send(new AdminSetUserPasswordCommand({ UserPoolId: pool, Username: owner.sub, Password: password, Permanent: true }));
    }
    if (!owner.athlete) {
      // 12/6/4/2 finishes, favoring an older release so Popular differs from newest.
      const rank = i < 12 ? 1 : i < 18 ? 2 : i < 22 ? 0 : 3;
      const playlist = playlists[rank % playlists.length];
      await io.doc.send(new TransactWriteCommand({ TransactItems: fixture(account, owner.sub, playlist, Date.now()) }));
      inserted++;
      owner = await lookup(io, account);
      check(owner?.athlete, 'insert readback');
    }
    if (i === 0) verification = () => verify(io, owner.athlete, password);
  }
  return { free: accounts.length, inserted, signed: await verification() };
}

await cli(import.meta.url, '--seed', seed);
