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
- [done] Shared store and legal flag: service feat/shared-song-store HEADde19728, client feat/shared-song-audio-client HEADdada4ba0, AWS wiring-only7c84025 pushed. All defaults OFF, no production ingestion/delivery. Both source owners received exact handoff.
- [in progress] Backup/restore: code through3399799 includes automatic safe incomplete-run reuse; ops/timer integrationd92c401 pushed. Existing AWS profile stays onpico; sanitized snapshots transfer throughSSH, never credentials. Baseline export jobbash-815 started08:39 and still running08:53. Firstcookiebulk awaits actualApex case closure fromRoot; then ping owningCoordinator for AeroBeat claim and estimated duration.
- [done] Source validation: Spark233/233 suite +music10/10; client12/12 including defaultOFF+explicitON; backupCLI/restore9/9; deploy-equivalentLambda bundle+Node syntax pass. QA concreteLambdaunzip and concurrentfirst-use defects fixed. No AWS restore or public feature test performed.
- [in progress] Final backup activation: reviewed runtime installed onpico at ~/.local/lib/aerobeat-backup; systemd usertimer installed but DISABLED (is-enabled exit1 is expected). Coordinator approved enabling02:30America/New_York only after firstsuccessfultransfer+restorecheck. All children finished. SparkCPUwindow released08:52; no services/processes left running there. Remaining ownedlivejob: bash-815 only. No pipeline/legalfeature enablement.

## Exact resume point (08:53 ET)
1. DONE08:57 baseline bash-815 exited0: snapshot /home/derrick/.dsh/state/aerobeat-server-backup/2026-12-03T13-39-10.214Z-eeb1e128-8bb0-4fba-b21b-5bdccbb3f03b.8788objects; rowscatalog4341/queue4440/takedowns20/usage8/athletes39/meta146/activity10/social151.79secret-bearingrows excluded. Live/non-PIT.
2. DONE08:58 bash-848: actual restore routine restored8788objects+alltablecounts into ownedlocalfilesystem sinks; SHA/countvalidationpassed. Target /home/derrick/.dsh/state/aerobeat-restore-check-UWUush; this is NOT an AWS/PIT recovery test.
3. DONE latest/pending cache symlinks target completedsource, so installed wrapper reuses it without another export. Temporaryvendor node_modules symlink removed; all sourceworkingtrees clean/pushed. No live jobs remain. Root contacted atreadyboundary08:58; no transfer before closure+Coordinatorclaim.
4. Wait cookieRoot's actualApexcaseclosure notice; ask owningCoordinator for registeredAeroBeatclaim, then run installed wrapper. Only internal /home/derrick/aerobeat-backup is authorized; noUSB,>=100GBreserve.
5. Verify receiver copy; enable supplied nightly timer perCoordinator, record nextfiretime and snapshotpath. Complete backup acceptance, closeBead when actually satisfied, commit/push finaldocs and report.
6. API/client sharedfeature installed acceptance remains legal-held and separate from backup activation. Integration467 explicitly has NOT picked up these later commits; bsgenLead must queue/clear contract first.

## References
Read both owning READMEs, existing ops/beatsaver-mirror.mjs, music.js, dmca.js, assembly verification standard and release process. Existing BeatSaver mirror remains an internal upstream archive, not the server backup.
Acceptance tracker is owned by this session; keys: shared-audio, central-takedown, server-backup. Nonvisual functional evidence only.

## Execution notes
2026-12-03: Main branches clean except unrelated untracked .tmp/. Starting at vendor66fb392. Shared behavior now legally gated defaultOFF, not approved for production enablement.

Build diagnosis08:47: exact esbuild failure was unresolved sibling vendor-cognito/vendor-stripe/vendor-youtube and @aws-sdk/client-sesv2. Expected normal deploy-equivalent Lambda bundle. Execution: isolated vendor src/lambda.js imports sibling adapters and SES SDK; the borrowed older worker dependencies lack those newer source/dependency siblings. Root cause is incomplete remote build lane, not failing shared-song source. Backup9/9tests already passed there. Alternatives (product imports/unsupported platform) contradicted by existing source and missing-path diagnostics. No previous corrective attempt. Unknown: remaining dependency graph until bundling reruns. Minimal reproduction: bundle isolated vendor with oldworker dependencies only. Fix/verification: copy current installed dependencies into OWNED Spark lane, sync missing sibling sources, use existing nativeSpark esbuild, rerun exact bundle+Node syntax check. Never modify existing worker environment.

Backup consistency08:48: API Lead confirms no guaranteed quiet writer window. No Spark/AWS catchupworkers currently, but public writes and DMCA tests remain possible. Baseline and scheduled copies are explicitly live, non-atomic, best-effort recovery data. No stop/globalsettings action authorized. A guaranteed quiescent/PIT recovery window is separate scope; restore must reapply all newer takedowns before audio can serve.
