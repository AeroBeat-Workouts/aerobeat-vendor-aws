import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchPinned } from '../scripts/recs-provider.js';
import { providerRequest, coverage } from '../scripts/recs-fill.js';

const song = 'beatsaver:ab', hash = 'a'.repeat(40), url = 'https://cdn.beatsaver.com/a.zip';
const hard = { characteristic: 'Standard', difficulty: 'Hard', nps: 2 };
const expert = { characteristic: 'Standard', difficulty: 'Expert', nps: 4 };
const version = { hash: hash.toUpperCase(), downloadURL: url, diffs: [hard, expert] };
const doc = { id: 'AB', nsfw: false, tags: ['rock'], metadata: { songAuthorName: 'A', songName: 'S', duration: 180, bpm: 120 },
  stats: { plays: 0, downloads: -1 }, versions: [version] };

test('absent tags and Standard ExpertPlus-only map survive the pinned coverage join', async () => {
  const diffs = [{ ...expert, difficulty: 'ExpertPlus', nps: 5.75 }];
  const { info } = await fetchPinned(song, hash, async u => u === url ? new Response(null, { status: 206 })
    : Response.json({ ...doc, tags: undefined, versions: [{ ...version, diffs }] }));
  assert.deepEqual(info.tags, []);
  assert.equal(info.nps, 5.75);
  assert.equal(info.npsDifficulty, 'ExpertPlus');
  const result = await coverage(new Map([[song, hash]]), async () => ({
    Responses: { 'aerobeat-meta': [{ pk: `songinfo#${song}`, info }] }
  }));
  assert.equal(result.matched, 1);
});

for (const status of [200, 206, 404]) test(`range ${status}`, async () => {
  let calls = 0, cancelled = false;
  const result = await fetchPinned(song, hash, async (u, o) => {
    if (++calls === 1) { assert.equal(u, 'https://api.beatsaver.com/maps/id/ab'); return Response.json(doc); }
    assert.equal(u, url); assert.equal(o.headers.range, 'bytes=0-0');
    return new Response(new ReadableStream({ cancel() { cancelled = true; } }), { status });
  });
  assert.equal(calls, 2); assert.ok(cancelled);
  if (status === 404) return assert.deepEqual(result, { skip: 'unavailable' });
  assert.deepEqual(result.info, { tags: ['rock'], artist: 'A', title: 'S', seconds: 180, bpm: 120, explicit: false, nsfw: false,
    available: true, nps: 4, npsDifficulty: 'Expert', sourceVersionHash: hash, beatSaverPlays: 0 });
});

for (const nsfw of [true, undefined]) test(`cache provider rating and exclude only confirmed nsfw=${nsfw}`, async () => {
  const { info } = await fetchPinned(song, hash, async u => u === url
    ? new Response(null, { status: 206 }) : Response.json({ ...doc, nsfw }));
  assert.equal(info.explicit, nsfw ?? 'unknown');
  assert.equal(info.nsfw, nsfw);
  assert.equal(Object.hasOwn(info, 'nsfw'), nsfw !== undefined);
  assert.equal(info.sourceVersionHash, hash);
  const result = await coverage(new Map([[song, hash]]), async () => ({
    Responses: { 'aerobeat-meta': [{ pk: `songinfo#${song}`, info }] }
  }));
  assert.equal(result.matched, nsfw === true ? 0 : 1);
});

for (const [i, patch] of [ ...[null, 0, 'false'].map(nsfw => ({ nsfw })), { id: 'ac' },
  { versions: [] }, { versions: [{ ...version, hash: 'b'.repeat(40) }, version] }, { metadata: {} }, { tags: null },
  { versions: [{ ...version, downloadURL: '' }] }, { versions: [{ ...version, diffs: [hard, { ...expert, nps: null }] }] }
].entries()) test(`reject before CDN ${i}`, async () => {
  let calls = 0;
  const result = await fetchPinned(song, hash, async () => { assert.equal(++calls, 1); return Response.json({ ...doc, ...patch }); });
  assert.ok(result.skip); assert.equal(calls, 1);
  if (i < 3) assert.equal(result.skip, 'invalidSafety');
});

test('back off on throttle and resume CDN probe without reloading metadata', async () => {
  const waits = [], urls = [];
  const request = providerRequest(async u => {
    urls.push(u);
    if (urls.length === 1) return Response.json({ ...doc, versions: [{ ...version, diffs: [hard] }] });
    if (urls.length === 2) return new Response(null, { status: 429, headers: { 'retry-after': '12' } });
    return new Response(null, { status: 206 });
  }, async ms => waits.push(ms), () => {});
  const { info } = await fetchPinned(song, hash, request);
  assert.equal(info.npsDifficulty, 'Hard');
  assert.deepEqual(urls.slice(1), [url, url]);
  assert.ok(waits.includes(12000));
  const result = await coverage(new Map([[song, hash]]), async ({ input }) => {
    const [key] = input.RequestItems['aerobeat-meta'].Keys;
    assert.equal(key.pk, `songinfo#${song}`);
    return { Responses: { 'aerobeat-meta': [{ ...key, info }] } };
  });
  assert.equal(result.matched, 1);
});
