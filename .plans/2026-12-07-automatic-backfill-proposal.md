# Approved nightly backfill and daily readiness

Status: APPROVED IMPLEMENTATION by Derrick through C4, December 7 19:50 ET. Parent owns the new Bead and ledger; implementation child has read-only ledger scope. Existing November30 on-demand EC2 worker is retained, including one-worker limit, existing runtime timeout and ten-minute idle termination. No always-on Spark, capacity claim, new polling service, cloud mutation or deployment is authorized for this child. Backend2 is the sole API ZIP/environment deployer after C4 GO.

## Current checkpoint (20:13 ET)

Source implementation and offline validation complete; next owner is Backend2 for the separately authorized actual build/deployment and installed checks, after C4 GO. Approved-scope checkpoint ae6c8d8 was committed/pushed before consequential code. Owning files: `src/nightly-backfill.js`, `src/lambda.js`, `test/nightly-backfill.test.js`, README and `ops/NIGHTLY-BACKFILL-RUNBOOK.md`. No paired-service, guard, fixture, worker-template, cloud or deployment changes from this child.

Implemented actual bundled-service default identity with runtime stable/converter pins and omitted analysis overrides. Existing nightly dispatch now reconciles current/NEXT calendar owners and GETs actual deployed metadata/packages. Eight sequential submit calls maximum, 128 inspected references, 180-second admission budget bounded further by Lambda remaining time; readiness gets at most60 seconds to leave repair time. Existing metastore stores cursor/pending/last-reconciled identity only when the worker is compatible. Public availability, tombstones and private exclusions remain intact. Terminal/unknown jobs and missing blobs alert instead of being resubmitted. Existing max-one EC2 launcher handles admitted backfill; no Spark service or extra polling schedule.

Validation: focused16/16 and full npm test142/142 PASS; unavailable AWS emulators explicitly skipped. Syntax and git diff checks PASS. Read-only QA child0a4053f8-26f5-4d5d-ae15-ca5a2132c8b3 was verified running, reported missing-blob false-ready and launch-failure state-order defects; both fixed with regression cases. Its timeout finding is a required Backend2 rollout item, not a child cloud action. These are source-only fixtures/review, NOT installed-nightly, worker generation or alert-delivery acceptance. Screenshots N/A: nonvisual backend scope. Parent owns live acceptance/ledger; no parallel mock acceptance matrix is claimed.

Required Backend2 prerequisites: actual compatible worker MIN_PRIORITY=0 (current template is1), actual WORKER_GENERATOR_FINGERPRINT/WORKER_CONVERTER_FINGERPRINT plus WORKER_MIN_PRIORITY=0 in Lambda, and Lambda timeout240s (current29s is insufficient). Existing ops alert logs are always written; optional NIGHTLY_ALERT_TO reuses transactional notifications without enabling flags. C4 owns the existing ops relay and independent missed-nightly lastCheckedAt check. Early API/event/command handoffs sent to parent before documentation completion. Exact dry event: {job:"nightly",backfillDryRun:true}; it skips ALL writing nightly jobs, enqueue and launch. See runbook for operator commands and actual acceptance boundaries. No cloud writes, queue POST, paid work, ZIP build or install test performed.

Acceptance: controlled source tests for identity/no-op, bounded missing-only admission, repeat dedup, private/tombstone exclusion, failed/unknown jobs without resubmission, readiness actual package GET failure, and worker progress. Then full vendor suite, owned commit/push and early Backend2 API/runbook handoff. These are source-only results, not installed-nightly acceptance. Backend2 must separately perform the approved bounded installed dry/readiness and authorized enqueue test. Child must not deploy, POST queues, generate paid work or edit paired service worktrees.

Historical options below are superseded by this approval where they propose 15-minute polling, Spark services or unbounded bulk generation; they remain context only.

## Why

The existing Spark script is a manual launcher, not a scheduled backfill service. Retained logs last show Dec2; no running generation workers were found on four Sparks. The enabled AWS nightly rule handles referrals/DMCA/notifications, not charts. It cannot repair a recipe-key change. Today's incident also showed a paired deployed default differing from canonical source: blindly syncing canonical worker code would generate the wrong identity even if it ran overnight.

## Recommended small design

1. **Retain existing on-demand EC2 generation as the initial option.** Its launcher already reacts to queue work and stops after10 idle minutes; no new always-on process is needed just because Spark worker count is zero. Add health reporting for launch failure, queued-job age, heartbeat and successful package output. Backend2 owns the genuine cold pick→poll→package check. A future Spark-aware launcher could prefer a currently claimed, compatible Spark worker and use EC2 only when none is healthy; an always-on Spark worker is another OPTIONAL choice, not an approved implementation. It would require systemd restart/logs, explicit CPU/GPU-memory limits, health alerts and agreement with Spark Center. Never kill/restart foreign GPU work or release claims.
2. **One scheduled reconciliation job.** At a fixed interval, read the actual deployed default recipe identity: generator fingerprint, converter identity and immutable source/model pins. Compare with the last reconciled identity. On a genuine changed default, enumerate unique public catalog and scheduled daily songs, and use the existing pipeline.submit/dedup mechanism to enqueue only missing packages for THAT deployed identity at priority0/purposebackfill. Also resume unfinished batches on later ticks. Do not delete old packages or mutate playlists. Respect tombstones, unavailable/private songs, queue leases and existing generation admission.
3. **Tomorrow readiness every night.** Before the agreed overnight deadline, resolve tomorrow's daily IDs and GET both metadata and actual packages from the public API. Missing rows/blobs, wrong identity, failed jobs and unavailable workers produce a concise readiness alert; “queued” is not “ready”. Prioritize tomorrow's missing songs ahead of general catalog backfill, while remaining below active athlete requests. Record the deployed identity and each concrete failure so a schedule can never be mistaken for a successful run.

Use one existing owning operations process/job, existing queue/catalog and existing notification route. Do not introduce another queue, worker pool, dashboard or separate generator. The current AWS nightly dispatcher can call this small reconciliation only after Derrick approves the required permissions, timing and cost; do not infer existing nightly naming already does it. Scheduler failure must be visible independently of worker heartbeat.

## Identity and rollout rules

The API and workers must use the same immutable recipe/converter/model identity. Do not compute it from whichever checkout happens to be present. Intentional new default recipes require an explicit approved fixture/pin change and compatible worker rollout; the predeploy guard7t3df must reject accidental default drift. Once an intentional change is approved, the reconciler fills its new keys without discarding the old working cache. A mismatch between deployed identity and available worker identity alerts and pauses new bulk enqueue rather than producing unreachable packages.

A fingerprint change does not by itself authorize unlimited spend. Bound each run's enqueue count, concurrent worker count, GPU memory, job timeout/retries and daily compute/cost budget. Use the Coordinator/Spark Center's current allocation; no claim takeover or broad midnight GPU reservation. Preserve global-one and any explicit analysis-only budget until superseded by an approved production-generation budget. Source retrieval remains provider audio streaming; do not revive server audio dedup/storage work.

## Cost and availability options

- **Existing EC2 on demand (recommended initially):** pay for generation runtime plus startup and up to10 idle minutes after the last job. Approximate cost per active period is instance hourly price ×(startup+generation+idle minutes)/60. No guaranteed zero-startup latency; use existing measured launch/job logs before estimating monthly cost.
- **Spark-aware on demand:** prefer an available, correctly pinned and claimed Spark worker; retain EC2 overflow. Lower EC2 spend only when Spark capacity is actually free. Costs include local power and the opportunity cost of delaying Ghosts/other GPU work, plus health/routing implementation. Avoid duplicate EC2 launches by checking a real compatible worker lease rather than generic process presence.
- **Always-on Spark option:** no EC2 hourly charge for jobs it serves, but occupies reserved CPU/GPU memory continuously and needs power, restart and health ownership. It may reduce cold latency but competes with art work. It is not automatically cheaper than occasional EC2 use. Requires a new explicit approval; cancelled immff is not that approval.

No dollar total is asserted without current instance price, job arrival rate, generation duration and Spark utilization. Compare one representative measured day, reporting compute minutes, EC2 idle minutes, Spark occupancy and completion latency. Keep existing production launcher while collecting those measurements; do not disable overflow based on an unproven replacement.

## What Derrick needs to approve

- Reconciliation frequency and nightly readiness deadline (recommend15-minute identity checks and a nightly tomorrow check early enough to remediate before midnight).
- Per-run batch and daily compute/cost budget, plus how backfill shares the selected on-demand worker with athlete requests.
- Approved alert recipient/escalation delay, and owner of an intentional default identity/fixture change.

Tradeoff: a single scheduled reconciler and existing worker are simpler than a deployment-event bus. Detection is bounded by the interval rather than immediate. The predeploy compatibility guard catches accidental drift earlier; the scheduler handles approved identity changes and future readiness. Do not weaken either check to make a known bad deployment look ready.

## Proposed acceptance before enabling

With synthetic controlled fixtures first, show: unchanged fingerprint enqueues nothing; changed approved fingerprint queues each missing song once; repeat tick joins existing jobs; tomorrow miss alerts with exact map/package error; healthy worker completes a real authorized queued job; stale heartbeat/stopped worker alerts; old cache and playlist data remain untouched. Then perform one bounded approved live catalog batch and tomorrow readiness readback, with actual identity/job/package evidence. This is future implementation scope, not execution permission now.
