# Predeploy default recipe and daily package guard

Status: complete APPROVEDC4Dec7 19:22. Plan checkpoint 0c6390d and implementation ebbcaea committed/pushed on main; final documentation records that outcome.
Owner:6364; parent Bead7t3df CLOSED after implementation/tests and exact Backend2 handoff. Custom deployment remains Backend2-owned; the latest paired-root run's502 is retained below, not relabeled a pass. Child ledger stayed read-only.
Branch: existing main. Foreign untracked .tmp/ and .wt-vendor-api013-proof/ remain untouched.

## Current decision and next check
Implement a small read-only guard before any deploy/cloud mutation in ops/deploy.sh.
Next check: candidate default generator fingerprint must match the December 1 catalog fixture, then today's and tomorrow's scheduled daily songs must pass metadata lookup AND actual package GET.
No deployment, API/environment/ZIP writes, generation, cache changes, backfill implementation, framework, dashboard or backups.

## Diagnosis
Observed failure supplied by owner: paired deployed normalizeRecipe defaulted musicalAnalysisVersion to 1.0.0 and hid legacy catalog keys. Canonical source currently defaults absent analysis to null. Owner's actual Lambda ZIP proof, not raw-song corruption, identifies the deployed-source mismatch.
Execution: ordinary GET -> recipeFromQuery({}) -> pipeline version selection -> normalizeRecipe -> generatorFingerprint -> cache lookup. An implicit analysis version changes the hash and produces misses without changing stored song bytes.
Evidence: service src/domain/identity.js lines 116-121 and 160-178; canonical identity.test.js legacy-object regression; vendor ops/chart-sweep-2026-12-01-rows.json first row pins generatorFingerprint ae4c76432d1613a7e10a671be4e0b86adb64601d709f2530dc08e704cb732080, bsgen 1.5.3 and weights 9616d0e03c4e370e68a45b9d247322a814e54dc9d121a448c67b0dc7198f235c.
Alternative: missing package blobs can also break GET despite metadata hits; hence actual package GET is required. Neither check proves raw-song corruption. No previous fixes attempted in this lane. Unknown: exact Backend2 staging path and whether live repair has landed; expose explicit candidate source and report live failures without bypass.
Minimal reproduction/verification: candidate with implicit analysis 1.0.0 fails fingerprint before HTTP; correct candidate with metadata success/package 404 fails before any deployment step.
Recommended fix: standalone reusable guard taking actual candidate service root, plus deploy wiring using the same service root as its bundle. Retain existing broader post-deploy guard; it currently checks only metadata and is not a substitute.

## Tasks
1. [complete] Checkpoint plan committed and pushed as 0c6390d before consequential code.
2. [complete] Implemented ops/guard-predeploy-daily.mjs with required explicit service root, fixture-derived identity, bounded GETs and fail-closed response validation. ops/deploy.sh selects the exact sibling its bundle imports; custom paired deployment supplies its staging service root explicitly.
3. [complete] Focused mock HTTP regressions and read-only live check passed; results below. Source-order regression proves placement before cloud commands, provisioning and ZIP/build steps.
4. [complete] Updated README paired-deploy handoff and recorded results. Implementation ebbcaea committed and pushed; branch main matched origin/main with only the two pre-existing untracked paths remaining.

## Acceptance and gates
Nonvisual operational change; screenshots N/A. Local subprocess + HTTP tests exercise the real guard. No deployment acceptance is claimed. Existing post-deploy check remains. No speculative new gates.

## Results
- `node scripts/run-tests.js all predeploy-daily-guard.test.js`: 19 passing, 0 failing. Real local HTTP and CLI test default identity, alternate bad paired source, today/tomorrow metadata AND package GETs, missing day, cache miss, non-2xx/404, invalid JSON/hash/body, and guard source order before all cloud/build commands.
- `npm test`: 126 passing, 0 failing; existing AWS-emulator contract cases explicitly skipped because emulators are unavailable.
- `bash -n ops/deploy.sh`, `node --check ops/guard-predeploy-daily.mjs`, and `git diff --check`: pass.
- Real read-only guard, Dec 7 about 19:35 ET: `AWS_PROFILE=aerobeat node ops/guard-predeploy-daily.mjs --service-source ../aerobeat-bsgen-service` exits 0. Default fingerprint exactly matches fixture. Daily IDs 2026-12-07 and 2026-12-08: all 8 distinct songs pass metadata + downloaded/parsed package GET (15c6, 2c785, 11b49, 1a0b8, 5270, 2e9e, 26f6, 4a2a). Do not infer a deployment or global API repair from this bounded live observation.
- Latest exact-paired-root result, reported by Parent Dec7 19:49 for its 19:45 read-only run against `/home/derrick/.dsh/projects/aerobeat/.paired-014-recordings-service`: candidate default fingerprint matched `ae4c76432d1613a7e10a671be4e0b86adb64601d709f2530dc08e704cb732080`; 15c6 and 2c785 passed metadata + package GET; 11b49 metadata returned HTTP 502, so guard correctly exited 1. This is NOT a full paired-root pass. Earlier canonical 8-song pass and local 19/126 test results remain their historical evidence. Backend2 was notified; a concurrent code-only deployment/API transient is a possibility, not an established cause. No checker defect established and no code change, retry or bypass authorized. Stop after this result-only update; no cloud writes.
- Earlier probes: no-profile invocation failed credential loading. First profile-selected development run rejected a healthy package because an unnecessary checksum check compared decompressed response bytes against a stored-gzip hash. Inspection of service generate.js (323 and 603-607) established the cause; that incorrect added comparison was removed, not bypassed. Final guard validates successful GET, JSON and converted-package shape; it does not claim a raw-blob checksum audit.
- No deployment, cloud mutation, environment/ZIP writes, generation, cache changes or backfill implementation. Only own temporary local test fixtures were created/removed.
- Observed avoidable complexity: the discarded gzip-vs-response checksum check was unnecessary and wrong for this API contract. No additional framework, dashboard, backup or bundler abstraction added. Existing metadata-only postdeploy guard retained, accurately documented.

## Backend2 handoff / exact reusable command
From any working directory, set SERVICE_SOURCE to the actual staged/resolver-selected service root (not canonical main unless that is truly the build input), then run:

```sh
AWS_PROFILE=aerobeat node /home/derrick/.dsh/projects/aerobeat/aerobeat-vendor-aws/ops/guard-predeploy-daily.mjs --service-source "$SERVICE_SOURCE"
```

Use the candidate Lambda's same STABLE_VERSION/STABLE_WEIGHTS if nondefault. Run immediately before the separately approved paired deploy; require exit 0 with `&&` or `set -e`. Parent supplied Backend2 default repair 225118b on Dec7 at 19:43; read-only git inspection confirms its subject is `fix: preserve legacy cached map identity when analysis is omitted`. Its deployment remains Backend2's responsibility; no deployment is claimed here. Parent subsequently supplied the exact root below. Candidate service source, including src/api/handler.js, must come from the actual paired build selection. A current live failure must be reported and repaired by its owner, not bypassed; source landing does not depend on live repair.

### Final exact-root handoff (Dec7 19:47 ET)
Parent supplied `/home/derrick/.dsh/projects/aerobeat/.paired-014-recordings-service`, repair `225118bbda7f92edfb7e3dcfa491f2fd9a1d19cb`, bsgen 1.5.3, pinned weights and converter `web-content-authoring@0.1.0+src.105a65b55f8c`, with omitted analysis remaining null. Read-only inspection found that root detached at `1843f5f6fe1b3eb9a7847c28e71c2bd546966c2b` with dirty handler, picks/worker-usage tests, README and hotfix plan plus untracked guest-intake docs/node_modules. This is a moving intake, not a stable candidate pin. Per parent's explicit instruction, no exact-root guard acceptance is claimed; Backend2 must run the following once intake is clean/pinned, immediately before deployment, and require exit 0:

```sh
AWS_PROFILE=aerobeat STABLE_VERSION=1.5.3 STABLE_WEIGHTS=9616d0e03c4e370e68a45b9d247322a814e54dc9d121a448c67b0dc7198f235c node /home/derrick/.dsh/projects/aerobeat/aerobeat-vendor-aws/ops/guard-predeploy-daily.mjs --service-source /home/derrick/.dsh/projects/aerobeat/.paired-014-recordings-service
```

The earlier canonical-source live pass is not exact-root acceptance. No analysis override or converter/environment mutation is performed. Parent owns `.plans/2026-12-07-automatic-backfill-proposal.md`; it was never staged or edited by this lane. Stop after this scoped documentation handoff; no deployment or further implementation.

## Resume / ownership
Implementation and validation complete. Parent owns Bead creation/updates and any separate automatic-backfill proposal. Child ledger is read-only. Final source commit includes only this plan, README.md, ops/deploy.sh, ops/guard-predeploy-daily.mjs and test/predeploy-daily-guard.test.js. Foreign .tmp/ and .wt-vendor-api013-proof/ remain untracked and untouched. Plan retained at explicitly requested path for parent handoff.
