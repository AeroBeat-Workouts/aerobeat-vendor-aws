// Theme calendar inputs for the curator Lead: upcoming US holidays, observances, game and
// movie releases for the next N days. Writes JSON to stdout; the curator turns it into
// playlist themes. Keys (IGDB/TMDB) are optional: missing keys skip that source.
//
//   node ops/curation/themes.mjs [days=60]
// Keys: env IGDB_CLIENT_ID / IGDB_CLIENT_SECRET / TMDB_TOKEN, or ~/.aerobeat/theme-keys.
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";

const days = Number(process.argv[2] ?? 60);
const keyFile = `${homedir()}/.aerobeat/theme-keys`;
const keys = { ...(existsSync(keyFile) ? Object.fromEntries(readFileSync(keyFile, "utf8").split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()])) : {}), ...process.env };
const from = new Date(); const to = new Date(Date.now() + days * 86_400_000);
const iso = (d) => d.toISOString().slice(0, 10);
const inRange = (d) => d >= iso(from) && d <= iso(to);
const out = { from: iso(from), to: iso(to), holidays: [], observances: [], games: [], movies: [], skipped: [] };

// US public holidays (Nager.Date, no key).
for (const y of new Set([from.getUTCFullYear(), to.getUTCFullYear()])) {
  const r = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${y}/US`).catch(() => null);
  if (r?.ok) for (const h of await r.json()) if (inRange(h.date)) out.holidays.push({ date: h.date, name: h.name });
}
// Observances that are not public holidays.
const OBS = [["02-14", "Valentine's Day"], ["03-17", "St. Patrick's Day"], ["10-31", "Halloween"], ["12-31", "New Year's Eve"], ["04-01", "April Fools' Day"], ["05-04", "Star Wars Day"]];
for (const y of new Set([from.getUTCFullYear(), to.getUTCFullYear()])) for (const [md, name] of OBS) if (inRange(`${y}-${md}`)) out.observances.push({ date: `${y}-${md}`, name });

// Game releases (IGDB via Twitch app credentials).
if (keys.IGDB_CLIENT_ID && keys.IGDB_CLIENT_SECRET) {
  const tok = await (await fetch(`https://id.twitch.tv/oauth2/token?client_id=${keys.IGDB_CLIENT_ID}&client_secret=${keys.IGDB_CLIENT_SECRET}&grant_type=client_credentials`, { method: "POST" })).json();
  const body = `fields date, game.name, game.hypes, platform.abbreviation; where date >= ${Math.floor(from / 1000)} & date <= ${Math.floor(to / 1000)} & game.hypes > 20; sort game.hypes desc; limit 30;`;
  const r = await fetch("https://api.igdb.com/v4/release_dates", { method: "POST", headers: { "Client-ID": keys.IGDB_CLIENT_ID, Authorization: `Bearer ${tok.access_token}` }, body });
  const seen = new Set();
  if (r.ok) for (const g of await r.json()) { const n = g.game?.name; if (n && !seen.has(n)) { seen.add(n); out.games.push({ date: iso(new Date(g.date * 1000)), name: n, hype: g.game.hypes }); } }
  else out.skipped.push(`igdb ${r.status}`);
} else out.skipped.push("igdb: no keys");

// Movie releases (TMDB, US theatrical).
if (keys.TMDB_TOKEN) {
  const r = await fetch(`https://api.themoviedb.org/3/discover/movie?region=US&with_release_type=3&primary_release_date.gte=${iso(from)}&primary_release_date.lte=${iso(to)}&sort_by=popularity.desc`, { headers: { Authorization: `Bearer ${keys.TMDB_TOKEN}` } });
  if (r.ok) for (const m of (await r.json()).results.slice(0, 20)) out.movies.push({ date: m.release_date, name: m.title, popularity: Math.round(m.popularity) });
  else out.skipped.push(`tmdb ${r.status}`);
} else out.skipped.push("tmdb: no key");

console.log(JSON.stringify(out, null, 1));
