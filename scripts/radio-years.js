import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

// Keep remix/version qualifiers and punctuation. No fuzzy artist or title guesses.
const clean = text => typeof text === 'string' ? text.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase() : '';
const key = (artist, title) => JSON.stringify([clean(artist), clean(title)]);

// Stream mbdump/release JSON lines. Only keep matches for the supplied catalog.
export async function matchYears(songs, lines, currentYear = new Date().getUTCFullYear()) {
  const wanted = new Set(songs.filter(s => clean(s.artist) && clean(s.title)).map(s => key(s.artist, s.title)));
  const years = new Map();
  for await (const line of lines) {
    const release = JSON.parse(line);
    for (const medium of release.media ?? []) {
      for (const { recording } of medium.tracks ?? []) {
        const date = recording?.['first-release-date'];
        if (!/^\d{4}(?:-\d{2}){0,2}$/.test(date)) continue;
        const year = Number(date.slice(0, 4));
        if (!year || year > currentYear) continue;
        const credits = recording['artist-credit'];
        if (!credits?.length || credits.some(c => !c.name)) continue;
        const artist = credits.map(c => c.name + (c.joinphrase ?? '')).join('');
        const id = key(artist, recording.title);
        if (wanted.has(id) && year < (years.get(id) ?? Infinity)) years.set(id, year);
      }
    }
  }
  return [...years].map(([id, year]) => {
    const [artist, title] = JSON.parse(id);
    return { artist, title, year };
  });
}

export function stationYears(songs, rows) {
  const years = new Map(rows.map(row => [key(row.artist, row.title), row.year]));
  const byId = new Map();
  for (const [id, song] of Object.entries(songs)) {
    const year = years.get(key(song.artist, song.title));
    if (Number.isInteger(year)) byId.set(id, year);
  }
  return byId;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const songs = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  console.log(JSON.stringify(await matchYears(songs, lines)));
}
