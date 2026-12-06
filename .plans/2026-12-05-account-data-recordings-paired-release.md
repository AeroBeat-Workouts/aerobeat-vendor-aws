# Paired account-data and recording API release

## Result and next owner
Backend2's API release is complete. The paired production API passed14 real
functional checks. The separate under13 regression passed16/16 on the same build.
C4 received the result and released Form's two browser checks at22:09 ET Dec5.
Browser results remain Form's responsibility; API proof does not pass those rows.
Backend2 next resumes the deferred parent-rights work, then the Kai TEST manager.

Owner: session-e5a42381-4b4d-4ec5-acb8-1ba73ec55cdb.
Coordinator: session-43415b9f-d800-4133-977e-393b093a76a8.
Bead: aerobeat-web-assembly-lvzgo. Build worker5ec70da8; QA worker7aba4c03.
Live acceptance: this session's native tracker, keys production-retention-installed,
production-recordings-api/runtime/form and the five014 rows. Evidence levels and
current-build versus historical counts are kept there, not duplicated here.

## Installed target
C4 authorized the paired deployment at20:53 ET December5. One final code update
completed at21:37 on us-east-1 account843645575621, function aerobeat-api:
- CodeSHA256: `1wSV+I93nXOQa+LTsABuei9mYlo+GSRDAC1/buu4ECg=`.
- Revision: `30840e79-9fb4-4b2c-a645-7c6989f7745f`, Active/Successful, Node22arm64.
- Canonical ZIP: `.paired-014-recordings-aws/dist/paired-014-recordings.zip`,
  993954bytes, one root index.mjs. All e5QW/Xtx candidates are superseded.
- Service: `ef771449c6b67d1c1e0445d15b812d2fdd87e9b7`.
- AWS: `48afbc2c81cf3d4b9366349a2d40132be9c4d24d`.
- Cognito: `aa5f21c190624b4ea1712026a459337d45a6557b`.
- Stripe: `64852a91823abf8bab8cea220f6001a80730008d`.
Both source repos pushed review/paired-014-recordings. The service preserves frozen
01425edec3 plus recordinga7a3418; AWS preserves frozen014f890967 plus9dac242 and
b87e29f. Both latter refs are AWS refs. No unreleased Kai/4r10b code was included.

All old environment values plus exactly nine reviewed recording additions were
verified unchanged after deployment. Human applied IAMv11. bsgen6364 owned the
three-add CloudFormation update and both served CSP changes; Backend2 did neither.
The stack has18 resources, UPDATE_COMPLETE. No new benchmark or alternate runtime.
Global-one, $10 analysis-only cap, flat4GiB worker, trusted timing and held uncertain
reservations remain unchanged.

## What actually passed
Source/local: service474/474, AWS182/182, populated real Lambda fixture10/10,
admission11/11, renderer9/9 and actual Node22 build/import. Emulators were skipped.
The populated fixture checked unfinished owned chunks as well as finalized clips.

Installed QA run recording-api-1796525419974-14eb8469ff95 used genuine new owned
Cognito actors and four two-second WebM saves. It checked private full/range reads,
foreign/unsigned denial, three slots, safe fourth replacement, actual full-account
metadata/analysis export and three byte-identical300s video downloads. Actual
record/account deletion denied unchanged old tokens without recreating aliases;
foreign data stayed intact until that actor's own deletion. The finalizer had
removed source chunks, so no live chunk-download result is claimed. Blue footage
returned insufficient_visibility, not usable-pose or form-accuracy evidence.

Four finalize, four analysis and four automatic cleanup jobs SUCCEEDED. Trusted
analysis charges total6720microUSD ($0.00672). All history remains; held reserves0,
globalActivefalse and overrunfalse at the reconciliation. Both accounts/aliases,
private rows/analysis and all four exact media prefixes were absent. One unexpired
24h abandoned-upload cleanup backstop remains enabled intentionally; it self-deletes
and does not run a model. No other actor, customer's data or A16 fixture was touched.

Honest runner outcome: raw exit1, solely because filtered Batch.ListJobs rejected
maxResults1000 during final inventory. Independent read-only pagination100 reconciled
all existing owned resources; the failed result was not rewritten as a pass. Source
705dbd5 fixes that one-line inventory request, with Node22 syntax/whitespace checks;
no product/model rerun was needed. Earlier auth setup failure was also runner-only:
semicolon audiences were passed as one client. Source6d78d31 selects the existing
secretless password-enabled client without changing auth configuration. That first
attempt created/removed one user and performed no recording or compute work.

## Evidence and rollback
Raw and reconciliation results are under `.recordings-production-vendor/.tmp/`:
- `recordings-installed-api.json` (original failed process status retained).
- `recordings-installed-api.reconciliation.json` (all14 functional checks and cleanup).
- `recordings-installed-api.failed-auth-client-20261205.json` (first setup failure).
Fresh separate A16: `aerobeat-web-assembly-friends-ui/.tmp/friends-under13-A16-20261205-2145/result.json`;
16/16 with populated rights/two distinct age audits, both original-JWT401s, no
recreated rows, cleanup3identities/22exactkeys, notification flagsOFF unchanged.

Private rollback stays under `.tmp/paired-014-recordings-release/`: verified old
881830-byte m3yN ZIP and full original configuration/environment, mode0600. Never
print or commit those secret-bearing files. Diagnostic reports there preserve both
runner failures. Keep rollback until C4 accepts the combined release. Form received
the exact target, source/env pointers, real actor setup and cleanup pattern at22:13.
No static game release, main switch or existing published-release overwrite is included.
