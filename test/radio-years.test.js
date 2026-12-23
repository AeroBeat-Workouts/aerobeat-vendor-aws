import test from 'node:test';
import assert from 'node:assert/strict';
import { matchYears } from '../scripts/radio-years.js';
import { stationYears } from '../src/radio-years.js';

const credits = [{ name: 'Echo', joinphrase: ' & ' }, { name: 'Luna' }];
const song = { artist: 'Echo & Luna', title: 'Café' };
const track = (date, changes = {}) => ({ recording: { 'artist-credit': credits, title: 'Cafe\u0301', 'first-release-date': date, ...changes } });
const release = tracks => JSON.stringify({ date: '2025', media: [{ tracks }] });

test('Eras uses earliest recording date for exact artist and title across releases and maps', async () => {
  const rows = await matchYears([song], [release([track('2002-01')]), release([track('1999-12-31'), track('2001'),
    track('1981', { title: 'Café (remix)' }), track('1970', { 'artist-credit': [{ name: 'Echo' }] })])]);
  assert.deepEqual(rows, [{ artist: 'echo & luna', title: 'café', year: 1999 }]);
  const years = stationYears({ a: song, b: { ...song, title: ' CAFÉ ' }, c: { ...song, artist: 'Echo' } }, rows);
  assert.deepEqual([...years], [['a', 1999], ['b', 1999]]);
});

test('Eras does not guess from release dates, missing credits or future years', async () => {
  assert.deepEqual(await matchYears([song], [release([{}, track(undefined), track('unknown'), track('2027'),
    track('1990', { 'artist-credit': [] })])], 2026), []);
});
