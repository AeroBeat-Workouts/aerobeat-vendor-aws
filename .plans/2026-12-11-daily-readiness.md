# Make Daily readiness agree with real availability

**Backend fix installed and verified. Fresh review: no further change. The current rc1 Daily still fails in the client.**

C4 assigned this slice December 11 at09:07ET. Owner: Backend2, session-e5a42381-4b4d-4ec5-acb8-1ba73ec55cdb. Coordinator: pico/session-43415b9f-d800-4133-977e-393b093a76a8. Bead: aerobeat-web-assembly-pibkd. Goal cap: Maximum safe integer. Existing paired branch retained.

## Outcome

1. **Diagnosis complete.** The natural nightly check ran out of time, not available songs. Eight current/next-day songs have no cached availability field. Three slow serial metadata/package pairs left only6.788seconds of the shared60-second window. The existing public-source fallback needs8seconds before starting. It therefore rejected exactly the last five songs as unavailable. Fresh real provider/archive probes confirmed all eight are public, Published and available. There is no stored negative flag to clear.
2. **Fix installed.** Run the same readiness checks in batches of four. Keep the60-second limit and every provider, takedown, identity and package guard. No cache writes, playlist replacement or broader gate changes.
3. **Actual deployed check passes.** The read-only nightly invocation at09:47–09:48ET inspected128 songs:128 ready, zero excluded/failures/pending/queued/submitted, and no worker launch. It checked the exact current/next calendar songs. Persisted nightly state and admission budget stayed unchanged. The general catalog still has3,746 songs left in its bounded sweep; this is not whole-backfill completion.
4. **Actual rc1 playback check fails.** Root467 used the genuine calibration → Home → Daily → Flow → Workout controls. First song63ea, Sabaton's Primo Victoria, fails client conversion: “Vorbis PCM samples must be finite and within [-1,1]; apply SDK gain/limiter first”. Package GET200 twice; zero picks POST/jobs; native audio/package remain null and clock0. The other three songs were NOT ATTEMPTED. This is not backend unavailability. Root/SDK's existing original-audio task aerobeat-web-assembly-ok04j owns remediation; no duplicate client Bead or retry was created. C4 was informed.
5. **Fresh backend review clean.** Independent reviewer8d309b2b-be64-47ed-aa08-4a78a0aad8c5 inspected product/test diffs, docs and actual build/deployment/dry-run evidence. Verdict: GO, no further in-scope change. Same guards, lease protections and closed1x5rp launch fix remain unchanged. Reviewer made no live AWS calls; Spark intake is separately peer-reported. Browser playability is NOT accepted.

## Diagnosis and boundaries

Natural report checkedAt:2026-12-11T07:30:49.379Z. It inspected128, found123 ready and excluded next-daybd3 then current63ea/a83b/b7aa/18cc. CloudWatch shows successful metadata/package pairs ending07:31:10.388/11.585,26.025/27.124 and41.310/42.591. The readiness deadline was07:31:49.379. The6.788-second shortage explains the exact five exclusions through the actual helper's budget rule. Historical provider status was not separately logged; no provider outage is claimed.

Before editing, considered cached negatives, a removed/private/NSFW source, provider failures and version selection. Consistent reads showed all eight cache rows absent. Independent real probes showed one Published version and available archives for all eight. No previous fix was attempted. The smallest correction is bounded scheduling of existing reads, not a new eligibility system.

No new intake/model/EC2 jobs, non-dry nightly call, source93 resubmission, playlist replacement, metadata seeding or IAM/config/template change. Root467 owns its existing Spark-A browser lane; the prebake owner retains its live ops/worker work.

## Verification and rollout

- New elapsed-time regression uses the actual eligibility helper, eight missing cache entries and18-second GET pairs. All eight pass within60seconds, with at most four requests in flight and no writes/launches. Focused nightly suite35/35.
- Full actual paired AWS suite271/0. The emulator half was explicitly skipped because emulators were unavailable, not passed.
- Existing clean Node22 builder passes seven actual bundled handler checks,708 inputs and ZIP quotas. AWS source e63b8b172bbd474d98f5bfe32b828551091b5fcf; service build source f795a97cc947c4ab9af26256f9991a8fdf670b8f (ops-only successor; service runtime unchanged).
- Installed09:40:27ET: ZIP1370c90b9adeb23bab945d155daedfd0abfc9dd2fb43e5d18d7a620352a61de7, CodeSHA E3DJC5resjurlF0VXa7f0Kv8ndL7Q+XRjXpiA1KmHec=, revisionc9103ec7-77fc-45f4-b918-37d0df297e87. Active/Successful.
- Actual previous ZIP65c83e52 was downloaded, hash-verified and saved0600 for rollback. Revision-guarded code update; full config/role/environment, published worker3ced4533 and template64 unchanged.
- Actual dry request5a0b97d0-f4f8-468f-a760-3dfd7285a45f ran09:47:07–09:48:21ET. Its71.15-second total includes the general scan; the readiness window remains60seconds. Initial local harness lacked client-lambda SDK and failed before invoking anything; reused the installed AWS CLI, without adding a dependency.
- Safe evidence: `.tmp/daily-readiness/{state.json,natural-report-logs.json,provider-probe.json,aws-full.log,build.log,before.json,deployed.json,installed-dry.json,installed-dry-response.json,installed-dry-tail.log}`. Do not print private config snapshots, signed URLs or rollback bytes.
- Root's actual5.211-second/22-frame silent IWER failure clip, metrics and network JSON are under `/home/derrick/.dsh/projects/aerobeat/aerobeat-web-assembly-menu-integration/.tmp/integration-e2e/public-20261211-143940/`. Clip: `workout-entitlements-guest-vr-today-2026-12-11-first-load.seekable.webm`. Handoff: Root `.tmp/daily-dec11-2802-handoff.md`; log28–49: `.tmp/daily-dec11-2802-run.log`. Root fresh reviewer d42d0f96-7efa-4a18-8488-1526821a99d2 inspected the actual clip/all frames/stills, JSON, metrics and log: PRODUCT NO-GO, first63ea never starts/client PCM validation; other three unknown. C4 directs a new original-native client candidate and all-four+5E IWER/Quest checks in that separate lane. No further oldrc1 attempt. These are failure evidence, never music/playback acceptance.

## Delivery records

Native acceptance owner is this session. Row keys: `daily-readiness-source`, `daily-priority-built`, `daily-readiness-installed`, `terminal-priority-source`. All46 historical rows remain preserved; no duplicate live matrix. Screenshot N/A for the nonvisual backend change.

README and the service source-audio handoff were updated; service docs8662769 were pushed and exact remote verified. Final AWS docs, Bead closure, memory rebuild and C4 handoff complete the wrap-up. The separately approved terminal-priority slice m1vj8 shares this deployment; its own plan records the exact Spark producer intake. Closed1x5rp is not reopened.
