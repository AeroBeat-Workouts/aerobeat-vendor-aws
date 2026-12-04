# Scheduler cleanup tagged-submit permission

Status: approved C4 source-only fix, December4 10:08 ET; checkpoint before code.
Owner: bounded source coder. Bead: aerobeat-web-assembly-b27o4, discovered from9bpmg.
Baseline: vendor main0bcf035, synchronized upstream, no tracked dirty files. Parent owns the active recording deployment plan, live redeploy and billing/media reconciliation.

## Decision and tasks

1. Complete: read README/runbook/status, claim source Bead, run existing60 offline helper assertions.
2. Pending: add only batch:TagResource to stack CleanupRole, resource own-region/account job/*, condition aws:RequestTag/project=aerobeat. Preserve exact SubmitJob queue/definition and all other resources/trust/boundary/limits.
3. Pending: update existing focused helper test `/tmp/recording-analysis-source-contract.mjs` and necessary runbook; rerun baseline checks plus tag scope/wrong-project/missing-tag/no-PassRole regressions, bash-n and diff checks.
4. Pending: commit/push explicit owned files and return source handoff; STOP. No AWS, policy writes, provisioning, submission, billing, media or model work.

The existing60-case helper test is temporary, not a tracked repository test. Keep that existing test path; do not invent a new runner/framework or change the separate cloud driver.

## Diagnosis before implementation

- **Observed failure:** parent reports Scheduler cleanup SubmitJob AccessDenied in CloudTrail at14:53:44. Fresh stack and human adminv9 readback succeeded. Parent read-only IAM simulation allows SubmitJob for exact finalize queue/definition but reports implicitDeny for TagResource on generated job.
- **Expected behavior:** Scheduler submits a project-tagged cleanup job only through the registered finalize queue/definition, with no new principal, broad tagging or PassRole permission.
- **Execution path:** one-time Scheduler target assumes bounded CleanupRole → tagged Batch SubmitJob → Batch checks exact queue/definition SubmitJob plus new-job TagResource → existing inline policy contains only SubmitJob → tagged submission denied before cleanup can run.
- **Root cause:** template CleanupRole lacks the dependent TagResource permission, confirmed by source and parent's IAM/CloudTrail observations. Adding a broad SubmitJob permission would not address this missing dependent action.
- **Alternatives:** wrong queue/definition contradicts parent's allowed simulation. Trust/boundary failure is less likely because caller reached Batch; source must preserve both. No PassRole denial was demonstrated, so do not add it.
- **Prior fixes:** driver casing and human Batch service-role changes address earlier separate errors, not this missing cleanup tag action. No tag-permission fix has yet been attempted.
- **Unknowns:** effective provider acceptance after redeploy, cleanup result, retained ledger and actual charge reconciliation are parent-owned; source tests cannot certify them.
- **Minimal reproduction:** render existing template and inspect CleanupRole: one exact SubmitJob statement, no TagResource. Parent's tagged scheduler invocation supplies the provider reproduction; do not rerun it here.
- **Verification proposed:** keep the60 existing helper assertions (adjust expected CleanupRole statement count only), assert exactly one added TagResource statement with own-account us-east-1 job/* and exact project request-tag condition. Check absent/wrong project cannot satisfy that condition and no iam:PassRole exists. These are source structure/condition checks, not an AWS IAM simulator.
- **Recommended fix:** one additional Allow for batch:TagResource, generated job ARN only, StringEquals aws:RequestTag/project=aerobeat. The source uses the existing account/region ARN builder; actual parent account843645575621/us-east-1. No source defaults/profile/image/schema/admission/deadline changes.

Problem: tagged cleanup submission lacks dependent authorization.
Observed symptom: parent CloudTrail AccessDenied plus TagResource implicitDeny.
Root cause: CleanupRole inline policy only SubmitJob.
Evidence: template line80 and parent-reported actual diagnostics.
Failed approaches: no prior tag fix; earlier fixes addressed different failures.
Corrective action: project-request-tag-conditioned TagResource on own generated jobs.
Verification test: existing offline60 plus narrow scope/negative-tag/no-PassRole assertions.
Related files/components: ops/deploy-recording-analysis.sh, ops/RECORDING-ANALYSIS-RUNBOOK.md, existing temporary helper test.
Remaining uncertainty: actual redeploy/target acceptance and runtime reconciliation remain parent-owned.

## Results

Pending. Source checkpoint committed before product edits.
