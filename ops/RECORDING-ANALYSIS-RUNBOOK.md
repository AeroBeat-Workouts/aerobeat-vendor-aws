# Recording analysis runtime: provision only

Owner: API Lead6364; Bead `aerobeat-web-assembly-9bpmg`.
Plan: `.plans/2026-12-03-recording-analysis-deployment.md`.

## What this helper does

`bash ops/deploy-recording-analysis.sh` and `--help` only print help. `--render` validates inputs and prints a CloudFormation JSON template locally. Neither reads credentials nor calls a network service. Only explicit `--provision` calls AWS. The source-only author has not provisioned or tested cloud resources.

Provisioning creates one dedicated, tagged runtime in us-east-1:

- Private `aerobeat-recordings-ACCOUNT` bucket: blocked public access, owner-enforced objects, AES256 encryption and TLS-only access. No media expiration policy is invented: Backend2 owns retention and deletion.
- Uses the **existing** immutable ECR repository `aerobeat-recording-analysis` named in `--image`; the stack does not create or own it. Parent bootstraps this repository separately and pushes the final adaptive image before running the helper. No build, login, image upload or pull by this helper.
- `/aws/batch/aerobeat-recording-analysis` logs, retained14days. Worker stdout must remain identifier-free; the dispatcher must not log manifests.
- Two narrowly scoped task roles, each bounded by the **existing** `aerobeat-agent-admin` policy. Task role can list only this dedicated bucket (also makes missing keys return404), and read/write/delete only `workout-recordings/*` and `workout-recording-state/*`. Execution role can pull this ECR repository and write this log group; ECR authorization requires Resource`*`. No DynamoDB, API mutation, model-provider or secret permissions.
- Dedicated no-ingress security group in the existing default VPC; outbound TCP443. Default public subnets must already have public IP assignment and an active Internet Gateway route. Fargate tasks have ephemeral public network addresses but no incoming access. No NAT, load balancer, new VPC or idle EC2 worker is created.
- AWS Batch on-demand Fargate compute environment, queue and versioned job definition: **2vCPU/4096MiB per job, maximum2vCPU total, one attempt, explicit timeout**. No Spot or persistent worker. An empty queue has no idle compute. This bounds this dedicated queue, not other account queues.
- USD10 monthly advisory budget: us-east-1 Linux/x86 Fargate CPU/memory usage types, ECS service and activated `component=recording-analysis` cost tag. Actual80% and forecast100% notifications go only to the existing AWS account's registered business contact, supplied privately by the parent. Do not introduce a new recipient or copy the address into reports. Storage, ECR, logs, public IPv4 and network/playback charges are **not** included; track separately. Billing tags can lag and must be activated/verified by the parent. The budget is not a kill switch or spending guarantee.

The helper never submits jobs, creates a queue poller, schedules cleanup, changes the product Lambda, enables client controls or implements monthly reservations. Infrastructure readiness is not a working consumer.

## Required parent inputs and prerequisites

Do not use the old5fps image or a local image ID. Backend2 must finish adaptive2fps baseline plus10fps merged actual-hit-window analysis and the full one/two-view benchmark. Freeze an **own-account immutable ECR digest** for the final linux/amd64 image.

**Important image packaging seam:** the current portable Dockerfile has a Node CLI `ENTRYPOINT`. Batch's `Command` replaces CMD, not ENTRYPOINT. This job definition deliberately uses a safe shell→stdin wrapper, so the final image must have **empty ENTRYPOINT**, with an optional default CMD for direct CLI use. Backend2 owns that packaging change. Parent checks this packaging in the final image's actual full-workload run. There is no separate Boolean, receipt or confirmation flag: the required immutable digest and parent's actual full-workload check bind the final image.

Required options (no timeout defaults):

| Option | Requirement |
|---|---|
| `--account` | Existing authorized AWS account,12digits; compared to caller account before writes |
| `--bucket` | Exactly `aerobeat-recordings-ACCOUNT`; dedicated new/stack-owned bucket |
| `--image` | `ACCOUNT.dkr.ecr.us-east-1.amazonaws.com/aerobeat-recording-analysis@sha256:64_lowercase_hex` |
| `--job-timeout-seconds` | Measured whole-job ceiling60–86400seconds, including startup, assembly, model, one/two views and cleanup |
| `--analysis-timeout-ms` | Positive integer up to2147483647; strictly below whole-job ceiling, leaving measured overhead allowance |
| `--budget-email` | Existing account's registered business contact, supplied privately by parent; no new recipient |

A timeout is an operator resource bound, **not** a workout-duration/sampling cap. Choose it from actual full-workout measurements and current pricing; do not substitute an arbitrary ten-minute limit. Parent owns the approved worst-case60minute high-hit-density one/two-view test and priced cloud result. A timeout above the available compute budget does not authorize a run.

Use only the existing authorized principal/SDK chain. Do not switch principal, change agent-auth/admin policies or bypass the boundary on a denial. Required preexisting resources: boundary `arn:aws:iam::ACCOUNT:policy/aerobeat-agent-admin`, Batch service-linked role `AWSServiceRoleForBatch`, default VPC/public subnets/Internet Gateway. This helper never creates the service-linked role or networking foundations. If the Batch role is absent, parent may inspect/create it through actually allowed APIs and retry. Do not infer a permission refusal from absence; if AWS actually denies an operation, report that exact denial without changing principals or agent policies.

Cloud permissions needed by the provisioning principal: STS caller read; IAM GetPolicy/GetRole and CloudFormation-managed create/update/tag/pass of **these two bounded roles** and their inline policies; ECR describe-repositories/list-tags/describe-images for this exact existing repository; EC2 VPC/subnet/route reads and this security group lifecycle; CloudFormation describe/create/update/change-set/stack operations; S3 bucket/CORS/encryption/ownership/public-block/TLS policy operations; Batch compute environment/queue/job-definition operations; this log group's setup; Budgets creation/update/notification. CloudFormation may need rollback permissions for its own new resources. No policy/boundary editing, submit-job or media access by the operator is part of this helper. Actual boundary grants have **not** been verified; report exact denials to the parent.

## Safe source and provisioning sequence

1. Run `bash -n ops/deploy-recording-analysis.sh` and help. Render using final supplied inputs and review the JSON offline. `--render` may also use synthetic test values for source-contract checks; those do not establish an approved image/timeout.
2. **Existing-repository sequence (no task bootstrap):** parent first creates `aerobeat-recording-analysis` as an immutable ECR repository tagged `project=aerobeat,component=recording-analysis`, through actual allowed APIs. This separate repository step needs no image digest or stack/job definition. Parent then builds/tests/pushes the final adaptive image and supplies its immutable URI through `--image`. Never bootstrap the job definition with a dummy or old5fps image. The helper only reads/verifies the existing repository/tags/digest; CloudFormation never tries to adopt/create that already-existing repository. Parent verifies current pricing, final digest, image ENTRYPOINT and full adaptive benchmark; confirms authoritative storage prefixes/settings with Backend2. Defaults here match the inspected integrated storage contract (`workout-recording-state/`, `workout-recordings/`). A nondefault prefix requires an explicit source review, not broad bucket permission.
3. Parent invokes `--provision` with the same reviewed inputs. The helper verifies account, boundary, Batch service role and default network; it refuses foreign same-name stacks. ECR reuse requires both exact project/component tags and immutable tags. CloudFormation will not adopt/import existing foreign named resources. A collision or AWS denial stops the script; do not delete/retag the conflicting resource. No broad deletes or cleanup mode is supplied. The bucket/logs are retained if the stack is removed later.
4. The separately bootstrapped ECR repository is not managed by this stack. A failed run may leave a partial/rolled-back stack; inspect before retry. CloudFormation replacement of fixed-name resources can require an operator decision; no auto-delete path exists. The helper does not inspect or modify existing running jobs.
5. Parent reads stack outputs, verifies compute environment`VALID`, queue/job-definition2vCPU/4GiB/one attempt/timeout/digest, no-ingress network, private bucket and role boundaries. Confirm Batch accepts/propagates component tags to billed Fargate tasks and the current provider usage-type names match the budget filters. Activate the cost-allocation tag if not already active, through the authorized operator; the helper does not alter account billing settings.
6. Parent wires **atomic monthly reservation/refusal and trusted billed-wall completion accounting** before any paid submission. One job must not reserve/submit twice; uncertain submit retains the reservation. USD10 is project-wide recording-analysis compute only. Root's server counter is the hard control, not this budget alarm. Admission should include conservative startup/assembly/model time, not just Python CPU.
7. Parent owns actual durable finalize dispatch and `nextCleanupAtMs` scheduling, including retries before unrevocable PUT expiry. Run only the approved owned60minute worst-case after admission is working. Record actual cloud billed-wall usage, coverage, private playback/deletion and current-Pro controls before activation. No fake queued-analysis success when no consumer exists.

## Manifest handoff: identifiers only

Authoritative contract: sibling `.backend2-vendor-integrated/ops/recording-worker/README.md` and `src/recording-worker.js`.

Finalize stdin schema:

```json
{"schemaVersion":1,"athleteId":"…","sessionId":"…","deviceId":"…"}
```

`kind:"finalize"` is optional. Cleanup stdin schema:

```json
{"schemaVersion":1,"kind":"cleanup","athleteId":"…"}
```

The trusted dispatcher validates these exact identifier-only objects, JSON-serializes them once and provides that string through the **per-job** `AEROBEAT_RECORDING_MANIFEST` environment override. No manifest is baked into the definition. Do not interpolate JSON into shell code. The definition uses the literal command:

```sh
test -n "$AEROBEAT_RECORDING_MANIFEST" && printf '%s' "$AEROBEAT_RECORDING_MANIFEST" | node /app/aerobeat-vendor-aws/src/recording-worker.js
```

Double-quoted variable expansion plus `printf '%s'` treats the JSON as data, not executable shell text. The CLI bounds input64KiB and rejects extra fields/malformed identifiers before storage initialization. Do not include secrets, signed URLs, media object keys, paths, clock/hit events or sampling/timeout overrides in manifests or environment. SDK task credentials come from the task role provider, not manually authored static environment keys. `BUCKET`, region and analyzer timeout are definition settings, not athlete overrides. Avoid logging submit payloads, since identifiers remain private.

Success stdout is only `processed` or `cleaned`, plus optional positive safe-integer `nextCleanupAtMs`. Retain the private dispatch record and schedule cleanup at/after that epoch. CLI success can still mean honest unavailable/partial analysis in the private snapshot; do not infer coverage or accuracy from a boolean.

## Browser origin and outstanding acceptance

Bucket CORS is only public apex/www and existing `http://localhost:5173`; no wildcard origin. GET/PUT headers permit existing content type and conditional writes; ETag is exposed. Parent must pair the **actual private regional media origin** from stack output with the client's `connect-src` and `media-src`. This helper does not edit CSP, presigning or API roles. It does not grant the API access to the new bucket; Backend2/API owner must reconcile that explicit storage seam and least-privilege API role separately.

Source checks do not validate AWS CloudFormation service schemas, IAM permissions, Batch startup, CORS in a browser, media deletion, paid dispatch/admission, cleanup scheduling or actual spend. These are parent-owned gaps. No installed acceptance or working consumer is claimed here.

## Source-only validation — December3

- `bash -n ops/deploy-recording-analysis.sh`: passed.
- Default, `--help` and synthetic `--render` with `AWS=/must-not-run` and no credential configuration: passed, no AWS executable invoked.
-34 temporary offline source/template/input/shell-data assertions: passed after KISS corrections (no confirmation flags; existing repository/digest reads only). Checked CPU/memory/max capacity, attempts/timeout, immutable digest, boundary, private bucket/exact CORS, budget amount/filters, no dispatch resources, unsafe/missing input rejection and literal shell-data handling. Test files are local temporary outputs `/tmp/recording-analysis-source-contract.mjs` and `/tmp/recording-analysis-source-template.json`, not shipped runtime components. Synthetic7200s/3600000ms values and dummy digest are test data only, **not approved runtime inputs**.
- `git diff --check`: passed. No AWS, Docker, auth, provisioning, submission, image push, live request or paid runtime was executed by the source author.

