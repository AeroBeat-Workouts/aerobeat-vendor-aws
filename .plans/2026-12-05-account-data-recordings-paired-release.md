# Paired account-data and recording API release

## Decision and next check
C4 gave Backend2 production GO at20:53 ET on December5: combine the frozen
account-data API and recording API, run both source suites, build one ZIP, back
up the current Lambda, deploy the pair, then run the existing installed smoke.
Next check: finish the existing real installed recording smoke after correcting
its client-list selection. The paired API is installed and the separate under13
regression passed16/16 on this exact build; recording/model acceptance is pending.

At21:37 the one paired code update completed Active/Successful, exact SHA1wSV,
revision30840e79-9fb4-4b2c-a645-7c6989f7745f. A fresh21:53 configuration comparison
verified every old variable and the exact nine reviewed additions were retained.
ce35's unchanged three-actor retention runner passed at21:45, including both
original-JWT401s and no recreated rows; cleanup3identities/22keys, flagsOFF.
First recording smoke stopped before obtaining an athlete: its runner passed the
semicolon-separated audience list as one Cognito client. Read-only diagnosis
confirmed existing client1 supports password auth while client0 does not. One
created identity was removed; zero uploads/jobs/reservations/charges. The same
runner is now selecting the existing supported public client, without changing
auth or API configuration, before one authorized resumed attempt. Diagnostic
record is private `.tmp/paired-014-recordings-release/debug-owned-actor-auth.md`.
No installed recording/API/runtime/Form pass is claimed before that real run.
Native acceptance owner is this session; current-build6/14 verified, including
A16 and the five source/local014 rows. Historical ever-proven10/14 is separate.

At21:34 the observed recording-export gap is FIXED. Final serviceef771449 and
AWS48afbc2c are pushed; service474/474, AWS182/182, actual populated A/B Lambda
fixture10/10, admission11/11 and renderer9/9 passed. Actual Node22 bundle/import
passed. Deploy ONLY the final canonical993954-byte `dist/paired-014-recordings.zip`,
SHA256base64 `1wSV+I93nXOQa+LTsABuei9mYlo+GSRDAC1/buu4ECg=`. All earlier e5QW/Xtx
candidates are superseded. Source DTO now adds recordings.sessions and existing
files entries for actual owned clip/chunk300s downloads; analysis and byte cleanup,
other-account preservation and exact cost ledger were exercised locally.
Existing installed runner source prep isf236bfb, with actual DELETE/v1/me plus
original-token replay, awaiting final pin/DTO alignment and Parent installed GO.
Production nine-key environment update is Active/Successful, preserving old code
m3yN and all old variables, revision15fc1423-94b6-4430-9a99-04483a47831d. Next is
the one paired code update; no live recording analysis/actor has run yet.
Rollback code881830 bytes hashes exactly to the oldm3yN; full old configuration
and environment are private0600 files under `.tmp/paired-014-recordings-release`.
The nine-variable additive request is prepared and preserves all existing values.
Own stack read confirms UPDATE_COMPLETE;6364 reports all18resources and both
served CSPs ready. Await the corrected final ZIP and export response contract.

Owner: Backend2 session-e5a42381-4b4d-4ec5-acb8-1ba73ec55cdb.
Coordinator: session-43415b9f-d800-4133-977e-393b093a76a8.
Bead: aerobeat-web-assembly-lvzgo. Build worker:5ec70da8.
Installed QA worker:7aba4c03, reusing prepared runner9cbe230.

## Exact scope
- Service: frozen01425edec39c5bf3a2a3506caf90504d713ffbdf2c2 plus recording
  a7a3418974f0340c1847b4c0e005fd80b4475650.
- AWS: frozen014f890967446a1f4e41f8ee7e2bd98d66b15834bce plus recording
  9dac24279ef299d10f0ddfcc915474197edebae7 and
  b87e29fd633b0b5b7d0ce6faa84a6f98bfd4a039. Both recording refs are AWS refs;
  C4 corrected the earlier mistaken attribution of b87 to the service.
- Stripe64852a91823abf8bab8cea220f6001a80730008d;
  Cognitoaa5f21c190624b4ea1712026a459337d45a6557b.
- Use isolated detached worktrees `.paired-014-recordings-service` and
  `.paired-014-recordings-aws`. Do not include newer Kai/parent-rights source.
- Export and delete actual owned clips/chunks and derived personal analysis;
  preserve other users and the financial/analysis-cost ledger. Preserve current
  live-user JWT checks, deleted-token denial and deletion202/nightly retry.
- Retain global-one execution, $10 analysis-only cap, trusted timing, held
  reserves and flat4GiB worker. No benchmarking or alternate runtime.
- Production target: us-east-1 `aerobeat-api`, account843645575621. Read at21:04:
  Active/Successful, Node22arm64, CodeSHA m3yN0pmjaqRMdFi7oSeDIykk8KjwqEiQSY+1MO+0e2o=,
  revision69a2b61b-4536-4854-9cf9-5708f58287d9.

## Execution
1. Merge exact sources, resolve only bounded API/composition conflicts, extend
   existing populated A/B account-data fixture, run complete service/AWS suites.
2. Build one actual Node22 ZIP and import-smoke it; record source pins/size/SHA.
3. Back up current code and configuration privately, verify backup code SHA,
   retain a ready rollback. Do not print or commit environment values or URLs.
4. Check bsgen's actual three-add infrastructure readiness. Parent alone deploys
   the single ZIP and only required reviewed recording configuration changes.
   Use current revision IDs and wait for Active/Successful; verify installed SHA.
5. Run existing installed recording runner against owned synthetic identities;
   check account-data routes/ownership, byte cleanup and deleted-token denial.
   No new signup/provider/benchmark flow. Observe actual execution cost/runtime.
6. Update native acceptance, docs, Bead and exact handoff; commit/push durable
   source and verify upstream. Keep old rollback bytes until acceptance.

## Other owners and deferred work
Derrick applied IAMv11; bsgen6364 owns the two CSP edits and three-add CFN.
Backend2 performs neither. New Kai TEST manager/claim-flow and unfinished4r10b
source are deferred until this release. The original working trees stay intact.
No static game release, main switch or existing published release overwrite is
included. Backend functional checks have no screenshot golden requirement;
actual browser behavior remains distinct from API-only installed proof.
