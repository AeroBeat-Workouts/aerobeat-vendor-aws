# Shared songs and local server-data backup

Status: in progress. Owner: song-store Task Lead, Coordinator session-43415b9f-d800-4133-977e-393b093a76a8.
Bead: aerobeat-web-assembly-r3wz (existing assembly ledger; service/vendor have no ledger).

## Current decision
Keep playlists as provider/song references. Store durable audio once per content digest, with provider pointers; keep private-library authorization unchanged. Reuse the central takedown store to block playback and regeneration and delete stored audio. Back up server application data to cookie, not machine configuration or secrets. No deploy in this lane; API owner deploys only after 0.1.2 promotion.

Next acceptance check: two library owners referencing identical bytes retain one durable audio object; removing one reference cannot break the other. A central takedown blocks all references.

## Goal and scope
1. Implement shared durable song audio and central deletion, including BeatSaver server audio delivery where existing client contracts permit it.
2. Implement a repeatable local backup of application S3 objects and DynamoDB records with a restore check. Never copy credentials, Secrets Manager, Cognito credentials, private notification settings, or machine environment.
3. Run focused tests and an actual local service/store flow; hand API owner the post-promotion deployment check. Real deployed acceptance remains pending until that gate opens.
4. Document operation and restore, commit and push intentional source changes.

No UI changes; screenshots and UI fidelity are not applicable. No new paid infrastructure, public release, bulk migration or heavy workloads on pico. Heavy checks use a Spark CPU window booked with Spark Center. Existing untracked .tmp directories are unrelated and preserved.

## Tasks
- [in progress] Shared store and integration (Lead); service music/pipeline and vendor wiring, targeted regression tests.
- [pending] Backup command, exclusion and restore tests (ordinary coder child); ops backup files only.
- [pending] Validate affected boundaries, review concrete defects, update documentation.
- [pending] Commit/push handoff; installed checks wait on API owner and 0.1.2.

## References
Read both owning READMEs, existing ops/beatsaver-mirror.mjs, music.js, dmca.js, assembly verification standard and release process. Existing BeatSaver mirror remains an internal upstream archive, not the server backup.
Acceptance tracker is owned by this session; keys: shared-audio, central-takedown, server-backup. Nonvisual functional evidence only.

## Execution notes
2026-12-03: Main branches clean except unrelated untracked .tmp/. Starting at vendor 66fb392. Current service design stores per-owner library audio and discards BeatSaver audio; this work intentionally changes that architecture under Derrick's direction. No API deployment authorized here.
