# Recording runtime v11: prepare one fresh change set

Status: PHASE A READY FOR PARENT REVIEW — not executed. Parent6364 owns Beads aplyu/0okon and all ledger writes.
Authority: current top of 2026-12-04-recordings-cloud-runtime.md at dd29e95;
Derrick's actual v11 permission change and C4's fresh release supersede the old denial.

## Decision and next check

Read the current live rolled-back stack and compute cluster; render with the existing
production-runtime.mjs helper. Create one NEW UPDATE change set and stop for parent
review. Only Add RecordingApiRuntimePolicy, RecordingBatchTerminalRule and
RecordingBatchTerminalPermission is allowed. Preserve every existing resource and
other template field. Parent must explicitly authorize execution in a later message.

## Steps

1. COMPLETE: captured actual UPDATE_ROLLBACK_COMPLETE stack/template/outputs/resources/tags.
   Actual existing compute remains VALID/ENABLED/max3; cluster matches the scoped helper input.
2. COMPLETE:15 existing resources and every non-resource template field preserved exactly;
   rendered18 resources with the three approved additions. Existing nine Node checks passed9/9
   against this fresh captured live baseline, including actual417 correction preservation.
3. COMPLETE: created ONE fresh UPDATE change set using previous VpcId/SubnetIds and
   retained tags/options. Actual CREATE_COMPLETE/AVAILABLE description is exactly3 Adds,
   no Modify/Remove/replacement. Parent received the ready-for-review report21:09ET.
4. COMPLETE: this plan and sanitized results are the only intended durable outputs;
   commit/push checkpoint, then stop without execution. No Bead mutation by this child.

## Exact review receipt — December5,21:09ET

Change set `recording-runtime-v11-1796522849807`:
`arn:aws:cloudformation:us-east-1:843645575621:changeSet/recording-runtime-v11-1796522849807/619028b8-0d80-4f27-ae25-23d1e983ef48`.
Actual creation time2026-12-06T02:08:36.199Z. The current stack remains
UPDATE_ROLLBACK_COMPLETE, LastUpdatedTime2026-12-05T02:51:00.284Z; a post-preparation
read verified status/revision/outputs/tags unchanged. No ExecuteChangeSet was called.

Sanitized details, hashes, retained outputs/tags and actual three resource changes:
`.plans/results/recording-cfn-v11/phase-a-review.json`.
Private current template/render/DescribeChangeSet remain mode0600 under
`.tmp/recording-cfn-v11-2qo29/`; never commit the live budget-contact-bearing template.
Parent must recheck the current revision and exact change set before any later
separately authorized execution. This is a prepared change set, not cloud readiness.

No product-source changes, code build, API env/ZIP/code write, CSP/header/site change,
IAM/boundary/trust change, job/model submission or ledger reset. Backend2 alone owns
merging recording onto NEW0.1.4 service25edec3/AWSf890967; the old b87 ZIP must not be
deployed. Keep all billing/global-one/no-idle controls. Do not resume parked541 or
alter held717. On any denial stop with the exact error; no workaround or retry.

Private capture may contain the existing budget contact; keep it outside Git and do
not print template bodies. Safe evidence goes under .plans/results/recording-cfn-v11/.
Results are change-set preparation, NOT installed or execution acceptance.
