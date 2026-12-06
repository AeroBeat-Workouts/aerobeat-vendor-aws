# Production recording cloud runtime

Status: IN PROGRESS. C4 assigned this lane20:44 under Derrick's18:30 approval. Owner6364; parent plan `2026-12-04-recordings-production.md`, parent Bead zsccl. Cloud lane0okon; runtime codert4gxg; operations source coder2qo29. Branch review/recordings-production. Backend2 owns API composition/deployment and child0192 owns lambda.js/API tests. The historical A QA is source evidence. The current continuation is CFN-only as specified below; API source/env writes remain Backend2-owned and held for the new account-data merge.

## Current authorized continuation — December5,20:57ET

Derrick personally applied IAMv10 at20:16ET. Actual defaultv10 was read at20:52. The actual document is structurally identical to frozen reviewed9cd8b68 and its JSON.parse→JSON.stringify/no-newline SHA256 is exactly `ccc1a594cacb44d4760c2d2f3c90e82c6e5d1b6d197a8cc9d78be8f9c089789e`. The initial raw-file hash mismatch was only the trailing newline: raw6030-byte file hashesc3b5242e, while the packet explicitly defines the6029-byte minified document hash. No permission difference or policy mutation occurred during verification.

C4 explicitly RELEASED only the fresh exact three-add CloudFormation UPDATE after that match. Next: read the actual current rolled-back template/outputs, render the existing minimal delta, create a NEW UPDATE change set, and return its actual changes for parent review BEFORE execution. Only additions allowed: RecordingApiRuntimePolicy, RecordingBatchTerminalRule, RecordingBatchTerminalPermission. All existing15 resources/template fields must stay exact; no reused consumed change set, new resource framework, paid/model job or idle compute.

**HOLD API ZIP AND ENV.** Backend2 must first merge recording code onto its NEW0.1.4 account-data API tuple, service25edec3 / AWSf890967. The older recording ZIP below predates those APIs and MUST NOT be deployed over them. Backend2 alone owns the merged ZIP and API configuration/code writes;6364 never writes API env or code. A merged ZIP receipt and the applicable C4 release are required before that separate stage. Do not rebuild or use the old ZIP as a shortcut.

Derrick appliedv11 and C4 released two exact CSP policy updates at20:59. Actualdefaultv11 was read at21:00; it supersedesv10. Parent6364 owns this separate slice: after the URGENT Quest-check index entry is LIVE, re-read both exact policy ETags and require their CSP to match the packet's Before strings. Then add only the private recordings bucket origin to connect-src and media-src; preserve all other configuration and verify both policies plus served main/review headers. Stop on any new denial; no workaround. The CFN operations child must NOT touch CSP. No clone, retag or principal switch is authorized. Old goal717's human hold remains intact. Original billing/global-one/$10-analysis-only/no-idle rules and benchmark evidence are preserved; no benchmark repeat or uncertain Submit retry.

## Historical source and rollback record — December4,22:02ET

The production profile is FIXED at4GiB aggregate,8MiB chunks,8192chunks/view and3600000ms. This supersedes the older queued suggestion to preserve smaller settings. Do not change that contract or its tests again. Keep the original settings methods and expose the same fixed flat values through factory.settings; no new settings endpoint.

Source/build is COMPLETE: runtime9dac242 plus APIb87e29fd633b0b5b7d0ce6faa84a6f98bfd4a039 are pushed. Parent independently passed164/164checks, including18runtime and7actual-composition cases; actual frozen Node22 build/import/OPTIONS204 passed. The985823-byte ZIP is dist/recordings-production-20261204.zip, AWS CodeSha mtu2W5RkD0ixwklZR0mtIL+gv1nuNqWc2GLHfGRWjWE=. No further build or source rerun is needed unless code changes. The fixed profile, abandoned expiry, provider resource billing and shared settings are all implemented. Worker541 is parked; do not resume stale queued capacity instructions.

Operations0c84f60 passed9live-template source checks. The reviewed change set added only the API inline policy, terminal EventBridge rule and Lambda permission; all15existing resources were unchanged. C4 explicitly authorized execution21:49. AWS denied events:PutRule on arn:aws:events:us-east-1:843645575621:rule/aerobeat-recording-analysis-terminal; the stack automatically rolled back. Readback21:56 confirms UPDATE_ROLLBACK_COMPLETE, exact original15-resource template/outputs restored and all three additions absent. API remains healthy m3yN/revision69a2b61b-4536-4854-9cf9-5708f58287d9, no RECORDINGS_*env and no submitted model. The consumed change set must NOT be executed again.

CSP UpdateResponseHeadersPolicy was also explicitly denied. No retry, cloned-policy workaround, retagging around the deny, principal switch or agent-boundary modification is allowed. C4 requested ONE human IAMv10 proposal and whole-change-set policy precheck; ops worker4c6 prepares it read/simulation-only. Keep the IAM candidate EVENTS-ONLY for the owned recording-rule prefix; CSP stays a separate manual human apply as C4 directed. Drafta94c3f5 is superseded. Final events-only9cd8b68 is parent-reviewed:6029/6144characters,43/43native policy cases and a parent structural check proving every non-event permission atom unchanged. It preserves ALL CloudFront and AssumeRole guards; no agent CSP rights. Candidate SHA256ccc1a594cacb44d4760c2d2f3c90e82c6e5d1b6d197a8cc9d78be8f9c089789e. IAM-APPLY-2026-12-04.md and exact v9/v10 JSON were sent to C4 for ONE human request, including separate manual CSP commands. This is a proposal, not an applied grant. The existing CSP human packet is ops/recording-worker/CSP-APPLY-2026-12-04.md plus two exact JSON inputs. No agent applies/grants that policy. Once Derrick applies the reviewed narrow change and C4 releases continuation, verify the actual policy, create a fresh three-add UPDATE from the current rolled-back stack, and coordinate env merge before Backend2's sole API code deployment. CSP is separate and does not hold API-level deployment; it holds Form's browser playback rows. No paid benchmark is repeated.

Reuse frozen09a8/7c85/image4a, existing S3 conditional state/admission and Batch/Scheduler. All source fixes/checks are done. Next: await Derrick's real narrow IAM apply (read-only22:39 check still shows v9), then review a FRESH three-add update from the rolled-back stack and prove the approved owned production flow. Backend2 alone merges API env and deploys code after the actual cloud-ready receipt. Do not rebuild, repeat the paid benchmark or add another ledger/poller.

The old completed native goal has a human hold; do not override it. C4 directed this new approved lane to continue through Beads, this plan and taskwatch schedule20.

## Stable API contract

Async `createRecordingCloudRuntime({settings, env=process.env, clients?, now?})` from src/recording-cloud-runtime.js returns `{recordings, handleEvent, settings}`. The settings wrapper preserves original methods and advertises the fixed profile through the existing admin settings route; it adds no HTTP endpoint. API calls only when RECORDINGS_BUCKET is set. The returned controller is the existing service controller with private store/media, enqueueFinalization and previewAnalysis wired. The same instance handles trusted AWS Batch terminal events before HTTP routing. No public billing callback or client price/time fields.

Trusted env: RECORDINGS_BUCKET (never the existing chart BUCKET), RECORDINGS_ANALYZE_QUEUE_ARN, RECORDINGS_ANALYZE_JOB_DEFINITION_ARN, RECORDINGS_FINALIZE_QUEUE_ARN, RECORDINGS_FINALIZE_JOB_DEFINITION_ARN, RECORDINGS_SCHEDULE_GROUP, RECORDINGS_DEADLINE_ROLE_ARN, RECORDINGS_CLEANUP_ROLE_ARN. RECORDINGS_STATE_PREFIX defaults workout-recording-state/. If an ECS cluster setting is required by the actual SDK, coordinate it before integration. Production capacity is the chosen maximum4GiB aggregate/8MiB chunk/8192chunks per view/3600000ms logical duration through flat settings, not a minimum allowing arbitrary increases. Fixed model settings stay trusted.

## Work and ownership

1. Runtime coder t4gxg (54166bb2-7abf-445d-bf7f-ca0afcbc5b39, launch verified running): src/recording-cloud-runtime.js, test/recording-cloud-runtime.test.js and required Batch/ECS/Scheduler SDK dependencies/lock only. Reuse existing service factories and S3 media/store. Preserve split finalize/analyze, global-one, unknown-submit retention, provider billing, deletion and late-PUT cleanup. Use actual provider job metadata for context where practical rather than a new receipt layer. All provider mutations use one submission attempt; duplicate events/HTTP must not duplicate models or charges.
2. Operations coder2qo29 (4c6a6a27-1a8d-4a85-bfb3-26ffef983f93, launch verified running): new ops/recording-worker production runtime helper/docs/tests only. Reuse actual417-corrected stack and image. Prepare narrow API-role policy, Batch terminal event invocation and necessary existing CSP delta. Existing bucket CORS already supports www/apex and GET/PUT; do not change it without an observed missing requirement. Source/render only; parent retains actual AWS writes and rollback review.
3. Parent: review the two diffs and existing checks once; coordinate exact env/factory with Backend2. Deploy narrow role/event/config/CSP changes with previous values retained. Backend2 is the SOLE API-function writer: after runtime readiness it merges the nine recording env keys into current env with a fresh revision, then deploys the frozen combined ZIP.6364 changes neither API env nor code concurrently. No broad deploy.sh, agent-boundary/principal change or competing Lambda update.
4. Genuine production check: one approved owned private finalize/analysis/cleanup/trusted-billing flow, with model denial preserving save/replace/play/delete and charged history. No repeat60minute benchmark. Form owner handles its two installed UI rows. Close lane only when its required source and production boundary results pass, then document and hand off.

Acceptance is the native matrix owned by e5a42381, row production-recordings-runtime (plus that owner's API/Form rows); no duplicate live matrix here. Cloud rows are nonvisual, screenshot N/A. Source/mock SDK checks are source/local-built, not installed cloud acceptance. Preserve historical scope and its completed evidence.

## Existing cloud contract

Live read20:42: stack aerobeat-recording-analysis UPDATE_COMPLETE, bucket aerobeat-recordings-843645575621, both queue/definition names aerobeat-recording-analysis and aerobeat-recording-finalize, definition revisions1, same immutable image4a69974f…. Schedule group is aerobeat-recording-analysis; existing deadline/cleanup roles remain bounded. The working morning cleanup tagged-submit fix must survive.

Analysis2CPU/4GiB, Batch running3900s/analyzer3600000ms/one attempt; cheap finalize/cleanup1CPU/2GiB/600s, priority100/outside analysis budget. Shared compute max3vCPU/no idle. Existing global S3 ledger identity __private_recording_analysis_compute__ retains historical charges; never reset it. Reserve7200billed seconds at28microUSD, limit10000000microUSD/month. Arm5400s durable end-to-end termination after accepted Submit. Trusted actual ECS pullStartedAt→stoppedAt gives rounded/min60 billed seconds. Missing timing or unknown Submit retains admission; never synthesize settlement or resubmit uncertainty.

Worker stdin is strict identifiers only. Positive nextCleanupAtMs must result in durable kind=cleanup at/after the hint, including late PUT expiry and delete/forget. Terminal consumers must preserve private deletion and not recreate an erased athlete. Budget refusal must never block video finalization/playback/replacement/delete. Batch events and billing facts must be validated against actual own provider resources; no client-supplied duration.

## Source and deployment hygiene

The shared node_modules is a symlink to foreign working dependencies. Never install through it. Prepare owned isolated dependencies, coordinate any worktree-link/build switch with Backend2, and do not touch the old target. Stage only assigned files; API child is working concurrently. Checkpoint this plan before code. Workers commit/push coherent source checkpoints; report actual tests and remaining gaps.

Reference the existing root vendor ops/run-recording-cloud-benchmark.mjs and RECORDING-ANALYSIS-RUNBOOK.md as contracts, not production pollers or permission to run another benchmark. The actual bucket CORS is already adequate. Served CSP currently lacks the private recording regional origin in connect-src and media-src; add only that origin while preserving every existing directive. The bucket remains private.

Independent website delivery is now live: sealed integration37 proof cf03be0 and scored-knee wrapper8dcb proof1640779. C19 independently passed all46served files and root17/new-button/protected-route checks. Publication Beads6begy/nc07l await their scoped receipt bookkeeping; no owner47 or original knee-driver/human acceptance is claimed.

## Debugging record — stale capacity messages,21:28ET

**Observed failure.** The worker reported “Applying your authoritative MAX clarification now” after the fixed profile had already been agreed. It changed the factory back to smaller-value behavior. The normal suite then reported160pass/1fail; a foreign composition test also requested GET /v1/settings and received400, “no route for GET /v1/settings”.

**Expected behavior.** Use the fixed production profile above and the existing /v1/admin/settings route. The domain's generic settings remain separate. Complete the three identified integration requirements without adding an endpoint.

**Execution path.** Parent sent a smaller-value suggestion while the worker was busy. Parent later froze the fixed profile, and the API test owner aligned its test. Ordinary child messages are queued as later turns, not live steering. The old suggestion was delivered later and caused a reverse patch while the API test was already fixed.

**Root cause.** Stale queued instructions, not another runtime capacity defect, caused the oscillation. The incorrect test route is a second concrete test error. The worker's own timestamped reports and the changed source/test expectations show both causes.

**Alternatives.** Missing SDK dependencies were resolved by the owned island and actual build. Wrong service selection is contradicted by the reviewed47service inputs and OPTIONS204. Neither explains a nonexistent HTTP route or the worker explicitly reapplying an older instruction.

**Previous attempts.** Repeated messages changed the interpretation faster than the queued worker could consume them. Matching whichever test was last visible treated the symptom rather than freezing the source contract.

**Unknowns.** The interrupted turn may have committed the obsolete change; inspect current owned diff/history rather than resetting shared work. The three integration fixes still need their post-change checks.

**Minimal reproduction.** Queue a smaller-setting instruction, then a fixed-setting instruction while a child is busy; let the older instruction execute after the foreign test owner has already aligned to the final contract.

**Verification.** Read this current decision first. Verify the real factory always advertises/freezes the selected four values, the actual admin settings route agrees, abandoned uploads schedule expiry, and provider resources match before billing. Run the affected tests and actual combined build after the coherent patch.

**Corrective action.** Stop the obsolete current turn, continue with the SAME worker and this checkpoint as the authority, and ignore older queued capacity suggestions. Preserve all foreign API edits. No new research, auditor or framework is needed.

Problem: conflicting queued instructions and wrong test route. Root cause: asynchronous instruction staleness. Evidence: worker reports, source reversal and400route error. Failed approach: changing the contract per test failure. Fix: one pinned current decision plus the same bounded integration patch. Remaining uncertainty: post-fix source/build and genuine production acceptance.
