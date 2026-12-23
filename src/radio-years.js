// Keep remix/version qualifiers and punctuation. No fuzzy artist or title guesses.
export const clean = text => typeof text === 'string' ? text.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase() : '';
export const key = (artist, title) => JSON.stringify([clean(artist), clean(title)]);

export function stationYears(songs, rows) {
  const years = new Map(rows.map(row => [key(row.artist, row.title), row.year]));
  const byId = new Map();
  for (const [id, song] of Object.entries(songs)) {
    const year = years.get(key(song.artist, song.title));
    if (Number.isInteger(year)) byId.set(id, year);
  }
  return byId;
}
