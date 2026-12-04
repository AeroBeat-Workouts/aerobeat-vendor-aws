# Recording analysis runtime: provision only

Owner: API Lead6364; Bead `aerobeat-web-assembly-9bpmg`.
Completed runtime plan: `.plans/archive/2026-12-03-recording-analysis-deployment.md`.

## Binding Root ruling — analysis only is capped

The USD10/month hard admission and advisory alarm apply **only to model analysis**. Nonmodel finalization and cleanup must remain available, and playable video must publish even when analysis is paused this month. Do not reserve analysis budget for finalize/cleanup or delay them behind analysis admission. Their costs are separately tracked, not charged to the analysis cap.

## What this helper does

`bash ops/deploy-recording-analysis.sh` and `--help` only print help. `--render` validates inputs and prints a CloudFormation JSON template locally. Neither reads credentials nor calls a network service. Only explicit `--provision` calls AWS. The source-only author has not provisioned or tested cloud resources.

Provisioning creates one dedicated, tagged runtime in us-east-1:

- Private `aerobeat-recordings-ACCOUNT` bucket: blocked public access, owner-enforced objects, AES256 encryption and TLS-only access. No media expiration policy is invented: Backend2 owns retention and deletion.
- Uses the **existing** immutable ECR repository `aerobeat-recording-analysis` named in `--image`; the stack does not create or own it. Parent bootstraps this repository separately and pushes the final adaptive image before running the helper. No build, login, image upload or pull by this helper.
- `/aws/batch/aerobeat-recording-analysis` logs, retained14days. Worker stdout must remain identifier-free; the dispatcher must not log manifests.
- Two narrowly scoped task roles, each bounded by the **existing** `aerobeat-agent-admin` policy. Two additional Scheduler target roles use the same mandatory boundary; details below. Task role can list only this dedicated bucket (also makes missing keys return404), and read/write/delete only `workout-recordings/*` and `workout-recording-state/*`. Execution role can pull this ECR repository and write this log group; ECR authorization requires Resource`*`. No DynamoDB, API mutation, model-provider or secret permissions.
- Dedicated no-ingress security group in the existing default VPC; outbound TCP443. Default public subnets must already have public IP assignment and an active Internet Gateway route. Fargate tasks have ephemeral public network addresses but no incoming access. No NAT, load balancer, new VPC or idle EC2 worker is created.
- One shared on-demand Fargate compute environment, **maximum3vCPU**, with two queues/job definitions using the **same immutable image**. `aerobeat-recording-analysis`: priority1, **2vCPU/4096MiB**. `aerobeat-recording-finalize`: priority100, **1vCPU/2048MiB**, handles both nonmodel finalize and cleanup. Each has one attempt and its own explicit timeout. Two analysis jobs cannot fit (2+2>3); one analysis leaves1vCPU for finalize. Priority favors queued finalize work; it is not preemption or an absolute latency promise. No Spot/persistent worker: empty queues have no idle compute. This bounds these dedicated queues, not other account environments.
- USD10 monthly advisory budget: us-east-1 Linux/x86 Fargate CPU/memory usage types, ECS service and activated **`cost_scope=recording-analysis`** cost tag only. Both job definitions use `PropagateTags:true`: analysis has `cost_scope=recording-analysis`; finalize/cleanup has `cost_scope=recording-finalize` and is excluded from this budget. Trusted dispatch must not override these cost tags. Track finalize/cleanup CPU/memory separately. Actual80% and forecast100% notifications go only to the existing AWS account's registered business contact, supplied privately by the parent. Do not introduce a new recipient or copy the address into reports. Storage, ECR, logs, public IPv4 and network/playback charges are **not** included; track separately. Billing tags can lag and must be activated/verified by the parent. The budget is not a kill switch or spending guarantee.

- Project Scheduler group `aerobeat-recording-analysis` and two bounded target roles. No individual schedules are created. These support the runtime's durable end-to-end termination deadline and cheap cleanup, not a generic watchdog.

The helper never submits jobs, creates individual schedules or a queue poller, changes the product Lambda, enables client controls or implements monthly reservations. Infrastructure readiness is not a working consumer.

## Required parent inputs and prerequisites

Backend2's measured handoff `92bea260` records final local image `sha256:4a69974fcac6798031f10f6a6bcb47bdfd900d97c25a09e2d2bc71909126c791`, service product `09a8f03`, vendor product `7c85f64`. Parent inspected Linux/amd64, UID10001, **no ENTRYPOINT**, default Node CLI CMD; actual stdin and Batch Command override passed locally. The actual small gate passed logical cutoff, unchanged raw playback, paused-yet-playable replacement and separate finalize/analyze behavior. Packaging/split-phase gaps from earlier images are resolved at the **LOCAL-built** level, not AWS.

Actual paired30-minute pipeline was1227.976s; sequential model phases530.741/495.211s, finalize12.875/57.866s. Both logical targets covered0–1800s with18001 unique samples and0.1s maximum gap. The honest `analysis_end_limit` raw-tail result is not a resource-prefix pass or raw EOF. These results are not measured60-minute AWS billing. Parent freezes the corresponding **own-account ECR immutable digest** after authorized push; a local image ID is not an ECR URI. No old5fps/dummy image or manual confirmation/receipt flag is accepted as proof.

Required options (no timeout defaults):

| Option | Requirement |
|---|---|
| `--account` | Existing authorized AWS account,12digits; compared to caller account before writes |
| `--bucket` | Exactly `aerobeat-recordings-ACCOUNT`; dedicated new/stack-owned bucket |
| `--image` | `ACCOUNT.dkr.ecr.us-east-1.amazonaws.com/aerobeat-recording-analysis@sha256:64_lowercase_hex` |
| `--job-timeout-seconds` | Analysis Batch RUNNING ceiling60–86400seconds; does **not** cover STARTING/image pull |
| `--analysis-timeout-ms` | Positive integer up to2147483647; strictly below analysis-job ceiling, leaving measured overhead allowance |
| `--finalize-timeout-seconds` | Independently measured nonmodel finalize/cleanup ceiling60–86400seconds; no default, never constrained by remaining analysis dollars |
| `--budget-email` | Existing account's registered business contact, supplied privately by parent; no new recipient |

For the approved next cloud slice parent supplies `--job-timeout-seconds 3900`, `--analysis-timeout-ms 3600000`, `--finalize-timeout-seconds 600`. The helper retains explicit required inputs, not guessed defaults. Trusted model reservation is7200 billed seconds ×28microUSD/second =201600microUSD ($0.2016) per model; two model jobs run sequentially. This includes startup/stopping margin, not a claim of measured AWS completion. Finalize/cleanup are outside this ledger.

## Durable provider deadline and cleanup interface

**Batch RUNNING timeout does not cover STARTING/image pull.** The opt-in driver must immediately arm a durable one-time Scheduler `batch:terminateJob` target for5400seconds after accepted submission; remove it when the job reaches a terminal state. If scheduling fails after submission, terminate the accepted job and hold its reservation until trusted provider completion. Never settle using synthetic0/1000seconds or Python CPU. Use actual ECS pullStartedAt→stoppedAt, rounded billed seconds/minimum60; absent timing fails closed. Stopping has provider latency, so the7200second reservation retains margin. Actual deadline invocation/stopping behavior is parent cloud proof, not an offline guarantee.

Exact stack outputs for the driver:

| Output | Meaning |
|---|---|
| `ScheduleGroup` | Project group name `aerobeat-recording-analysis` |
| `DeadlineRoleArn` | Scheduler target role; only `batch:TerminateJob` on this region/account's `job/*`, conditioned on `aws:ResourceTag/project=aerobeat` |
| `CleanupRoleArn` | Scheduler target role; `batch:SubmitJob` on exact `FinalizeQueue` ARN and exact registered `FinalizeJobDefinition` revision ARN; dependent `batch:TagResource` only on this region/account's `job/*` with `aws:RequestTag/project=aerobeat` |

Both roles trust only `scheduler.amazonaws.com`, with exact `aws:SourceAccount` and `aws:SourceArn` of this **schedule group**, and use the existing `aerobeat-agent-admin` boundary. The runtime must set **Batch job tags** `project=aerobeat` and the correct `cost_scope` at submission; propagation to ECS tasks alone is not a Batch job's resource tag. Deadline targeting uses the SDK universal target `arn:aws:scheduler:::aws-sdk:batch:terminateJob` with private job ID and a generic reason. Parent must validate Batch job resource-tag authorization with actual IAM/target invocation; the condition is not silently dropped if it denies.

Cleanup uses `arn:aws:scheduler:::aws-sdk:batch:submitJob` at/after positive `nextCleanupAtMs`, exact finalize queue/definition, project/finalize cost tags and identifier-only cleanup manifest override. Actual tagged SubmitJob authorizes both actions against the relevant resources. The initial job-only tagging grant was insufficient: actual resource-specific simulation allowed SubmitJob on queue/definition but denied the new job; TagResource allowed the job but denied queue/definition. All v9 boundary decisions were allowed. C4 explicitly approved correcting that one stack-owned role: preserve existing exact queue/definition SubmitJob, and condition SubmitJob+TagResource on the exact queue, exact definition revision and own-account/region job/* using StringEquals aws:RequestTag/project=aerobeat. No foreign resource, unconditioned tagging, PassRole, boundary/admin edit or principal switch is added. A disabled probe alone does not prove actual invocation; parent must exercise real scheduled cleanup before the next model run. The actual parent account is843645575621. Parent owns stack reconciliation/redeploy and actual cleanup verification; this source fix is not live acceptance. It bypasses analysis admission. Both schedules are one-time with `FlexibleTimeWindow: {Mode:"OFF"}`; runtime owns create/delete and terminal/failure handling. Use Scheduler's `ActionAfterCompletion:"DELETE"` for completed one-time schedules, without replacing explicit terminal deadline removal. The helper provisions **only the group/roles**, no schedules, jobs or product Lambda.

No `iam:PassRole` is granted to `CleanupRole`: it submits the already-registered fixed definition without overriding task/execution roles. Parent validates the actual API path; if AWS demonstrates an additional PassRole dependency, report it and scope any authorized addition to these exact task/execution roles with `iam:PassedToService=ecs-tasks.amazonaws.com`. Do not pregrant a wildcard. Driver's own schedule creation does need `iam:PassRole` for the two Scheduler target roles, restricted to `scheduler.amazonaws.com`, plus Create/Get/DeleteSchedule on this group's schedule ARNs. Existing boundary effective permissions must admit the same actions; no policy edit or alternate principal is part of this work.

Use only the existing authorized principal/SDK chain. Do not switch principal, change agent-auth/admin policies or bypass the boundary on a denial. Required preexisting resources: boundary `arn:aws:iam::ACCOUNT:policy/aerobeat-agent-admin`, Batch service-linked role `AWSServiceRoleForBatch`, default VPC/public subnets/Internet Gateway. This helper never creates the service-linked role or networking foundations. If the Batch role is absent, parent may inspect/create it through actually allowed APIs and retry. Do not infer a permission refusal from absence; if AWS actually denies an operation, report that exact denial without changing principals or agent policies.

Cloud permissions needed by the provisioning principal: STS caller read; IAM GetPolicy/GetRole and CloudFormation-managed create/update/tag/pass of **these four bounded roles** and their inline policies; ECR describe-repositories/list-tags/describe-images for this exact existing repository; EC2 VPC/subnet/route reads and this security group lifecycle; CloudFormation describe/create/update/change-set/stack operations; S3 bucket/CORS/encryption/ownership/public-block/TLS policy operations; Batch compute environment/queue/job-definition operations; this log group's setup; Budgets creation/update/notification; `scheduler:CreateScheduleGroup`, `GetScheduleGroup`, `DeleteScheduleGroup`, `TagResource`, `UntagResource`, `ListTagsForResource` for this project group only. CloudFormation may need rollback permissions for its own new resources. No policy/boundary editing, submit-job or media access by the operator is part of this helper. Actual boundary grants have **not** been verified; report exact denials to the parent.

## Safe source and provisioning sequence

1. Run `bash -n ops/deploy-recording-analysis.sh` and help. Render using final supplied inputs and review the JSON offline. `--render` may also use synthetic test values for source-contract checks; those do not establish an approved image/timeout.
2. **Existing-repository sequence (no task bootstrap):** parent first creates `aerobeat-recording-analysis` as an immutable ECR repository tagged `project=aerobeat,component=recording-analysis`, through actual allowed APIs. This separate repository step needs no image digest or stack/job definition. Parent then builds/tests/pushes the final adaptive image and supplies its immutable URI through `--image`. Never bootstrap the job definition with a dummy or old5fps image. The helper only reads/verifies the existing repository/tags/digest; CloudFormation never tries to adopt/create that already-existing repository. Parent verifies current pricing, final digest, image ENTRYPOINT and full adaptive benchmark; confirms authoritative storage prefixes/settings with Backend2. Defaults here match the inspected integrated storage contract (`workout-recording-state/`, `workout-recordings/`). A nondefault prefix requires an explicit source review, not broad bucket permission.
3. Parent invokes `--provision` with the same reviewed inputs. The helper verifies account, boundary, Batch service role and default network; it refuses foreign same-name stacks. ECR reuse requires both exact project/component tags and immutable tags. CloudFormation will not adopt/import existing foreign named resources. A collision or AWS denial stops the script; do not delete/retag the conflicting resource. No broad deletes or cleanup mode is supplied. The bucket/logs are retained if the stack is removed later.
4. The separately bootstrapped ECR repository is not managed by this stack. A failed run may leave a partial/rolled-back stack; inspect before retry. CloudFormation replacement of fixed-name resources can require an operator decision; no auto-delete path exists. The helper does not inspect or modify existing running jobs.
5. Parent reads stack outputs (`AnalyzeQueue`, `AnalyzeJobDefinition`, `FinalizeQueue`, `FinalizeJobDefinition`), verifies compute environment`VALID`/max3, analysis2vCPU/4GiB and high-priority finalize1vCPU/2GiB, both one attempt/own timeout/same digest, no-ingress network, private bucket and role boundaries. Confirm Batch propagates **cost_scope** tags to billed Fargate tasks and current provider usage-type names match the budget filters. Actual cost-allocation-tag activation and billing propagation are parent prerequisites/honest gaps, not a source claim. Parent uses actually authorized billing APIs; helper never alters account billing settings or self-grants access.
6. Backend2/parent wires **atomic monthly analysis reservation/refusal and trusted billed-wall completion accounting** before model submission. One analysis job must not reserve/submit twice; uncertain submit retains the reservation. USD10 is project-wide recording-analysis compute only. Root's server counter is the hard control, not this budget alarm. Reserve all analysis-job startup/model overhead, not only Python CPU. Finalize/cleanup bypass this analysis admission entirely and remain separately tracked. Analysis refusal must not prevent publication/playback of finalized video.
7. Parent owns actual durable finalize dispatch and `nextCleanupAtMs` scheduling, including retries before unrevocable PUT expiry. Run only the approved owned60minute worst-case after admission is working. Record actual cloud billed-wall usage, coverage, private playback/deletion and current-Pro controls before activation. No fake queued-analysis success when no consumer exists.

The Linux parent driver requires Python3 for its small stdin adapter. AWS CLI's cli-input-json reads twice, so direct Node stdin fails. The adapter places JSON in an anonymous seekable RAM descriptor and execs the same CLI/PID; no payload goes into argv, environment, disk or logs. The existing offline self-test exercises two reads. This changes only operator input plumbing, not the frozen worker image, identity, schema, budget or deadline.

## Manifest handoff: identifiers only

Authoritative envelope contract: sibling `.backend2-vendor-integrated/ops/recording-worker/README.md` and `src/recording-worker.js`.

Verified **LOCAL** split-phase image4a implements nonmodel finalize/cleanup separately from admitted model-only analyze. Parent binds the same final immutable image and trusted queue selection to these exact envelopes; cloud dispatch remains unproven. No env switch or framework is added here.

Finalize/analyze stdin schemas:

```json
{"schemaVersion":1,"kind":"finalize","athleteId":"…","sessionId":"…","deviceId":"…"}
{"schemaVersion":1,"kind":"analyze","athleteId":"…","sessionId":"…","deviceId":"…"}
```

Missing kind defaults to finalize. Cleanup accepts only the athlete identifier, **not** session/device:

```json
{"schemaVersion":1,"kind":"cleanup","athleteId":"…"}
```

The trusted dispatcher validates these exact identifier-only objects, JSON-serializes them once and provides that string through the **per-job** `AEROBEAT_RECORDING_MANIFEST` environment override. No manifest is baked into the definition. Do not interpolate JSON into shell code. The definition uses the literal command:

```sh
test -n "$AEROBEAT_RECORDING_MANIFEST" && printf '%s' "$AEROBEAT_RECORDING_MANIFEST" | node /app/aerobeat-vendor-aws/src/recording-worker.js
```

Double-quoted variable expansion plus `printf '%s'` treats the JSON as data, not executable shell text. The CLI bounds input64KiB and rejects extra fields/malformed identifiers before storage initialization. Do not include secrets, signed URLs, media object keys, paths, clock/hit events or sampling/timeout overrides in manifests or environment. SDK task credentials come from the task role provider, not manually authored static environment keys. `BUCKET`, region and analyzer timeout are definition settings, not athlete overrides. Avoid logging submit payloads, since identifiers remain private.

Success stdout is only `processed` or `cleaned`, plus optional positive safe-integer `nextCleanupAtMs`. Retain the private dispatch record and schedule cleanup at/after that epoch. CLI success can still mean honest unavailable/partial analysis in the private snapshot; do not infer coverage or accuracy from a boolean.

The approved60-minute benchmark records only whitelisted operational coverage scalars BEFORE validation/cleanup, never hits, landmarks or numeric measurements. Its exact fixture has36001 inclusive targets: require36001 native samples/burst contributions,7201 baseline contributions,zero coalesced targets and endpoint3600. Report the measured native gap (actual read-only reproduction0.13333333333321207s); a100ms target grid does not guarantee100ms native-frame spacing. The frozen worker can label that FULL target cap sample_limit; accept it only with complete target/count/endpoint evidence and matching reason/last-decoded endpoint. Real prefixes, wall/decode limits, missing counts and absent finite metrics remain rejected. No worker/image or product-policy change is implied by this operator correction.

## Browser origin and outstanding acceptance

Bucket CORS is only public apex/www and existing `http://localhost:5173`; no wildcard origin. GET/PUT headers permit existing content type and conditional writes; ETag is exposed. Parent must pair the **actual private regional media origin** from stack output with the client's `connect-src` and `media-src`. This helper does not edit CSP, presigning or API roles. It does not grant the API access to the new bucket; Backend2/API owner must reconcile that explicit storage seam and least-privilege API role separately.

Source checks alone do not validate installed behavior. The actual December4 cloud benchmark now passes both60-minute views, real admission/settlement, pre/post byte-identical playback, deletion and scheduled/final cleanup:1673+1930 billed analysis seconds,$0.09882228 nominal Fargate analysis compute/$0.100884 conservative budget charge. Finalization/cleanup389 billed seconds cost$0.00533470 nominal outside that cap. The final retained monthly analysis charge is$0.164864 including prior failed attempts,with0 reserved/no active lease/no running or pending ECS tasks independently verified. See ops/evidence/recording-cloud-full-two-view-20261204.json. This is repeated-footage/synthetic-hit loopback API plus actual S3/Batch proof—not live Cognito/browser CORS/production client, independent-camera accuracy or invoice acceptance. Production API role/CSP/client integration remains a separate release step.

## Source-only validation — December4 scheduler follow-up

- `bash -n ops/deploy-recording-analysis.sh`: passed.
- Default, `--help` and synthetic `--render` with `AWS=/must-not-run` and no credential configuration: passed, no AWS executable invoked.
-60 temporary offline source/template/input/shell-data assertions: passed, including group-only provisioning, exact output keys, restricted Scheduler trust, both role boundaries, project-tagged own-account termination and exact registered cleanup SubmitJob resources (no PassRole), plus the binding analysis-only/KISS checks. Checked separate queues and cost scopes, finalize1vCPU/2GiB and higher priority, analyze2vCPU/4GiB, same image, shared max3 (two analyses cannot fit), propagated cost tags, analysis-only budget filter, independent required finalize timeout, no confirmation flags, existing repository/digest reads only, immutable digest, boundary, private bucket/exact CORS, no dispatch resources, unsafe/missing input rejection and literal shell-data handling. Test files are local temporary outputs `/tmp/recording-analysis-source-contract.mjs` and `/tmp/recording-analysis-source-template.json`, not shipped runtime components. Rendered timeout values3900s/3600000ms/600s match the parent-selected cloud slice; synthetic account/bucket/digest/contact remain test data, not deployment inputs. Parent accepted the earlier template with AWS CloudFormation before these scheduler additions; **new resources still require actual parent schema/IAM/runtime validation**.
- `git diff --check`: passed. No AWS, Docker, auth, provisioning, submission, image push, live request or paid runtime was executed by the source author.

