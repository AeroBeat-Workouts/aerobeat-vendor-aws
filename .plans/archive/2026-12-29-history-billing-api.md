# History and billing API release — December 29

Status: complete. API installed at 7:43 PM ET. Current Latest passed on desktop and phone at 7:53 PM ET. Bead `aerobeat-web-ui-kp69.1` (#561), part of #559. Goal cap: Maximum safe integer.

The Coordinator authorized one code-only update to `aerobeat-api` at 7:28 PM ET. Keep the bookmarks baseline and change only the service from `8ce0204` through `1189e47` to `36ff254` and Stripe from `337554f` to `1d29b5d`. AWS stays at `1e3205c`. Stop for any different package scope or baseline. No client rollout, settings changes, payment operations or workout writes in this release.

Owner: `pico/session-a6479cff-da53-4f1a-9b6c-ea32ca4227c1`. Nonvisual server checks: `kp69-package`, `kp69-installed`. Client compatibility: `pico/session-a1c97aca-5cce-42c1-8dc0-ce3a2c467bdb` on Chip, using current non-AR Latest before client rollout. See the web UI athlete profile gaps plan and the AWS packaging README.

1. **Done — stage and compare.** The old service rejected AR song input and dropped it from run summaries. Local handler checks on the candidate returned four history rows: two AR, one webcam and one VR when filtered separately. Unknown input still returned 400. Stripe tests passed 21/21 and packaging tests 2/2. Independent ZIP review found only the expected JavaScript changes: AR, stored history names and optional same-site billing return paths. All five other files and all modes match. Scheduled metadata served 248/248 before release; this is not playback evidence.
2. **Done — update and check.** One conditional update installed `final.zip` at revision `d01f42d7-9e91-4c27-8395-103da502bb68`, Active and Successful. Signed profile, history, AR filter, bookmarks and billing status returned 200 with expected shapes before and after. Both test sessions were revoked (200). Daily retained its four songs and scheduled metadata passed 248/248 again. No rollback. Restore only against the confirmed candidate revision; code rollback cannot reverse data changes.
3. **Done — handoff.** Client owner notified at 7:43 PM ET. Coordinator and Daily owner received the API results. The feature owner reported Chip run `pd1` passed on existing Latest, desktop and phone, 7:51–7:53 PM ET. Profile, history, AR filter, bookmarks and billing status returned 200. Empty history and Bookmarks opened. Billing showed Plan and Manage billing without Upgrade. No page or HTTP errors. Both sessions signed out. Automatic bookmark merge was deliberately blocked. Empty history does not prove populated row names. No checkout, portal call or client rollout. No new AWS setup or operating instructions.

Test scope: the history test imports the full service runner, so the 60-second shell wait expired. The underlying unit finished in 81 seconds. `history.tap` lines 2492–2507 show all 16 history checks passed. The wider run reported unrelated search, cache and package failures; the feature owner also reported failures on the baseline. No full-suite pass claimed. AR writes and billing redirects were tested locally only.

Private release files on Pico under `/home/derrick/.dsh/projects/aerobeat/.review/hb29/`:

- `rollback.zip`: `201bb96478ea9acd9774d66569780cb1e42fed5e3d67a37ada3e955ab7ed9ba0`, installed revision `7be933a1-e56e-4e0f-a362-0ce3c6611c85`.
- `final.zip`: `6f4ab15a6a38ee454727e227f279b1d56046dbc343da1fb48b6e3c8062c70535`. Both payloads passed offline digest and signing checks.
