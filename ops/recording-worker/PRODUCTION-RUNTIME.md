# Production recording connection (source only)

This helper adds the existing recording worker to the existing API. It does not
provision a fresh runtime, deploy API code, submit a job, or contact AWS. Parent
6364 owns AWS/IAM/CSP changes; Backend2 alone owns the combined API code deployment.
Bead `aerobeat-web-assembly-2qo29` remains open for integration and installed checks.
Authority: `.plans/2026-12-04-recordings-cloud-runtime.md` and its production parent.

## Offline commands

Requires only existing Node, not dependencies or credentials. Do not install through
this worktree's foreign `node_modules` symlink. Default and `--help` only print help.
There is deliberately no apply mode.

```sh
node ops/recording-worker/production-runtime.mjs --help
node ops/recording-worker/production-runtime.mjs --render \
  --template /private/current-template.json --outputs /private/outputs.json \
  --ecs-cluster-arn ACTUAL_CURRENT_CLUSTER_ARN > /private/runtime-template.json
node ops/recording-worker/production-runtime.mjs --env \
  --outputs /private/outputs.json > /private/recording-env-delta.json
node ops/recording-worker/production-runtime.mjs --csp \
  /private/current-csp.txt > /private/recording-csp.txt
node --test ops/recording-worker/production-runtime.test.mjs
node --check ops/recording-worker/production-runtime.mjs
```

`--template` is the JSON **current live stack template**, not a re-render of the
moving root provisioning helper. `--outputs` accepts the current describe-stacks
JSON, its Outputs array, or a key/value object. Existing output names are Bucket,
AnalyzeQueue, AnalyzeJobDefinition, FinalizeQueue, FinalizeJobDefinition,
ScheduleGroup, DeadlineRoleArn, CleanupRoleArn, TaskRole, ExecutionRole. Exact
account843645575621/us-east-1, names and registered definition revisions1 are
validated. A future revision needs an explicit source review, not a wildcard.

The parent obtains the **actual** ECS cluster ARN from the existing Batch compute
environment or validated long provider task ARN. Do not guess the generated cluster
name or use a default cluster. This is an IAM rendering input, not a new environment
variable. The runtime can derive the cluster from actual Batch `container.taskArn`
(or attempt task ARN), as the existing benchmark does. If actual SDK use needs an
env setting instead, coordinate its name with the runtime owner before deployment.
Missing timing must retain the reservation, never fabricate a zero-time settlement.

## Exact delta

Only three logical resources are added; all existing template fields are copied
unchanged. Re-render is idempotent; conflicting preexisting logical IDs fail closed.
No new Lambda, role, queue, ledger, alarm, budget or poller is introduced.

- `RecordingApiRuntimePolicy`: separately named inline policy
  `aerobeat-recording-production-runtime` attached to existing `aerobeat-api` role.
  It does not replace the existing auth policy, role trust or permission boundary.
  S3 Get/Put/Delete is limited to the existing private bucket's
  `workout-recordings/*` and `workout-recording-state/*`; ListBucket is prefix-limited.
  No S3 configuration, public access, ACL or CORS action is granted.
- Batch SubmitJob uses exact two queue ARNs and definition revision ARNs. Tagged
  SubmitJob+TagResource additionally covers those same resources and own-region,
  own-account job/*, conditioned on RequestTag/project=aerobeat. This mirrors the
  actual417 resource-specific cleanup fix; queue/definition tagging authorization
  must not be reduced to job/* only. TerminateJob requires ResourceTag/project.
  The runtime must supply project and immutable appropriate cost_scope tags; only
  trusted server code can select the fixed queue/definition pair. No role overrides.
- Provider reads: Batch DescribeJobs and ListJobs require Resource `*` because
  neither supports resource-level IAM authorization. ListJobs also has no queue
  IAM condition; do not invent one. See the AWS Batch service authorization
  reference: https://docs.aws.amazon.com/service-authorization/latest/reference/list_awsbatch.html .
  This is the only Resource `*` grant and is read-only. ListJobs is necessary for
  one bounded recovery read when SubmitJob may have accepted a job but lost its
  response/job ID: exact JOB_NAME nonce and own configured queue, then DescribeJobs
  validates matching project tags, queue, definition, manifest and provider facts.
  A known matching accepted job gets a deadline and termination; its reservation
  remains held until trusted completion. Never resubmit uncertainty or turn this
  read into a generic poller/loop. Runtime validates scope in code because IAM
  cannot restrict this ListJobs read to a queue. ECS DescribeTasks is limited to
  task/<actual-cluster>/* with exact `ecs:cluster` condition. The actual runtime
  derives cleanup from retained S3 state, not worker stdout, so it needs no log
  access. No ECS mutation, logs, compute-environment/cluster discovery or unsupported
  speculative read resource is granted.
- Scheduler Create/Get/Delete/UpdateSchedule is restricted to the existing group
  `aerobeat-recording-analysis`. PassRole is only the existing deadline/cleanup
  roles and only to scheduler.amazonaws.com. No task/execution-role PassRole.
- `RecordingBatchTerminalRule`: default-bus aws.batch / Batch Job State Change,
  exact account/region, SUCCEEDED or FAILED, both exact queue and definition ARNs.
  It targets the existing aerobeat-api Lambda without altering its code/config.
- `RecordingBatchTerminalPermission`: events.amazonaws.com invocation of that
  existing Lambda, with exact SourceAccount and rule ARN. No public callback.

Do not use the event as billing truth. `handleEvent` must re-read Batch and ECS,
validate ownership, handle duplicate/out-of-order events idempotently, and use real
pullStartedAt→stoppedAt. Event delivery can precede complete timing/log propagation;
parent must verify the existing runtime/retry path handles that boundary. This source
does not add a generic retry worker or claim installed recovery acceptance.

## Environment and readiness

`--env` prints only these additive values, not a replacement Lambda configuration:

| Environment | Current output/value |
| --- | --- |
| RECORDINGS_BUCKET | Bucket (never chart BUCKET) |
| RECORDINGS_ANALYZE_QUEUE_ARN | AnalyzeQueue |
| RECORDINGS_ANALYZE_JOB_DEFINITION_ARN | AnalyzeJobDefinition |
| RECORDINGS_FINALIZE_QUEUE_ARN | FinalizeQueue |
| RECORDINGS_FINALIZE_JOB_DEFINITION_ARN | FinalizeJobDefinition |
| RECORDINGS_SCHEDULE_GROUP | ScheduleGroup |
| RECORDINGS_DEADLINE_ROLE_ARN | DeadlineRoleArn |
| RECORDINGS_CLEANUP_ROLE_ARN | CleanupRoleArn |
| RECORDINGS_STATE_PREFIX | workout-recording-state/ |

Leave existing auth, Cognito, chart BUCKET and unrelated variables unchanged. The
existing API factory enables recording only when RECORDINGS_BUCKET is set. Backend2
must review the factory/handler before activation: trusted Batch events go to the
same runtime instance before HTTP routing. Preserve flat chosen production limits:
4GiB aggregate,8MiB chunks,8192 chunks/view,3600000ms duration. Never accept browser
price/time/model settings as authority.

Retain the exact existing image4a69974fcac6798031f10f6a6bcb47bdfd900d97c25a09e2d2bc71909126c791,
queues/definitions1, four bounded roles, monthly budget/alarm and charged history.
Do not reset `__private_recording_analysis_compute__`. Retain global-one, no idle,
7200seconds×28microUSD reservation, USD10 monthly analysis-only cap,5400second
end-to-end deadline and unknown-submit retention. Nonmodel finalize/cleanup must
bypass analysis refusal; positive cleanup hints require a durable cleanup schedule.
The current actual417 cleanup tagged-submit correction is preserved byte-for-value
at the object level, not replaced by an old root template.

## Parent-only review/apply/rollback sequence

These are operator instructions, **not commands this coder ran**. Do not run
`ops/deploy.sh` or the provisioning helper. Serialize stack changes with the owning
parent. CloudFormation has no Lambda-style RevisionId compare-and-swap: retain and
recheck the current stack revision/LastUpdatedTime and reviewed change-set ID; stop
if another update intervenes. Do not silently rebuild a stale change set.

1. With the existing authorized identity, verify account/region and existing stack
   `aerobeat-recording-analysis` is UPDATE_COMPLETE with own project/component tags.
   Privately capture get-template Original, describe-stacks parameters/outputs/tags,
   stack ID/LastUpdatedTime, and actual compute cluster ARN. Capture existing API
   role inline-policy names/documents and Lambda resource policy, configuration,
   RevisionId, environment and code identity. Keep this restricted scratch outside
   Git: the current template contains the existing private budget recipient.
2. Render from that captured template and outputs. Review a semantic diff: only the
   three resources above may be added. Existing resource deletion/replacement,
   job-definition registration, policy/boundary/trust drift, CORS drift, image or
   budget change is a stop. Confirm the existing API role has no foreign same-name
   inline policy and no conflicting function permission/rule ownership.
3. Parent creates an **UPDATE** change set for the exact existing stack ID, using
   the rendered template, CAPABILITY_NAMED_IAM and UsePreviousValue=true for every
   existing parameter. Do not supply the template as a CREATE or run broad deploy.
   Retain unchanged stack tags, notification configuration and other prior options.
   Review describe-change-set: exactly Add for the three logical IDs, no Modify,
   Remove or replacement. Recheck stack revision and execute only that reviewed
   change-set ARN. Wait for UPDATE_COMPLETE and read back exact policy/event source
   constraints. Effective permission boundaries remain in force; on denial report
   exact action/resource instead of changing principals or the agent boundary.
4. Coordinate Backend2's combined source/runtime build and released A QA hold before
   touching API code. Backend2 alone deploys the reviewed combined ZIP using its
   current function RevisionId. Retain the exact deployed m3yN prior ZIP described
   in the parent plan, not a rebuild of moving sources. Merge the recording env
   delta into the retained **whole** environment with current RevisionId; never
   replace existing Variables with the delta alone. Serialize updates and wait for
   LastUpdateStatus Successful before the next mutation. A newer revision means
   recapture/review, not unguarded retry. Ensure source handles events before enabling
   recording HTTP traffic; rule may deliver old terminal events during the transition.
5. Parent separately captures current website source CSP and CloudFront response
   headers policy configuration/ETag. Run the pure CSP transform for **each current
   value**. Add only
   `https://aerobeat-recordings-843645575621.s3.us-east-1.amazonaws.com` to connect-src
   and media-src, preserving every other directive/origin including BeatSaver CDNs.
   This does not expose the private bucket; grants still require signed URLs. Parent
   owns the website source change and narrowly updates the existing response policy
   using its current IfMatch ETag and retained entire configuration. Preserve every
   non-CSP header/setting. No wildcard, new policy/distribution or S3 CORS change.
6. Only parent performs the approved owned real finalize/admit/terminal/cleanup and
   billing check, ordinary auth/erasure regression, plus Form's installed private
   playback/save/replace/delete rows. Check actual scheduled tagged SubmitJob,
   invocation source and trusted ECS timing; missing facts retain admission. Model
   refusal must preserve video. Do not repeat the60minute benchmark. Source tests
   below do not satisfy any installed row.
7. Rollback on failed integration: stop new recording requests by restoring prior
   full environment with **current** Lambda RevisionId, coordinate in-flight work
   and preserve cleanup/deadline schedules/ledger. Backend2 restores the retained
   exact prior ZIP with current RevisionId. Parent restores CSP source and prior
   whole CloudFront policy using its **current** ETag. Parent creates/reviews an
   UPDATE change set from the retained pre-change template with prior parameters;
   it must remove only the three added resources. Never delete the stack or the
   preexisting roles/bucket/queues. Do not remove terminal handling while accepted
   jobs still need settlement/cleanup; reconcile them with the parent first. Retain
   charge history and reservations for unknown jobs. Verify ordinary API and stack
   state after rollback; do not claim charges can be undone.

## Checks and boundaries

Tests use existing Node test APIs only. The optional
`PRODUCTION_RUNTIME_BASE_TEMPLATE=/private/current-template.json` input runs the
same preservation checks against an operator-captured template. It is never fetched
by the test and must not be committed. For offline reference validation, the parent
may render the existing root helper with synthetic inputs and pass that result;
that tests source preservation, not the live stack revision.

Checks cover exact mutations/resources/conditions, the actual417 role shape,
no auth/default drift, terminal-event invocation scoping, env validation, CSP
idempotence and default/help/render execution with no AWS executable or credential
environment. Run `git diff --check` and both module syntax checks too. No new test
framework, audit chain or artifact ledger is needed. Simpler than a second deploy
engine: the helper only renders; parent reviews native UPDATE change sets and
current revision/ETag operations using existing tooling. Tradeoff: parent must
serialize and retain prior values manually rather than relying on an apply wrapper.

Existing proof: root `ops/evidence/recording-cloud-full-two-view-20261204.json`
records actual worker cloud behavior, not production Cognito/CSP acceptance and not
permission for another paid run. This source author's tests are **source-only**;
no AWS requests, credentials, models, browser, hardware, paid benchmark or cloud
mutations were used. Do not commit private email/identity/media/manifests or captured
live templates/configurations as evidence.

Source result, December4:9/9 tests passed with the synthetic current-template
fixture and9/9 passed against the offline root source render (image4a,
3900s/3600000ms/600s, synthetic contact). Both module syntax checks and
`git diff --check` passed. The optional reference file was removed after testing.
After adding the necessary bounded uncertain-submit ListJobs read,9/9 fixture
checks and9/9 checks against the parent's privately captured current live template
also passed. Offline rendering with the actual parent-supplied cluster preserved
all15 existing resources and every other template field, adding only the three
named logical resources. Rendered template/env remain private mode0600 scratch,
never staged. No captured recipient or other private template content was printed.
This does not prove live stack schema acceptance, effective IAM, event delivery,
Lambda integration, actual billing, cleanup scheduling, or browser CSP behavior.
