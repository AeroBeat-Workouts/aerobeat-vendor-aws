# Predeploy default recipe and daily package guard

Status: approved APPROVEDC4Dec7 19:22; checkpoint before implementation.
Owner: delegated coder; parent owns Bead creation/updates (child ledger read-only).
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
1. [in progress] Checkpoint this plan, commit and push before consequential code.
2. [pending] Implement candidate default identity check and bounded read-only today/tomorrow metadata + package GETs. Align candidate selection with deploy's actual relative imports; custom paired deployment supplies its staging service root explicitly.
3. [pending] Focused mock HTTP regressions: both dates, bad metadata/package responses, fingerprint mismatch and alternate candidate source. Source-order or isolated failure invocation proves guard precedes cloud mutations. Run read-only live guard; record failures truthfully, do not block source landing on known live P0.
4. [pending] Update small affected ops README handoff, record tests/results, commit and push only owned files.

## Acceptance and gates
Nonvisual operational change; screenshots N/A. Local subprocess + HTTP tests exercise the real guard. No deployment acceptance is claimed. Existing post-deploy check remains. No speculative new gates.

## Results
Pending implementation. Source landing is independent of pending live API repair.
