# Make Daily readiness agree with real availability

Status: diagnosis in progress. C4 assigned December11 at09:07ET; priority is today's Daily in the currently published rc1, not the future audio build.
Owner: Backend2 session-e5a42381-4b4d-4ec5-acb8-1ba73ec55cdb. Coordinator: pico/session-43415b9f-d800-4133-977e-393b093a76a8. Bead: aerobeat-web-assembly-pibkd, discovered from m3i4e. Goal cap: Maximum safe integer. Existing paired branch; no branch switch.

## Decision and next check
Read the actual natural nightly report and cached availability, then compare with fresh public provider and installed package reads. Do not treat HTTP200 as playback.467 owns one genuine rc1 Daily playback/video on its existing Spark-A browser slot. No new intake/model/GPU jobs, no nightly non-dry invocation, no playlist replacement or takedown weakening. Preserve the new prebake Lead's live source/ops edits.

## Milestones
1. IN PROGRESS — reproduce false-unavailable vs actual-unavailable using the natural report, activity cache and current provider data. Parent owns Dynamo/report and source diagnosis; bounded child owns independent read-only provider observations.
2. PENDING — fix only the demonstrated cause, add a focused regression and run affected existing checks/actual build if product changes. Make an actual rollback before any approved normal code-only deployment; preserve configuration, worker/template and gates.
3. IN PROGRESS —467 owns CURRENT published rc1 Daily actual playback and short video, GET-only; parent supplies exact calendar owner and ready package/source paths. If a song fails, report it plainly to C4 with reason, not a metadata-only playability claim.
4. PENDING — one fresh review, native relevant results, concise docs, Bead/Git push, reusable memory and C4 handoff. No visual product change or mockup; backend screenshot N/A. Playback owner supplies actual capture.

## Diagnosis before edits
Observed:6364 read natural lastReport.checkedAt=2026-12-11T07:30:49.379Z. It flagged next-day bd3 and current63ea/a83b/b7aa/18cc as 'not an available public song';128 inspected,123ready,5excluded,0pending/queued/submitted. At09:02ET the existing read-only guard successfully read metadata and package for all8 calendar songs, in order63ea/a83b/b7aa/18cc/473a/133b/13e9/bd3. These are peer-reported until parent captures actual rows. Current source readiness calls takenDown and createNightlySongEligibility before package reads; eligibility trusts cached availablefalse indefinitely and only fetches missing values. Neither this cause nor current provider availability is yet proven.
Expected: ready Daily songs that remain public and available must not be falsely marked unavailable; real unavailability/NSFW/takedowns remain blocked. Today's actual rc1 source decode/play must be checked independently.
Execution: natural EventBridge nightly -> runNightly -> reconcile calendar current/next -> eligibility cache/provider -> metadata/package identity guards -> persisted kv nightly-default-backfill.lastReport.
Hypotheses: stale negative songinfo; upstream transient/range failure; first-version vs Published version; genuinely removed/private/NSFW; insufficient nightly readiness budget. Next observation distinguishes them without edits.
Previous fixes: none for this discrepancy. Unknowns: exact stored info and its freshness, actual provider results, full report and playlist IDs, current rc1 audio decode. Minimal reproduction/verification: read cached flagged song vs fresh same provider result, then existing eligibility adapter; playback with ready GET only.
Recommended fix: pending evidence. Do not clear flags or replace songs blindly.
