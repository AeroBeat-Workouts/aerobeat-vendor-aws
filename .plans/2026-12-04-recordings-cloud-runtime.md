# Production recording cloud runtime

Status: IN PROGRESS. C4 assigned this lane20:44 under Derrick's18:30 approval. Owner6364; parent plan `2026-12-04-recordings-production.md`, parent Bead zsccl. Cloud lane0okon; runtime codert4gxg; operations source coder2qo29. Branch review/recordings-production. Backend2 owns API composition/deployment and child0192 owns lambda.js/API tests. Current API m3yN remains under A QA; this lane must not mutate that code or race its deployment.

## Current decision and next check — December4,21:28ET

The production profile is FIXED at4GiB aggregate,8MiB chunks,8192chunks/view and3600000ms. This supersedes the older queued suggestion to preserve smaller settings. Do not change that contract or its tests again. Keep the original settings methods and expose the same fixed flat values through factory.settings; no new settings endpoint.

Source1e2224a builds and passes160checks, but is NOT deployment-ready until three existing requirements are fixed: schedule abandoned uncommitted-session expiry even with an empty cleanup list; verify actual provider CPU/memory before fixed-rate billing; return the shared settings wrapper for API composition. The same runtime coder owns this small follow-up. Earlier queued capacity messages are obsolete. No new worker or review chain is needed.

Operations0c84f60 passed9checks against the captured live template and preserves all15existing resources with only three additions. No AWS configuration has changed. The first CSP write failed client-side validation because the service returned empty optional header blocks; no request was applied. Reconcile that round-trip shape and the actual document-policy attachments before retrying. Backend2 alone owns API code deployment; A QA has passed and API m3yN remains unchanged.

Reuse frozen09a8/7c85/image4a, existing S3 conditional state/admission and Batch/Scheduler. Next: finish those three code fixes, rerun affected source/build checks once, then review/apply the narrow existing-cloud update and run the approved owned production flow. Do not repeat the paid benchmark or add another ledger/poller.

The old completed native goal has a human hold; do not override it. C4 directed this new approved lane to continue through Beads, this plan and taskwatch schedule20.

## Stable API contract

Async `createRecordingCloudRuntime({settings, env=process.env, clients?, now?})` from src/recording-cloud-runtime.js returns `{recordings, handleEvent}`. API calls only when RECORDINGS_BUCKET is set. The returned controller is the existing service controller with private store/media, enqueueFinalization and previewAnalysis wired. The same instance handles trusted AWS Batch terminal events before HTTP routing. No public billing callback or client price/time fields.

Trusted env: RECORDINGS_BUCKET (never the existing chart BUCKET), RECORDINGS_ANALYZE_QUEUE_ARN, RECORDINGS_ANALYZE_JOB_DEFINITION_ARN, RECORDINGS_FINALIZE_QUEUE_ARN, RECORDINGS_FINALIZE_JOB_DEFINITION_ARN, RECORDINGS_SCHEDULE_GROUP, RECORDINGS_DEADLINE_ROLE_ARN, RECORDINGS_CLEANUP_ROLE_ARN. RECORDINGS_STATE_PREFIX defaults workout-recording-state/. If an ECS cluster setting is required by the actual SDK, coordinate it before integration. Production capacity is the chosen maximum4GiB aggregate/8MiB chunk/8192chunks per view/3600000ms logical duration through flat settings, not a minimum allowing arbitrary increases. Fixed model settings stay trusted.

## Work and ownership

1. Runtime coder t4gxg (54166bb2-7abf-445d-bf7f-ca0afcbc5b39, launch verified running): src/recording-cloud-runtime.js, test/recording-cloud-runtime.test.js and required Batch/ECS/Scheduler SDK dependencies/lock only. Reuse existing service factories and S3 media/store. Preserve split finalize/analyze, global-one, unknown-submit retention, provider billing, deletion and late-PUT cleanup. Use actual provider job metadata for context where practical rather than a new receipt layer. All provider mutations use one submission attempt; duplicate events/HTTP must not duplicate models or charges.
2. Operations coder2qo29 (4c6a6a27-1a8d-4a85-bfb3-26ffef983f93, launch verified running): new ops/recording-worker production runtime helper/docs/tests only. Reuse actual417-corrected stack and image. Prepare narrow API-role policy, Batch terminal event invocation and necessary existing CSP delta. Existing bucket CORS already supports www/apex and GET/PUT; do not change it without an observed missing requirement. Source/render only; parent retains actual AWS writes and rollback review.
3. Parent: review the two diffs and existing checks once; coordinate exact env/factory with Backend2. Deploy narrow role/event/config/CSP changes with previous values retained. Backend2 alone deploys combined API code after A QA and runtime readiness. No broad deploy.sh, agent-boundary/principal change or competing Lambda update.
4. Genuine production check: one approved owned private finalize/analysis/cleanup/trusted-billing flow, with model denial preserving save/replace/play/delete and charged history. No repeat60minute benchmark. Form owner handles its two installed UI rows. Close lane only when its required source and production boundary results pass, then document and hand off.

Acceptance is the native matrix owned by e5a42381, row production-recordings-runtime (plus that owner's API/Form rows); no duplicate live matrix here. Cloud rows are nonvisual, screenshot N/A. Source/mock SDK checks are source/local-built, not installed cloud acceptance. Preserve historical scope and its completed evidence.

## Existing cloud contract

Live read20:42: stack aerobeat-recording-analysis UPDATE_COMPLETE, bucket aerobeat-recordings-843645575621, both queue/definition names aerobeat-recording-analysis and aerobeat-recording-finalize, definition revisions1, same immutable image4a69974f…. Schedule group is aerobeat-recording-analysis; existing deadline/cleanup roles remain bounded. The working morning cleanup tagged-submit fix must survive.

Analysis2CPU/4GiB, Batch running3900s/analyzer3600000ms/one attempt; cheap finalize/cleanup1CPU/2GiB/600s, priority100/outside analysis budget. Shared compute max3vCPU/no idle. Existing global S3 ledger identity __private_recording_analysis_compute__ retains historical charges; never reset it. Reserve7200billed seconds at28microUSD, limit10000000microUSD/month. Arm5400s durable end-to-end termination after accepted Submit. Trusted actual ECS pullStartedAt→stoppedAt gives rounded/min60 billed seconds. Missing timing or unknown Submit retains admission; never synthesize settlement or resubmit uncertainty.

Worker stdin is strict identifiers only. Positive nextCleanupAtMs must result in durable kind=cleanup at/after the hint, including late PUT expiry and delete/forget. Terminal consumers must preserve private deletion and not recreate an erased athlete. Budget refusal must never block video finalization/playback/replacement/delete. Batch events and billing facts must be validated against actual own provider resources; no client-supplied duration.

## Source and deployment hygiene

The shared node_modules is a symlink to foreign working dependencies. Never install through it. Prepare owned isolated dependencies, coordinate any worktree-link/build switch with Backend2, and do not touch the old target. Stage only assigned files; API child is working concurrently. Checkpoint this plan before code. Workers commit/push coherent source checkpoints; report actual tests and remaining gaps.

Reference the existing root vendor ops/run-recording-cloud-benchmark.mjs and RECORDING-ANALYSIS-RUNBOOK.md as contracts, not production pollers or permission to run another benchmark. The actual bucket CORS is already adequate. Served CSP currently lacks the private recording regional origin in connect-src and media-src; add only that origin while preserving every existing directive. The bucket remains private.

Independent conditional assignment: C19 will hand a definitive normal-base scored-knee payload for review/knee-strike-play/ and one root button. Do not publish its older wrong-base artifact or host audio/charts. That website work is separate from the API/cloud lane.
