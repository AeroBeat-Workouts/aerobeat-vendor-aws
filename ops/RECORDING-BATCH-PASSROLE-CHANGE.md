# Human-only Batch role permission change

## Applied and independently verified — December4,09:09 ET

Derrick applied default adminv9; Coordinator confirmed09:07:56. Actual default/version readback is semantically equivalent to the original5a93 proposal:24 statements,6085 compact characters. The human removed all Sid fields and inert policy/instance-profile ARN patterns only from the new PassRole-only NotResource. Every other effect/action/resource/condition matches. Both ops policy snapshots now contain the actual applied copy; comparison evidence is ops/evidence/recording-admin-v9-readback-20261204.json. Agent performed NO IAM policy write. C4 explicitly released fresh normal provisioning and the approved capped cloud test after this verification.

The original diagnosis/proposal below is historical, not a continuingv8 hold. Later infrastructure/Scheduler/runtime permissions and actual cost still require the planned real execution; this policy readback alone is not runtime acceptance.

The recording runtime did not launch. AWS rejected environment creation because the operator policy blocks passing the exact AWS-managed Batch service role. No model job ran. Source driver work can continue; this is a permission dependency, not a terminal task failure.

Do not apply this policy as an agent, remove the role field to evade the denial, switch principals, or widen all IAM permissions. A human must approve/apply the narrow policy change before the denied operation is retried.

## Exact observed failure

CloudFormation resource Compute failed at2026-12-04T05:15:25Z:

> User arn:aws:iam::843645575621:user/aerobeat-agent is not authorized to perform iam:PassRole on arn:aws:iam::843645575621:role/aws-service-role/batch.amazonaws.com/AWSServiceRoleForBatch with an explicit deny in identity-based policy arn:aws:iam::843645575621:policy/aerobeat-agent-admin.

The stack reached ROLLBACK_COMPLETE at05:18Z. Current admin default version isv8, independently read back. Other failed creates were cancellation after this failure, not demonstrated independent IAM defects.

## Expected behavior and execution path

The approved no-idle Fargate environment must use the AWS-managed Batch service role. The helper supplies that exact ServiceRole in CloudFormation; CloudFormation calls Batch CreateComputeEnvironment; Batch evaluates caller PassRole; adminv8 denies it. This occurs before any job submission or model execution.

## Root cause

Adminv8 statement IamOwn denies iam:PassRole, together with other IAM mutations, outside aerobeat-prefixed roles/policies/instance profiles. The AWS-managed role lives under aws-service-role/batch.amazonaws.com and does not match that namespace. Existing AllowGlobal/Allow1 statements cannot override this explicit deny.

## Alternatives and previous attempts

Wrong credentials/account, missing service role and malformed task resources are not the leading causes: the provider explicitly identifies the expected user, exact role and denying policy; the role exists and was read successfully. No previous fix or retry has been applied. Omitting the explicit role/default-service behavior has not been attempted as a way around this denial. Any legitimate configuration simplification requires separate review, not an agent authorization workaround.

## Remaining owned work and unknowns

The opt-in cloud driver remains under source implementation. Exact image4a69974 is privately published, the owned60-minute fixture is prepared, and measured local two-view results are available. Later Scheduler/PassRole/runtime permissions are not yet proven. Do not infer that changing this one policy will make every later operation succeed.

The failed stack initially retained only its new private bucket aerobeat-recordings-843645575621 and log group /aws/batch/aerobeat-recording-analysis. Coordinator approved their owned-empty cleanup00:28 ET. Actual stack/resource mapping, expected bucket owner, project/component tags, no objects/versions/multipart uploads and no log streams were checked before deletion. At00:33 the failed stack, bucket and group were removed and actual absence verified. Evidence is ops/evidence/recording-failed-stack-cleanup-20261204.json. ECR image and outside-stack Batch role were left unchanged. After the human decision, create a fresh normal stack; do not repeat cleanup or adopt foreign resources.

## Minimal reproduction and verification

The captured failed create is the reproduction; do not commission another failed stack merely to repeat it. Before a human applies changes, validate the complete proposed policy and compare its semantic delta to currentv8. Simulate exact Batch role+PassedToService=batch.amazonaws.com, wrong service, unrelated role, and ordinary existing project-role cases. Simulations are not a grant.

After a human applies the approved default version, independently read it back and compare it to the proposal. Only then, with Coordinator recovery approval, handle the exact owned empty failed resources and retry the normal provisioning path. Actual creation, role boundaries, valid compute environment, no-idle configuration and deadline target authorization remain required checks before model submission.

## Recommended narrow policy delta

Preserve IamOwn for every other IAM action. Remove only iam:PassRole from its Action list. Add a separate PassRole deny using the same original NotResource list plus ONLY the exact AWSServiceRoleForBatch ARN. Because AllowGlobal already allows PassRole, also explicitly deny passing that one Batch role unless iam:PassedToService equals batch.amazonaws.com. This preserves the original deny for other roles and prevents the broad existing allow from passing the Batch role to another service. No auth-policy, user, principal, boundary ARN, other service role, or other IAM-management exception is requested.

The complete current-v8-derived snapshot is ops/aerobeat-agent-admin.batch-pass.proposed.json. Access Analyzer found0 errors and the same5 warning types as the accepted baseline. Twelve individual resource/action/service simulations passed, including wrong/missing service and other IAM-management denial cases; every other original statement is unchanged. Evidence is ops/evidence/recording-batch-passrole-proposal-20261204.json. These are hypothetical policy tests, not an applied grant. Existing adminv8 and authv2 remain the authoritative installed policies until human confirmation/readback.

## Debugging record

Problem: recording Fargate environment cannot be created.
Observed symptom: explicit403 PassRole deny on the exact AWS-managed Batch role.
Root cause/evidence: adminv8 IamOwn namespace excludes that ARN; actual stack event names the deny.
Failed approaches: none; no permission workaround attempted.
Corrective action: human-reviewed exact-role/service-constrained exception only.
Verification test: policy delta/simulation, human application/readback, then owned-resource recovery and normal create.
Related files: ops/deploy-recording-analysis.sh, ops/aerobeat-agent-admin.proposed.json, active recording deployment plan.
Remaining uncertainty: later provisioning and target execution permissions and the actual60-minute cloud result.
