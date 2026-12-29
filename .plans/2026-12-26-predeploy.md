# Main API pre-deploy checks · aerobeat-web-ui-bfbg.26

## Dec 28 · 9:13 PM ET — server rating fix installed (bfbg.49.1)

Service aa9aeee is live. Fresh review passed the actual bundled rating path including first skip, idle skip, exact threshold, intermediate floor and uncapped gains. The rebuilt baseline differed from the downloaded production code only in three source-path comments. The rollback archive itself matched production exactly.

After Coordinator notice, run-u357578 installed 5aea0532d55db26a3d446d3770a48da4ea677366181b7c577c36ce8615776a6b, Active and Successful. Locked test sign-in, profile, rating, Stats, Billing and revocation returned 200. Daily selection stayed unchanged and 248/248 scheduled songs served. No rollback. No production test plays, Mix changes or client release. Screenshots not applicable to this server change.

Run-u357703 matched the prior replay and expected corrected result. Verified a private restorable backup before one conditional rating update. Strongly consistent readback matched the entire intended item. No activity or other accounts were changed. Account lock released and source owner notified. No further production actions authorized by this release.

## Dec 28 · 9:06 PM ET — corrected candidate (bfbg.49.1)

The first reviewer passed the counted-section case. Two additional checks found that a 16.4% song could lower R and a zero-hit song could change uncertainty and the last update time. The first build excluded short sections from the skip test and applied idle inflation too early. Source owner corrected both in aa9aeee. The new ZIP 5aea0532 passed both reproductions, 11/11 focused service cases, packaging 2/2 and CRC. ARM tools, licenses, year data, modes and PATH match the installed rollback. Daily metadata and packages passed 8/8. The reviewer for this corrected bundle, 1409778d-11d4-4cd1-a6d6-96b89871f01f, was confirmed running to verify skip, floor and cap behavior. Account 3 timing agreed. No deployment yet.

## Dec 28 · 9:00 PM ET — rating release on hold (bfbg.49.1)

Scope: release the server rating fix only. Floor each section at 2, skip songs below 25% weighted accuracy, and limit drops to 0.5 per song without limiting gains. No Mix or client release. Fresh production rollback matched 0bf7e8f9 and passed CRC. Service 0855101 on 152f31c with AWS f94f143 built candidate c438f279. Rating test file passed 5/5, packaging 2/2. Five non-JavaScript entries, executable modes and tool lookup match the ARM-tested release. QA reviewer 402ec393-033a-4ae6-903d-93c0a185fea9 confirmed running to inspect the bundled rating path with synthetic inputs.

Resolve skipped-song idle time and section selection with the source owner before deployment. Confirm account 3 timing and independent review, recheck Daily and notify the Coordinator. Avoid Dec 29 4:50–10:30 AM ET. Roll back on smoke failure. After success only, privately back up the one approved item, check replay against the expected score, conditionally update only that rating and verify by reading it back. Document sanitized results here.

## Dec 28 · 1:28 PM ET — release two installed (bfbg.41)

Code-only update run-u330971 returned 200. Installed 0bf7e8f94d72f10bce88ffac8b472e50716c201bc14ee60d91563116583ed5aa Active and Successful. Daily ID and four songs unchanged. Account 3 sign-in, profile, Stats, read-only Billing and revocation all returned 200. Private response contracts passed. Scheduled metadata served 248/248. No rollback. Screenshot N/A: API only.

Weight write skipped. Stripe webhook not observed; no replay. Song edit skipped by agreement with bb75: a library read can finish pending imports or clear stale uploads. Account released. Notified a1c9 for bfbg.45 and c5fe for 9n43 real upload verification. No invitation flag change or client acceptance claimed.

Preflight: exact Daily metadata and packages passed 8/8. Verified rollback 6e0cd976 and notified bb75 first. Same five non-JS files, modes and PATH setup as ARM-tested release one. Packaging 2/2, HTTP and cache 5/5, Billing composition 1/1 with correct runners. Service suite 592 passing, 14 failing vs 588/17 on 2594f12; all failing names pre-existing, including four separately reported TAP failures unchanged. Earlier optional filtered attempts timed out because the runner executes all tests. Independent reviewer d078b3fb-6157-4776-b6cd-7b512ba37e50 reproduced the bundled code and verified malformed JSON, raw webhook bytes and merged routes; GO. AWS 9e7ab91 catches parse errors without logging. No Weight body logging found in service or HTTP adapter. Gateway default stage had no access log format, trace setting or route overrides.

## Dec 28 · release two preparation (bfbg.41)

Merged service 152f31c includes release one, Weight, Stats, Billing and owner song edit. AWS bee5800 adds billing storage. Stripe 337554f. Fresh rollback ZIP matches installed release one and passed CRC. Verify API Gateway logging, merged tests, ARM parity and independent review before preflight. Smoke owner edit only on an owned account 3 song; otherwise report skipped. After revocation and successful release notify a1c9 for bfbg.45 and c5fe for song edits. Invitation links stay disabled.

Problem: malformed Weight JSON must not reach logs.
Observed symptom: Node 22 reports `Unexpected token 'D'` followed by part of a synthetic Weight body.
Root cause: unhandled JSON.parse before service dispatch would expose the exception to Lambda runtime logging. No actual private logs inspected or disclosure claimed.
Evidence: synthetic invalid value DEMO_NONPRIVATE reproduced the fragment. No service handler can catch a pre-dispatch error.
Failed approaches: none.
Corrective action: catch parse errors at the HTTP boundary and return a fixed 400 without logging. Leave Stripe bytes untouched.
Verification test: plain and base64 malformed bodies must return the same safe response without dispatch. Verify raw webhook and valid JSON dispatch.
Related files/components: src/lambda.js.
Remaining uncertainty: deployed gateway access-log format requires a separate check.

## Dec 28 · 1:07 PM ET — release one installed and verified

Daily owner confirmed the exact Dec 28 and Dec 29 IDs ending in `-release`. Guard 360b5df passed 23/23 tests and both live selections (8/8 metadata and packages). The authenticated Dec 29 selection matched the four scheduled maps. The fresh baseline matched 0c899c38. After notice to bb75, the code-only update installed 6e0cd976be09c011bc7d5217483d467243813235102bb15cc771a6a13ef414b5, Active and Successful. The public Daily retained its pre-update ID and four songs. Account 3 sign-in, signed profile and revocation returned 200; identity and handle contract passed. Scheduled metadata passed 248/248. No rollback. 4scdx #2435 not verified: no eligible stored examples.

Next: bfbg.41, including 9n43. Preserve the installed first ZIP for rollback. Notify 4a82 and bb75 before any deploy or rollback during Dec 29 4:50–10:30 AM ET. Use exact approved IDs, not a date-derived guess.

## Dec 28 · 12:58 PM ET — ARM passed; stopped before update

Derrick via bb75 at 12:55 PM ET approved the Spark D test with a 111 GiB abort floor and added owner song edit 9n43 (4f216dd) to release two only. The guarded CPU-only run (256 MiB, nice 19) passed both pinned hashes, tool lookup and synthetic silence (1.000000 seconds). Minimum sampled availability: 117555480 KiB. No remote scratch retained.

Problem: Release-one preflight stopped before any update.
Observed symptom: `daily-2026-12-28: missing or invalid scheduled daily playlist`.
Root cause: The guard and rollback health check construct a bare date ID. The Daily handler returns the selected playlist’s actual ID.
Evidence: Public Daily returned `daily-2026-12-28-release`, date 2026-12-28, four songs, no fallback or removal. ID equality alone reproduces the rejection; package reads had not started.
Failed approaches: None. No retry or mutation.
Corrective action: a647 to confirm both exact IDs with the Daily owner before changing the guard and health check. No wildcard or archive substitution.
Verification test: Reject wrong IDs, fallback and removed playlists; verify both exact selections, then rerun read-only preflight and baseline.
Related files/components: `ops/guard-predeploy-daily.mjs`, service `src/api/handler.js`, release health check.
Remaining uncertainty: Whether the selected list is the intended release rather than an unintended replacement. Owner confirmation required.

## Dec 28 · 9:49 AM ET — release approved, not deployed

Derrick via bb75: “For the server deploy, go ahead”. Owner: a647. This is a one-time code-only update of aerobeat-api. Never run deploy.sh. No Search, infrastructure, worker, migration or client changes. Maximum goal rounds: Maximum safe integer.

1. Confirm 4fbrt #2244 and 4scdx #2435 against the package. Include bfbg.32 only after fresh independent review. If any change requires the new profile UI, wait for its Latest install. Verify the account 3 smoke path before shipping.
2. Check both packaged tools with synthetic media on ARM64 before deployment. Respect the shared Spark D memory floor. Run the daily guard against the selected service. Confirm the installed baseline still matches the rollback. Stop before updating on any mismatch.
3. Send scope, ARM result and rollback steps to bb75. Update Lambda code only with the current revision guard. Verify installed hash, health, account 3 sign-in, authenticated /v1/me and sign-out. On failure restore the exact original ZIP, verify recovery and report. Code rollback cannot undo data writes.
4. Record the results here and in Beads, push the reviewed record and report to bb75. Keep all unrelated holds in place.

At 10:12 AM ET: Waiting for a safe ARM window. No cloud action yet. The original rollback ZIP and base candidate passed integrity checks and matched the full hashes below. Both code-update payloads were prepared offline with dummy credentials under the 256 MiB cap (peak RSS under 64 MiB). Five synthetic sign-in cases exercised session revocation, including a failed profile read. These checks do not prove installed behavior.

Dec 28, 10:18 AM ET: Select invite fix 6fd87ab. Its owner reported fresh independent GO, 556 passes versus 555 on base with the same 17 failures, and 140 moderation checks passed. ZIP 6e0cd976be09c011bc7d5217483d467243813235102bb15cc771a6a13ef414b5 passed integrity and default fingerprint checks. Compared to base, only invite logic and comments changed in the bundle. All five other files matched. No Weight, billing or stats.

Both operator guards now send readOnly=1 for BeatSaver maps and packages and stop before map reads on any other provider. Run the updated guards from this checkout, pointing the Daily guard at the selected service source. Offline Daily checks passed 20/20; scheduled metadata checks passed both mocked cases. No installed result yet. For 4scdx, verify only existing stored examples with read-only requests; report missing examples as unverified.

## Second release · aerobeat-web-ui-bfbg.41 · pending first release

Dec 28, 10:35 AM ET: Derrick via bb75 approved a separate update. Owner: a647. Do not combine it with release one. Wait for bfbg.26 to deploy and pass smoke checks first. Release one still needs Backend3’s Spark D signal and ARM pass. At 12:30 PM ET, notify bb75 if still waiting. No other ARM host.

1. Retain invite 6fd87ab. Integrate Weight dbbd72b, Stats bf5e81a and Billing as a unit (service 36a522c, Stripe 337554f, AWS ea63210). At 10:52 AM ET bb75 confirmed Derrick enabled customer.subscription.created. Do not modify Stripe settings.
2. Check request-body logging across the gateway and Lambda, including malformed JSON. Weight must not appear in logs. Verify the merged build, obtain fresh independent review and confirm identical ARM tools and lookup or repeat the assigned ARM check. Preserve release one as the new exact rollback ZIP after verifying its installed hash.
3. Repeat the read-only guards, preflight notice and revision-guarded code-only procedure. First check whether Stripe’s next delivery received HTTP 2xx. If there is no delivery evidence, report “not observed”; do not trigger or replay an event. Then check health, account 3 profile, signed stats and read-only billing status. Skip the optional Weight write and report it as skipped. Revoke the session. Restore the verified first ZIP on failure. Update release notes and Beads and report the actual results.

## Dec 26 · original offline scope

1. Verify queue restart/reset behavior with synthetic DynamoDB Local. Passed 5/5 in isolated containers against identical reviewed source, including concurrent presses, stale reads and 24-hour expiry.
2. Repair the index-only ZIP on AWS c5a7af7 paired with service e12b891. Require explicit local year metadata, validate it and include it beside index.mjs. Check a real offline ZIP and missing/invalid inputs. Keep daily guard before packaging and cloud mutations.
3. Compare packaged main with static installed 0c899c38 and the reviewed paired bundle. Document differences, run fresh independent QA, then request bb75 GO before merging. This is not deployment approval.

## Dec 26 · 1:30 PM ET — year packaging passes, release parity incomplete

Local ZIP SHA-256 32d36dafa812ab9045ae154c13ff820b4e5cad503bb69e33659dd31ef838ce61 contains index.mjs and radio-years.json at root. Node offline ZIP test passed 1/1 including invalid input and previous archive preservation. Daily guard tests passed 19/19. Independent reviewer 7f6718a1 confirmed both CRCs, metadata, bundle comparison and guard order. GO for this fix only.

Static comparison with the exact installed archive 0c899c387f1a52ce9d87fa37bc15b70c4dacb70974a19c466726f920a8d1256e:

- Year data matches byte for byte (4e789ebada54309060cfb0630b0407f99621879d5850f724e3d803a9595cf1e4). All 2,315 rows have artist, title and integer years from 1950 through 2026.
- Installed index 6d4af2c1 imports radio.mjs. Local index f1887d9d bundles stationYears directly and retains the sibling data lookup. The raw index diff is 46,000 insertions and 45,049 deletions. After removing only worktree path differences for AWS dependencies and vendor siblings, local index matches reviewed bfbg.25 bundle 9dc0388e exactly. See service plan 2026-12-26-api-parity.md for checked routes, account and recording rights, selected flags and Radio. No Search addition. Both indexes gate restart on existing jobs and exempt backfill. AWS and service src/test at the main bases match af5545b and f943eaa respectively.
- **Unresolved:** installed also contains bin/ffprobe, bin/ffmpeg, licenses/audio-codecs.txt and licenses/GPL-3.0.txt. None are in the local ZIP. Both entry points invoke ffprobe by name. Do not assume media duration works without it. Per bb75, keep this change year-only. Separate blocker aerobeat-web-ui-bfbg.27 must resolve codec inputs and runtime lookup before release. No installed test, deployment or cloud action.

## bfbg.27 · approved by bb75 after year-only 8344917 reached main

1. Use only the two ARM64 tools and two license files from the verified local 0c899c38 ZIP as external inputs. Pin their hashes, preserve permissions, never commit binaries or old JavaScript.
2. Test the offline ZIP, reject missing or changed inputs, and verify tool lookup on import of the packaged entry point. Document the local build command and limits.
3. Get fresh independent review and bb75 GO before merging. No cloud or deployment.

Offline ZIP 4c75bced07589f6eef4d6f61caf1407684f61ad92ddc77bff2868344dfd37a2c is 50,300,646 bytes. All five non-JavaScript files match 0c899c38 byte for byte. Both ARM64 tools have mode 0755. Compared with the year-only build, the only JavaScript difference puts the package bin directory first on PATH. Node 22 packaging tests passed 2/2, including import of the unpacked Lambda, resolving both commands without inherited Lambda paths, and missing/changed rejection for each of four files. Daily guard passed 19/19. Pico is x86-64; this verifies lookup, not ARM execution or an installed deployment.
