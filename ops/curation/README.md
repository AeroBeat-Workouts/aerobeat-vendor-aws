# AeroBeat playlist curation

The daily playlists (and through them the paid archive) are made by two agent Task Leads
under the AeroBeat Coordinator, with scripts for the mechanical work. Plan:
`gambit-bsgen/.plans/2026-12-01-aerobeat-tiers-v2.md`.

**Goal:** always 30 days of approved, scheduled dailies ahead of today.

## Tools

| Tool | What |
|---|---|
| `node ops/curation/themes.mjs [days]` | Upcoming US holidays (Nager.Date), observances, and film/game/album/book release dates from Wikidata (CC0, free for commercial use, no key). Takes about a minute. |
| `AWS_PROFILE=aerobeat node ops/curation/watchdog.mjs` | Buffer days and stuck playlists. Exit 0 ok, 1 warn, 2 alert, 3 emergency. |
| `POST /v1/admin/playlists` | Save a draft `{id, title, theme, songs:[{provider,mapId}]}`. |
| `POST /v1/admin/playlists/:id/check` | Mechanical checks (charts, audio, explicit, repeats, length, artists, BPM order). Stored on the playlist. |
| `POST /v1/admin/playlists/:id/status` | `{to, reason?, evidence?, date?}`. |
| `GET /v1/admin/calendar`, `GET /v1/admin/playlists` | Buffer and all playlists with their logs. |

All admin calls use the admin token (Secrets Manager `aerobeat-admin-token`) and **must**
send `x-aerobeat-actor: curator` or `x-aerobeat-actor: reviewer`. The server only lets an
actor approve what a different actor submitted.

## Curator Lead (monthly plan, weekly top-up)

1. Run `themes.mjs 60` and the watchdog. Treat Wikidata as a lead list, not truth: it mixes
   regional re-releases and ports with real launches, and albums/books are sparse.
   **Fill the gaps with your own web research** (big game launches, film premieres,
   album drops, cultural moments) and confirm dates from official sources before using
   them. Sources we may not use: TMDB (commercial use is paid) and IGDB (commercial use
   needs a partnership agreement); Trakt is allowed with attribution if ever needed.
   Then Plan themes for the days that are not yet
   covered, up to 30+ days ahead: holidays and big releases on or just before their date,
   plain genre/energy days in between. Titles are generic (no trademarks or logos).
2. For each day, pick 3–4 songs (15–25 minutes): BeatSaver first (popular, non-NSFW).
   YouTube only for topical songs BeatSaver lacks, within the existing rate limits.
3. Uncached songs: queue them at backfill priority
   (`node ops/enqueue-backfill.mjs <ids file>`); the Sparks make them in the nightly window.
4. When the charts exist: save the draft, run `check` as `curator` until it passes
   (swap songs as needed), then set `submitted` with a short note on the theme.
5. Peer-message the reviewer Lead with the playlist ids.

## Reviewer Lead (adversarial)

You judge, you never edit. For each submitted playlist:
1. Run `check` as `reviewer`. It must pass on its own.
2. Play it in the real AeroBeat game, end to end: use the web-assembly E2E runner against
   the deployed site with each song's package from the live API, and confirm every song
   loads, plays and scores in both Flow and Boxing.
3. Judge the choices: does it fit the theme? Is it a sensible workout (warm-up, peak,
   no jarring jumps)? Is anything inappropriate?
4. Approve with evidence: `{"to":"approved","evidence":"<E2E output path or summary + screenshot>"}`.
   Or `{"to":"changes_requested","reason":"..."}`. Then, while Derrick reviews early
   batches (setting `curation.derrickBatches`, default 4), set `derrick_pending`.
   Otherwise the admin schedules it.

## Derrick and release

Early batches wait in `derrick_pending`; Derrick (or the Coordinator on his word) sets
`scheduled` with the date. A playlist is released on its date and joins the archive.
An empty or blocked day falls back to the oldest archive playlist automatically.

## Watchdog

Run daily. Below 21 buffer days: warn the Coordinator. Below 14: alert Derrick. Below 7:
emergency (fallback playlists already cover days, but the curator must catch up now).
Also flags: reviews waiting more than 2 days, curator not resubmitting within 2 days, 3+
round trips on one playlist (needs a human), anything scheduled without review evidence.
