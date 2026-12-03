# Shared songs and local server-data backup

Status: in progress. Owner: song-store Task Lead, Coordinator session-43415b9f-d800-4133-977e-393b093a76a8.
Bead: aerobeat-web-assembly-r3wz (existing assembly ledger; service/vendor have no ledger).

## Current decision
Keep playlists as provider/song references. Store durable audio once per content digest, with provider pointers; keep private-library authorization unchanged. Reuse the central takedown store to block playback and regeneration and delete stored audio. Back up server application data to cookie, not machine configuration or secrets. No deploy in this lane; API owner deploys only after 0.1.2 promotion.

Next acceptance check: rerun backend tests with sharedSongAudio default OFF and explicit ON. Coordinator's legal rollout hold covers BeatSaver distribution AND cross-athlete library dedup. OFF must preserve upstream BeatSaver and per-athlete My Music. No production enablement until Derrick's legal clearance; no settings/deploy changes enable it.

## Goal and scope
1. Implement shared durable song audio and central deletion, including BeatSaver server audio delivery where existing client contracts permit it.
2. Implement a repeatable local backup of application S3 objects and DynamoDB records with a restore check. Never copy credentials, Secrets Manager, Cognito credentials, private notification settings, or machine environment.
3. Run focused tests and an actual local service/store flow; hand API owner the post-promotion deployment check. Real deployed acceptance remains pending until that gate opens.
4. Document operation and restore, commit and push intentional source changes.

No UI changes; screenshots and UI fidelity are not applicable. Work is isolated in sibling *-song-store worktrees. Spark Center CPU window: spark-d Dec 3 08:25–09:00 ET, cores8–9, ≤4GiB, no GPU; existing remote audio store untouched. Derrick changed backup destination to cookie INTERNAL NVMe /home/derrick/aerobeat-backup, not any USB drive; chip Coordinator approved, maintain100GB free and coordinate cookie Root before bulk writes. Current internal capacity938GiB total/533GiB used/358GiB free. S3 initial estimate: charts1.7GiB +site1.5GiB, plus small database export. No new paid infrastructure, public release, bulk migration or heavy workloads on pico. Heavy checks use a Spark CPU window booked with Spark Center. Existing untracked .tmp directories are unrelated and preserved.

## Tasks
- [in progress] Shared store and legal flag (Lead + music coder30146566-5e6e-4df1-89c1-d9b426db3d90). Service branch feat/shared-song-store2aaee0a and client branch feat/shared-song-audio-client0bd9802 pushed. Default-OFF follow-up in progress.
- [in progress] Backup/restore (coder57eed859-767e-47eb-98f6-47a21add2e65): code/tests committed through6a6ab61, extending safe partial reuse. ExistingAWS profile stays onpico; sanitized snapshots transfer throughSSH, never credentials. Baseline export jobbash-815 started08:39, cookie first bulk awaits actualApex case closure fromRoot (no fixedtimepromise).
- [in progress] Validation and docs: Spark full suite232/232+music8/8 passed preflag; client12/12 passed including defaultOFF. QA found/fixed missingLambdaunzip dependency and ordinary first-use temp/promotion races. BackupCLI8/8 local tests passed, realAWSrestore not attempted.
- [in progress] Integration handoff: bsgenLead6364dc40 and Integration467 have exact branches but must wait flagfollow-up and legal clearance. No production ingestion/delivery. Cookie nightly schedule and initial snapshot/restore verification still pending.

## References
Read both owning READMEs, existing ops/beatsaver-mirror.mjs, music.js, dmca.js, assembly verification standard and release process. Existing BeatSaver mirror remains an internal upstream archive, not the server backup.
Acceptance tracker is owned by this session; keys: shared-audio, central-takedown, server-backup. Nonvisual functional evidence only.

## Execution notes
2026-12-03: Main branches clean except unrelated untracked .tmp/. Starting at vendor66fb392. Shared behavior now legally gated defaultOFF, not approved for production enablement.

Build diagnosis08:47: exact esbuild failure was unresolved sibling vendor-cognito/vendor-stripe/vendor-youtube and @aws-sdk/client-sesv2. Expected normal deploy-equivalent Lambda bundle. Execution: isolated vendor src/lambda.js imports sibling adapters and SES SDK; the borrowed older worker dependencies lack those newer source/dependency siblings. Root cause is incomplete remote build lane, not failing shared-song source. Backup9/9tests already passed there. Alternatives (product imports/unsupported platform) contradicted by existing source and missing-path diagnostics. No previous corrective attempt. Unknown: remaining dependency graph until bundling reruns. Minimal reproduction: bundle isolated vendor with oldworker dependencies only. Fix/verification: copy current installed dependencies into OWNED Spark lane, sync missing sibling sources, use existing nativeSpark esbuild, rerun exact bundle+Node syntax check. Never modify existing worker environment.

Backup consistency08:48: API Lead confirms no guaranteed quiet writer window. No Spark/AWS catchupworkers currently, but public writes and DMCA tests remain possible. Baseline and scheduled copies are explicitly live, non-atomic, best-effort recovery data. No stop/globalsettings action authorized. A guaranteed quiescent/PIT recovery window is separate scope; restore must reapply all newer takedowns before audio can serve.
