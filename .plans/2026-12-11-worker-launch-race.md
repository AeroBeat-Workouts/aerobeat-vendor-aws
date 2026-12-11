# Stop duplicate GPU launches

Status: approved by Derrick through C4 at08:09ET; in progress.
Owner: Backend2, session-e5a42381-4b4d-4ec5-acb8-1ba73ec55cdb. Coordinator: pico/session-43415b9f-d800-4133-977e-393b093a76a8.
Bead: aerobeat-web-assembly-1x5rp. Existing detached paired branch; preserve467's client lanes.
Goal cap: Maximum safe integer. No visual changes; screenshots N/A for this backend behavior.

## Current decision and next check
Use one conditional DynamoDB launch lease for the existing GPU pool, shared by public intake and nightly launchers. Recheck queue and live instances only after winning the lease. Use the existing meta table and existing role permissions; no new service, table, timer or IAM grant. Keep the five-minute lease after a launch attempt (installed Lambda timeout240seconds plus60seconds margin) so Lambda termination, an uncertain EC2 response and delayed EC2 visibility do not immediately admit another launcher. Release it when no launch is needed. Expiry permits recovery without operator intervention; do not depend on Dynamo TTL deletion. Existing instance-type/zone capacity fallback stays inside the one owner. Next check: concurrent independent launcher objects sharing one store must produce exactly one RunInstances call.

## Approved milestones
1. In progress: conditional lease adapter, launcher integration, common intake/nightly composition. Child coder e5fecbb0-0e05-4072-87c9-af5daf930808 owns only the new adapter and its tests; launch verified running via list_agents. Parent owns launcher/composition/concurrency tests and installed rollout. Native rows: launcher-claim-source, launcher-claim-built, launcher-claim-installed (historical rows preserved).
2. In progress: parent concurrency7/7 and worker-pool9/9 plus child conditional-adapter7/7 passed. Plain npm test failed before execution because canonical identity lacks canonicalMapId; canonical nightly33/34 likewise used the wrong older local queue store. Re-run with existing scripts/paired-014-loader.mjs to select the actual deployed paired service, not unrelated canonical siblings. This is a harness/root mismatch, not a reason to change those siblings. Actual paired Node22 build next. Controlled installed cohort chooses uncached map1 (not93,226E or2F3D7); read-only provider lookup confirms Published/Standard Hard; no submission yet.
3. Pending: save actual installed rollback, code-only revision-guarded Lambda deployment preserving environment/IAM/template/worker source; controlled duplicate POSTs for one different uncached ordinary map, never93. Confirm one DB job and one GPU. No other UI work. Terminate only test GPUs after their exact job completes (or cancel only our job if needed for approved cleanup).
4. Pending: update README/results, close Bead, push exact paired branch, memory and addressed C4 handoff. Native acceptance rows will distinguish source/build/installed results; historical rows stay intact.

## Diagnosis before code changes
### Exact observed failure
December11 cold93 created one queue record32bc5afb but five distinct Lambda invocations entered the launcher and two workers started despite maxWorkers1. CloudWatch has successful g6 and g5 launches at07:23:16/19ET.467 later reported six actual POST/v1/picks responses from its browser artifact, not an observer duplicate.
### Expected behavior
Overlapping API calls or API/nightly calls may join one queued job, but the shared GPU pool may not exceed maxWorkers1. Failed launches must leave work queued and allow later recovery.
### Execution path
POST intake -> pipeline.submit -> Dynamo queue live-key join -> handler onQueued even for a joined job -> createWorkerLauncher.ensureWorker -> concurrent countQueued/DescribeInstances -> each caller sees zero workers -> each independently tries RunInstances. Public and nightly launchers are separate objects in separate Lambda processes.
### Root cause
The count-running then launch operation is not atomic. An in-process promise alone cannot coordinate Lambda containers or nightly. Queue dedup protects jobs, not worker launches.
### Alternatives
Client duplicates are confirmed but not a substitute for backend capacity enforcement: separate legitimate callers can race too. SQS is not configured; nightly was not due in the incident; GET status and Batch events do not enter the launcher. EC2 visibility delay can worsen the race, so keep the lease after a launch attempt rather than immediately releasing it.
### Previous fixes
None attempted for this backend defect.467's client duplicate fix is a separate lane.
### Unknowns
Controlled live launch capacity and API behavior after deployment require installed verification. The shared lease uses AWS clock/EC2 visibility within a five-minute recovery window; a prolonged control-plane outage remains a provider failure, not permission to bypass the claim.
### Minimal reproduction and proposed verification
Hold DescribeInstances at zero while six independent launcher objects run concurrently. Old code launches six; conditional lease must admit one. Also test expiry recovery, conditional owner release, no-work/cap paths, shared nightly/public lease, and EC2 capacity fallback. Use the actual installed API for the final controlled duplicate cohort.
### Recommended fix
Conditional Put on one meta key with owner and expiresAt; conditional Delete by owner. Require a store in deployed launcher composition and fail closed if it fails. Keep current queue routing and all existing source-audio behavior.

Debugging record: Problem duplicate GPUs; symptom2workers/max1; root cause non-atomic launch; evidence actual93 logs and launcher.js; failed approaches none; correction shared conditional lease; verification independent concurrent callers then controlled installed POSTs; components launcher.js/new lease adapter/lambda composition; uncertainty installed provider capacity until live check.
