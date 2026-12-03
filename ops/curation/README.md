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
| `POST /v1/admin/playlists/:id/check` | Mechanical checks (charts, audio, explicit, repeats, length, artists, BPM spread, NPS curve). Stored on the playlist. |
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

## Shared rubric (curator and reviewer)

A playlist passes when it meets every rule below. The reviewer sends a playlist back only for
a rule failure, and quotes the rule number and the evidence. Anything else (taste, a slightly
better song, a loose genre fit) goes in the approval note, not a send-back.

1. **Mechanical:** `check` passes. 3–4 songs. 15–25 minutes total.
2. **Lyrics:** no song has an f-, s-, b- or n-word, a slur, a sexual lyric or clear sexual
   innuendo, drug use presented as good, hate imagery, or self-harm or suicide. Check the
   album lyrics (lrclib or equivalent). For non-English songs, check a translation, not just
   a word list. Mild words ("damn", "hell"), sad or dark themes, romance, fight or war
   imagery, and passing mentions of drinking or the supernatural pass.
3. **Theme:** a player reading the title would recognise every song as fitting it. For
   holiday days, every song is about that holiday or its season. Filler that clearly belongs
   to another theme (a Halloween song on Christmas, a love song on a holiday day) fails.
   Winter, snow and carol-style instrumentals count as the Christmas season. Release-day songs
   must fit that release's world. If
   no songs fit, retitle the day as a generic mix instead of padding it. Holiday and release
   days: at least 3 of 4 songs on theme. Generic "mix" titles accept any song that passes
   the other rules.
4. **Workout curve:** use each song's Expert chart (or Hard if there is no Expert) and its
   notes per second (NPS). The first song has the lowest or second-lowest NPS. No step up
   between neighbouring songs is more than 1.6 NPS (a step down into a cool-down is fine). The hardest song is not last. No song
   is above 6.0 NPS.
5. **Title:** generic. No trademark, and no exact film, game, show or brand title.
6. **Repeats:** no artist (including a featured artist, remixer, or the same soundtrack's
   composer) twice within any 7 days of the calendar. No song (by title) twice anywhere in
   the calendar or within one playlist (two versions of one song count as a repeat). An
   artist exactly 7 days apart passes.
8. **One send-back lists every failure at once.** Curator-requested pre-fixes are not
   reviewer round trips. Notes that are never a send-back: mild lyrics, small theme
   stretches on generic days, maps waiting for a game republish.
7. **Game:** the reviewer's game E2E passes. A failure caused by the game, the runner or the
   network is not the playlist's fault: the reviewer reports it to the owning Lead and holds
   the playlist instead of sending it back.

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
