// Theme calendar inputs for the curator Lead: upcoming US holidays and observances, and
// film, game, album and book releases for the next N days (Wikidata). No keys needed.
// Writes JSON to stdout; the curator turns it into playlist themes.
//
//   node ops/curation/themes.mjs [days=60]

const days = Number(process.argv[2] ?? 60);
const from = new Date(); const to = new Date(Date.now() + days * 86_400_000);
const iso = (d) => d.toISOString().slice(0, 10);
const inRange = (d) => d >= iso(from) && d <= iso(to);
const out = { from: iso(from), to: iso(to), holidays: [], observances: [], movies: [], games: [], albums: [], books: [], skipped: [] };

// US public holidays (Nager.Date, no key).
for (const y of new Set([from.getUTCFullYear(), to.getUTCFullYear()])) {
  const r = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${y}/US`).catch(() => null);
  if (r?.ok) for (const h of await r.json()) if (inRange(h.date)) out.holidays.push({ date: h.date, name: h.name });
}
// Observances that are not public holidays.
const OBS = [["02-14", "Valentine's Day"], ["03-17", "St. Patrick's Day"], ["10-31", "Halloween"], ["12-31", "New Year's Eve"], ["04-01", "April Fools' Day"], ["05-04", "Star Wars Day"]];
for (const y of new Set([from.getUTCFullYear(), to.getUTCFullYear()])) for (const [md, name] of OBS) if (inRange(`${y}-${md}`)) out.observances.push({ date: `${y}-${md}`, name });

// Releases from Wikidata (CC0, free for commercial use, no key). Day-precision publication
// dates; ranked by sitelinks (how many Wikipedias cover it) as a popularity signal.
const TYPES = { movies: ["Q11424", "Q18011172"], games: ["Q7889"], albums: ["Q482994"], books: ["Q7725634", "Q571"] };
for (const [kind, qids] of Object.entries(TYPES)) {
  const q = `SELECT ?item ?label ?date ?links WHERE {
    VALUES ?type { ${qids.map((x) => `wd:${x}`).join(" ")} }
    ?item wdt:P31 ?type; wdt:P577 ?date.
    FILTER(?date >= "${iso(from)}T00:00:00Z"^^xsd:dateTime && ?date <= "${iso(to)}T00:00:00Z"^^xsd:dateTime)
    ?item wikibase:sitelinks ?links. FILTER(?links >= 5)
    ?item rdfs:label ?label. FILTER(LANG(?label) = "en")
  } ORDER BY DESC(?links) ?date LIMIT 60`;
  const r = await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(q)}`, { headers: { "User-Agent": "AeroBeatCuration/1.0 (aerobeat.workouts@gmail.com)" }, signal: AbortSignal.timeout(60_000) }).catch(() => null);
  if (!r?.ok) { out.skipped.push(`wikidata ${kind} ${r?.status ?? "network"}`); continue; }
  const seen = new Set();
  for (const b of (await r.json()).results.bindings) {
    // A work can list several release dates (per country); keep the first in range.
    const name = b.label.value; if (seen.has(b.item.value)) continue; seen.add(b.item.value);
    out[kind].push({ date: b.date.value.slice(0, 10), name, wikipedias: Number(b.links.value), source: "wikidata" });
  }
}
out.sources = "US holidays: Nager.Date. Releases: Wikidata (CC0). Gaps: curator web research.";
// IGDB is not used: commercial use needs a partnership agreement with IGDB (partner@igdb.com)
// plus user-facing attribution. TMDB is not used: commercial use is paid.

console.log(JSON.stringify(out, null, 1));
