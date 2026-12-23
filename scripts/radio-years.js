import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

import { clean, key } from '../src/radio-years.js';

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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const songs = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  console.log(JSON.stringify(await matchYears(songs, lines)));
}
