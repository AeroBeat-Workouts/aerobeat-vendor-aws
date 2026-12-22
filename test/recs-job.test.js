import test from 'node:test';
import assert from 'node:assert/strict';
import { runRecsJob, handler } from '../src/recs-job.js';
import { createRecsStorage } from '../src/recs-storage.js';

const now = Date.parse('2026-12-22T04:00:00Z');
const chart = { provider: 'beatsaver', sourceVersionHash: 'a'.repeat(40), difficulties: ['Hard'], packageBlobKey: 'private-blob' };
const info = { sourceVersionHash: chart.sourceVersionHash, artist: 'A & B', title: 'Song', tags: ['rock'], explicit: 'unknown', available: true, seconds: 220, nps: 3, npsDifficulty: 'Hard' };

function fixture() {
  const calls = [], pages = [], objects = new Map();
  const s3 = { async send({ input, constructor }) {
    if (constructor.name === 'PutObjectCommand') { objects.set(input.Key, input.Body); return {}; }
    if (constructor.name === 'ListObjectsV2Command') return { Contents: [] };
    if (constructor.name === 'GetObjectCommand') return { Body: { transformToByteArray: () => objects.get(input.Key) } };
    assert.fail(constructor.name);
  } };
  const doc = { async send({ input }) {
    if (input.TableName === 'qa-catalog') {
      const start = input.ExclusiveStartKey ? 100 : 0;
      pages.push(start);
      assert.match(input.ProjectionExpression, /sourceVersionHash/);
      const Items = Array.from({ length: start ? 1 : 100 }, (_, i) => ({ ...chart, mapId: (start + i).toString(16) }));
      if (start) Items.push({ ...chart, sourceVersionHash: null, mapId: 'abc' });
      return { Items,
        LastEvaluatedKey: start ? undefined : { pk: 'next' } };
    }
    if (input.TableName === 'qa-activity') {
      assert.equal(input.ExpressionAttributeValues[':s'], '2026-11-22T04:00:00.000Z');
      const play = { kind: 'song_play', song: 'beatsaver:0', completed: true, athleteId: 'private-player', at: '2026-12-21T00:00:00Z' };
      return { Items: [play, play, { ...play, athleteId: 'other', testAccount: true }] };
    }
    const keys = input.RequestItems['qa-meta'].Keys;
    for (const { pk } of keys) {
      assert.match(pk, /^songinfo#beatsaver:[0-9a-f]+$/);
      assert.notEqual(pk, 'songinfo#beatsaver:abc');
    }
    calls.push(keys.length);
    const retry = calls.length === 1 ? keys.slice(-2) : [];
    return { Responses: { 'qa-meta': keys.slice(0, keys.length - retry.length).map(({ pk }) => ({ pk, info })) },
      UnprocessedKeys: { 'qa-meta': { Keys: retry } } };
  } };
  return { doc, now, prefix: 'qa-', storage: createRecsStorage({ s3, bucket: 'test' }), calls, pages, objects };
}

test('nightly pages through charts, retries only unprocessed keys and publishes a readable aggregate', async () => {
  const f = fixture();
  const result = await runRecsJob(f);
  assert.deepEqual(f.pages, [0, 100]);
  assert.deepEqual(f.calls, [100, 2, 1]);
  assert.equal(result.coverage.maps, 102);
  assert.equal(result.coverage.unversioned, 1);
  assert.equal(result.coverage.matched, 101);
  const snapshot = await f.storage.readRecsSnapshot(result.date);
  assert.equal(snapshot.songs['beatsaver:0'].athletes, 1);
  assert.equal(snapshot.genres.rock.length, 101);
  assert.doesNotMatch(JSON.stringify(snapshot), /private-/);
});

test('coverage-only never reads activity or writes storage; wrong job rejected', async () => {
  const f = fixture();
  const send = f.doc.send;
  f.doc.send = command => { assert.notEqual(command.input.TableName, 'qa-activity'); return send(command); };
  assert.equal((await runRecsJob({ ...f, coverageOnly: true })).coverage.matched, 101);
  assert.equal(f.objects.size, 0);
  await assert.rejects(handler({ job: 'nightly' }), /Expected recs job/);
});

test('empty matches preserve the prior snapshot without reading activity', async () => {
  const f = fixture();
  const key = 'recs/snapshot-2026-12-22.json.gz';
  f.objects.set(key, 'prior');
  const send = f.doc.send;
  f.doc.send = command => {
    assert.notEqual(command.input.TableName, 'qa-activity');
    return command.input.RequestItems ? { Responses: { 'qa-meta': [] } } : send(command);
  };
  await assert.rejects(runRecsJob(f), /No matched songs/);
  assert.deepEqual([...f.objects], [[key, 'prior']]);
});

test('failed details scan never overwrites a previously published snapshot', async () => {
  const f = fixture();
  const key = 'recs/snapshot-2026-12-22.json.gz';
  f.objects.set(key, 'prior');
  const send = f.doc.send;
  f.doc.send = command => command.input.RequestItems ? { UnprocessedKeys: command.input.RequestItems } : send(command);
  await assert.rejects(runRecsJob(f), /Incomplete song details/);
  assert.equal(f.objects.get(key), 'prior');
});
