# Proposal: keep generation online and tomorrow's playlists ready

Status: PROPOSAL ONLY for C4 to take to Derrick. Beadwz2wt, owner6364. No scheduler, backfill, alert service, queue scan or cloud change is implemented by this document. The separately approved always-on Spark-B worker (immff) is active implementation, not approval for automatic bulk generation.

## Why

The existing Spark script is a manual launcher, not a scheduled backfill service. Retained logs last show Dec2; no running generation workers were found on four Sparks. The enabled AWS nightly rule handles referrals/DMCA/notifications, not charts. It cannot repair a recipe-key change. Today's incident also showed a paired deployed default differing from canonical source: blindly syncing canonical worker code would generate the wrong identity even if it ran overnight.

## Recommended small design

1. **Keep the production worker always on.** Retain the approved single systemd user worker on Spark-B, Restart=on-failure, CPUs8–15 and an enforced GPU-memory bound under the Coordinator's claim. Keep athlete work above priority-zero backfill. A worker being enabled is not readiness: check recent heartbeat, queue pickup and successful package output. Alert C4 if the service is inactive, heartbeat stops, or queued work ages without progress. Do not automatically kill/restart foreign GPU work or release claims.
2. **One scheduled reconciliation job.** At a fixed interval, read the actual deployed default recipe identity: generator fingerprint, converter identity and immutable source/model pins. Compare with the last reconciled identity. On a genuine changed default, enumerate unique public catalog and scheduled daily songs, and use the existing pipeline.submit/dedup mechanism to enqueue only missing packages for THAT deployed identity at priority0/purposebackfill. Also resume unfinished batches on later ticks. Do not delete old packages or mutate playlists. Respect tombstones, unavailable/private songs, queue leases and existing generation admission.
3. **Tomorrow readiness every night.** Before the agreed overnight deadline, resolve tomorrow's daily IDs and GET both metadata and actual packages from the public API. Missing rows/blobs, wrong identity, failed jobs and unavailable workers produce a concise readiness alert; “queued” is not “ready”. Prioritize tomorrow's missing songs ahead of general catalog backfill, while remaining below active athlete requests. Record the deployed identity and each concrete failure so a schedule can never be mistaken for a successful run.

Use one existing owning operations process/job, existing queue/catalog and existing notification route. Do not introduce another queue, worker pool, dashboard or separate generator. The current AWS nightly dispatcher can call this small reconciliation only after Derrick approves the required permissions, timing and cost; do not infer existing nightly naming already does it. Scheduler failure must be visible independently of worker heartbeat.

## Identity and rollout rules

The API and workers must use the same immutable recipe/converter/model identity. Do not compute it from whichever checkout happens to be present. Intentional new default recipes require an explicit approved fixture/pin change and compatible worker rollout; the predeploy guard7t3df must reject accidental default drift. Once an intentional change is approved, the reconciler fills its new keys without discarding the old working cache. A mismatch between deployed identity and available worker identity alerts and pauses new bulk enqueue rather than producing unreachable packages.

A fingerprint change does not by itself authorize unlimited spend. Bound each run's enqueue count, concurrent worker count, GPU memory, job timeout/retries and daily compute/cost budget. Use the Coordinator/Spark Center's current allocation; no claim takeover or broad midnight GPU reservation. Preserve global-one and any explicit analysis-only budget until superseded by an approved production-generation budget. Source retrieval remains provider audio streaming; do not revive server audio dedup/storage work.

## What Derrick needs to approve

- Reconciliation frequency and nightly readiness deadline (recommend15-minute identity checks and a nightly tomorrow check early enough to remediate before midnight).
- Per-run batch and daily compute/cost budget, plus how backfill shares the existing always-on worker with athlete requests.
- Approved alert recipient/escalation delay, and owner of an intentional default identity/fixture change.

Tradeoff: a single scheduled reconciler and existing worker are simpler than a deployment-event bus. Detection is bounded by the interval rather than immediate. The predeploy compatibility guard catches accidental drift earlier; the scheduler handles approved identity changes and future readiness. Do not weaken either check to make a known bad deployment look ready.

## Proposed acceptance before enabling

With synthetic controlled fixtures first, show: unchanged fingerprint enqueues nothing; changed approved fingerprint queues each missing song once; repeat tick joins existing jobs; tomorrow miss alerts with exact map/package error; healthy worker completes a real authorized queued job; stale heartbeat/stopped worker alerts; old cache and playlist data remain untouched. Then perform one bounded approved live catalog batch and tomorrow readiness readback, with actual identity/job/package evidence. This is future implementation scope, not execution permission now.
