# Spark-first public conversion overflow

Backend2 • December 13 • public activation approved at 2:48 PM ET; not live. At 6:00 PM ET the connection was working again and bb753827 confirmed the R4 hold lifted. The local ZIP still matches c13181a1. Await 7941’s release verdict on 666c9df + 89fa7ef before live changes. Check the installed worker bundle against the candidate now. Report activation milestones to bb753827.

1–4 Complete: w4hsi handoff, azxvz diagnostics for natural restart, 64mqi offline source 869b609..9fbc28e and checklist 5cfbda4. Preserve six holds and existing cache keys. No cold generation or bsgen rerun.

5. In progress (xuupc). Coordinator assigned one public-only slot on Spark A. No B/C changes. The dedicated spark-public pool passed 14/14 offline worker tests, including foreground BeatSaver selection, expired leases and idle without backfill at zero and 30 seconds. Installed proof remains pending. Generic Spark mode falls back to backfill and must not run on A. Live API revision 4dd64f7b-1579-4c4d-a1c4-4607d8032e85 has threshold one and no wait. Converter, weights and bsgen match 4a82. EC2 template v64 matches those pins but sets MIN_PRIORITY=0. Set it explicitly to one for rollout. No AeroBeat minute rule, schedule or matching Lambda permission found. Verify narrow build against installed ZIP, then private delivery and a natural lone-job wake before any delay. Leave 1hdax open.

6. In progress (w2mbw). Create architecture only. Match Queued, Converting, Ready and Failed; notify in-app on Ready/Failed and email on Ready or exhausted retries. Design worker storage, deletion, playlist access and takedown. Writer d813a7c4-ad6c-4728-8d2f-725b3bc6e8b9 registered ready but failed without edits. Backend2 owns draft and review handoff.

7. Pending: dkhh6 waits for original 32b4b metadata, compare dc0ef66 and test before 360 rollout with 467, check teii8 and b7aa packageSha256. Acoustic matching is deferred in the service plan; exact-file reuse stays unchanged. Update docs, verify, close finished Beads and push.

Independent reviewer 7941 reran all five suites against paired service 5740c78: 79/79, GO for offline source, no changes requested. Review confirmed both Spark claims restrict providers, private jobs stay on AWS, conditional claims repeat scan filters and stale leases remain fenced. Expired foreground leases count for launch even with the delay off. Tests call the launcher directly; they do not prove a scheduled Lambda invocation.

## Review checkpoint — no live changes

At 5:30 PM ET, Coordinator requested a hold through Pico R4 restart. No deployment in flight. After restart, obtain the independent release review before any live action.

xuupc: 14/14 worker tests and shell syntax passed. CloudFormation accepted `ops/queue-recheck.json` for validation only. Template source sets EC2 priority one and defaults to zero wait. Local build `/tmp/xuupc-build-XlrFQK` pins 666c9df, dc0ef66 and frozen authoring 91bedbc (not the shared 8adffd3). Seven bundled smoke checks passed. ZIP c13181a10966ee098900afb5ea43d104230826a21a7b7d3bc37aaed2dd212e07 has 707 inputs; compared with the matching installed d8cca8a4 ZIP manifest, only index, lambda, launcher and worker-options changed. Review before deployment. Keep the old ZIP and v64 available. Do not run the broad deploy script.

w2mbw proposal 6d51b6f sent to Coordinator. Fresh QA a46385cf-e7e6-4246-b03d-c682fed3068d registered ready, failed without report. Coordinator assigned 06f3 and 3dcb for independent review.

## Activation checklist (approved; live checks pending)

1. Confirm cost and placement approval, including recurring Lambda, table scans and EC2 fallback. Confirm Spark availability with 4a82 and do not interrupt the existing variant drain. Pin compatible converter, analysis, weights and service versions. Retain the prior worker, Lambda and configuration for rollback.
2. Prepare a separate rollout change. The current deploy script, worker template and Spark wrapper do not propagate `SPARK_FIRST_WAIT_MS`. Verify actual worker startup environments, not just shell settings. Keep the launcher threshold and EC2 minimum at one (the template’s legacy zero is floored to one). Keep the one-worker ceiling and shared launch lease.
3. With zero wait, verify private scheduler invocation permission and delivery of `{"job":"queue-recheck"}` every minute to the intended Lambda. Check a lone job wakes without another POST. Confirm the zero-priority backlog cannot launch EC2. Do not enable a wait without a working trigger.
4. Apply the same approved wait (proposed 30000 ms) to Spark, EC2 and finally Lambda. Check free Spark wins a public job; busy/offline Spark permits EC2 after grace; private upload/relay bypass grace; expired leases recover and stale completions fail. A recheck may lag by a minute plus launch lease, capacity and startup time.
5. For rollback remove the wait from Lambda first and both worker pools, let leases drain, verify queued work can wake EC2, then disable the added trigger if reverting to the previous policy. Restore prior pins as needed. Do not rewrite queue items, base packages or cache keys.

## Evidence

Offline Node 22 with paired service 5740c78: `node --loader /tmp/64mqi-paired-loader.mjs scripts/run-tests.js all <name>.test.js` passed worker-pool 12, catalog-queue-phase2a 18, launcher-concurrency 7, launch-lease 7 and nightly-backfill 35 (79 total). Real adapter and launcher with offline SDK transports, including 29999/30000 ms, lease expiry, private jobs, backfill, launch races. Lambda and worker wiring checked by syntax and source, not installed. No trigger created. Before activation verify actual schedule, permissions, worker pins, environment and a lone delayed job under Coordinator authority.

 Goal cap: Maximum safe integer. Backend2 session e5a42381-4b4d-4ec5-acb8-1ba73ec55cdb, functional row `spark-first-overflow` (nonvisual). Coder c117cabd-50be-40d7-90ca-54695c8106f5 registered ready, failed without a report or edits; Backend2 took back Lambda wiring. The earlier context-size failure cleared on resume. Diagnostics bfc71ca accepted for 4a82’s natural restart; six holds remain. Root467 confirmed four metadata hashes and partial local Flow90 playback through 36.693s of b7aa, not a full live playlist.

Test diagnosis: `node scripts/run-tests.js all worker-pool.test.js` failed before registration: `does not provide an export named 'canonicalMapId'`. The adapter import at src/index.js:16 resolved the ordinary service checkout instead of paired 5740c78. Direct Node imports returned undefined versus the required function respectively. This rules out a failed queue assertion; no prior workaround attempted. Use a resolution-only loader for the paired sibling and run the same suites. Actual cloud behavior remains outside scope.

Give a ready Spark the first chance at new interactive BeatSaver work. Reuse the same queued item and conditional claim. Do not send uploads, relay jobs or other providers to Spark. Do not put priority-zero work on EC2. Keep existing backfill-only Spark startup unchanged until explicitly enabled.

1. Opt in through a shared wait setting, off by default. An enabled Spark tries public foreground before its existing narrow backfill claim. An enabled EC2 worker skips fresh public jobs for the same bounded interval as its launcher. Private jobs remain immediately eligible on AWS. No new routing table or heartbeat service: a missed claim within the interval is the signal for busy or absent Sparks. This trades an immediate capacity estimate for a bounded wait. Propose 30 seconds, not a live setting.
2. Recover expired leases immediately. Reuse the existing launch lease and worker limit. Add a scheduled Lambda entry for rechecking eligible items without another request. Before enabling the delay, verify a recurring trigger (proposed once per minute), one-job threshold and matching configuration on all workers. Without a trigger a lone delayed job can stall. No schedule change in this patch.
3. Test free, busy and offline Sparks, private isolation, priority-zero exclusion, fresh and expired leases, launch races and atomic claim conditions with offline clients. Verify the actual worker and launcher use the same policy. Document settings and rollback. Report remaining installed checks separately.
