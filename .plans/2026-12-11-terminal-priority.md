# Keep restarted Spark work out of paid EC2

Status: approved by C4 December11 at09:22ET after the Daily availability check. Owner Backend2 session-e5a42381-4b4d-4ec5-acb8-1ba73ec55cdb; Coordinator pico/session-43415b9f-d800-4133-977e-393b093a76a8. Bead aerobeat-web-assembly-m1vj8, claimed Backend2. Goal cap: Maximum safe integer. Existing paired branch, no UI change/screenshots N/A.

Decision: a terminal job being restarted is new work at the requested priority. A background priority0 request must not inherit a finished athlete request's priority1. Live queued/leased joins keep their existing promotion and lease protections. Next check: existing actual AWS adapter SDK-command fixture, done/failed priority1 restarted as priority0 must issue priority0. No new model/EC2 job is needed to prove this defect.

Diagnosis: createDynamoQueueStore.enqueue first joins queued/leased rows, then conditionally restarts only done/failed. That restart currently writes Math.max(existing.priority,spec.priority). A failed athlete request at1 is therefore revived at1 even when a Spark watchdog explicitly requests0/backfill; Spark's maximum0 ignores it while the EC2 launcher's minimum1 includes it. This is directly observed in source; no unexpected paid GPU has been attributed to this scenario. Existing tests cover live promotion but not terminal demotion. No earlier fix was attempted. Smallest fix: use spec.priority in the terminal-only conditional update. Keep every existing conditional state/race/lease/payload behavior.

1. COMPLETE — actual adapter SDK-command regression before fix:16pass/2fail, done and failed both wrote1 instead of0. One-line source fix uses spec.priority only in terminal revival; live queued promotion/leased joins unchanged. Source tests are not a live GPU claim.
2. PENDING — focused/full affected tests and clean actual paired Node22 build, together with Daily readiness fix after its35/35 focused pass.
3. PENDING — actual current rollback, revision-guarded code-only deployment, verify configuration/worker/template unchanged. Ensure Spark producer actually consumes the fixed AWS adapter; its source bundle can be separate from Lambda.
4. PENDING — one fresh review of complete result, correct docs/Bead, commit/push exact current branch and handoff to C4/prebake owner. No new table/IAM/config, worker publication, paid job or broad deployment. Reuse the previous rollout helper rather than invent a new release tool.

Dependencies: Daily backend availability diagnosis is complete: all8 providers/archives currently public, natural readiness was starved by serial deployed reads.467 still owns the requested currentrc1 Daily playback/video. Prebake Lead4a820ce6 holds risky terminal priority1 rows meanwhile; its independent files stay untouched.
