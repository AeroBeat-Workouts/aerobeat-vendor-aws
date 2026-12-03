# Shared songs and local server-data backup

Status: complete, 2026-12-03. Owner: song-store Task Lead. Coordinator: session-43415b9f-d800-4133-977e-393b093a76a8.
Bead: aerobeat-web-assembly-r3wz in the existing assembly ledger. Follow-up: aerobeat-web-assembly-9vqf.

## Outcome
Shared-song storage, delivery and central deletion are implemented and tested. They remain OFF by default until Derrick gives legal clearance. Today's upstream BeatSaver playback and per-athlete private library remain the default. No production feature flag or API deployment was changed in this assignment.

The application-data backup is active. A verified first copy is on cookie's INTERNAL NVMe, not USB. A pico user timer runs the backup nightly at 02:30 America/New_York using pico's existing AWS profile. Only sanitized application data crosses SSH; credentials do not.

## Completed tasks
- [done] Shared storage and default-OFF legal flag: service feat/shared-song-store HEAD de19728, client feat/shared-song-audio-client HEAD dada4ba0, AWS wiring-only commit 7c84025. All pushed and handed to API/client owners. API integration and legal enablement remain their separate gate.
- [done] Central tombstone: blocks package/audio delivery and regeneration, deletes shared bytes once, preserves owner metadata for the existing DMCA process.
- [done] Backup and restore: CLI through 3399799; operational integration d92c401. Automatic reuse of unchanged objects from complete or safely indexed interrupted runs. Fresh DynamoDB scans on every run. No automatic deletion.
- [done] Validation: Spark service233/233 plus music10/10; client12/12; backup/restore9/9; deploy-equivalent Lambda bundle and Node syntax passed. Spark CPU window released08:52, with no services left running.
- [done] First receiver copy, post-transfer checksum comparison, actual-snapshot local restore, nightly activation and operator documentation.
- [done] Nonvisual acceptance rows shared-audio, central-takedown and server-backup: 3/3 passed. First two are local-built, backup is installed. No screenshot is applicable; no public shared-feature acceptance is claimed. Live matrix remains in this session's acceptance_tracker, not duplicated here.

## Installed backup and exact evidence
Source snapshot: /home/derrick/.dsh/state/aerobeat-server-backup/2026-12-03T13-39-10.214Z-eeb1e128-8bb0-4fba-b21b-5bdccbb3f03b.
Receiver snapshot: cookie:/home/derrick/aerobeat-backup/2026-12-03T13-39-10.214Z-eeb1e128-8bb0-4fba-b21b-5bdccbb3f03b; latest points there.

- bash-815: real AWS export completed08:57, 8,788 objects; catalog4341, queue4440, takedowns20, usage8, athletes39, meta146, activity10, social151. Total9,155 rows. Excluded79 secret-bearing rows. Static site artifacts are reproducible and not part of application-data recovery.
- Root confirmed actual Apex normal closure before transfer. Coordinator supplied shared AeroBeat claim611cd4274b82444fa6430bdb01c937b1. No claim workaround or Apex control changes.
- bash-859: capped10MiB/s, idle-I/O first transfer exited0 at09:09. Receiver1.8GiB on /dev/nvme0n1p2;356GiB free. Root received start/finish notices; Coordinator was asked to release its claim after all cookie reads finished.
- bash-862: full receiver checksum dry-run exited0, ZERO differences. No destructive synchronization performed.
- bash-863: post-transfer real restore routine restored the actual snapshot into owned isolated local filesystem destinations, validating all8,788 object hashes and all table counts. This is NOT an AWS restore or an atomic recovery-point test. Temporary restore outputs are removed after recording results.
- Runtime: /home/derrick/.local/lib/aerobeat-backup. Installed scripts compared byte-for-byte with reviewed source.
- systemd user timer aerobeat-server-backup.timer enabled and active; next run2026-12-04 02:30EST. User linger=yes. Backup service remains inactive between scheduled runs, with no surprise catch-up launched on activation.
- Retain pico's staging cache for incremental reuse and interrupted-transfer recovery. Receiver and source snapshots are immutable. No credentials, environment files or Cognito/Secrets Manager exports are included.

## Limits and follow-up
Live S3 listing plus database scans are not a cross-service point-in-time transaction. Public writes remain possible, so a later record can refer to bytes outside that snapshot. No production stop or guaranteed quiet window was authorized. Restore must reapply all newer takedowns before audio can serve.

Follow-up aerobeat-web-assembly-9vqf asks for a deliberate recovery/retention policy and an isolated AWS restore drill. This is safe to leave for later for today's best-effort backup, but should be resolved before promising coherent whole-service recovery or growing the corpus substantially. Current backups retain history and stop at a110GiB preflight floor rather than deleting it. No automatic retention, failure-alert mechanism, paid infrastructure or new restore target is authorized by that follow-up.

## Implementation notes and decisions
- Playlists retain references; shared originals are stored once per digest with provider pointers. Normal owner deletion removes a reference; central removal blocks all references.
- One default-OFF legal flag covers both BeatSaver distribution and cross-athlete library dedup. Server SHARED_SONG_AUDIO and client VITE_SHARED_SONG_AUDIO require explicit true. They were not enabled.
- QA reproduced and fixed Lambda's unavailable unzip executable, concurrent archive cleanup, and concurrent legacy promotion races. Metadata/audio extraction now uses fflate and per-request temporary archives.
- An initial isolated Lambda bundle lacked newer sibling adapters and the SES SDK. Filling only the owned Spark build lane resolved it; no existing worker environment changed.
- Initial backup destination assumptions were corrected to cookie's internal home disk. No USB drive repair or NAS configuration occurred. A future NAS only changes the reviewed destination/mount checks, not the snapshot format.

## Handoff
No owned implementation or validation remains. No live worker, test service or background command remains. Runtime backup service/timer and deliberate staging cache remain installed. Source feature integration stays with the API/client owners and remains legally held; do not consume the earlier unflagged client commit alone.

See ops/server-backup.README.md for operation, exclusions, restore and disabling the timer. Intentional code was committed on isolated feature branches and pushed, not unilaterally merged or deployed.
