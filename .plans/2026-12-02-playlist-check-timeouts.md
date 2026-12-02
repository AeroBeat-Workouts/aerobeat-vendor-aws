# Playlist check timeout recovery

## Live result — 2026-12-02 14:23 ET

Deployed service5b268a1/vendor7e149b9, worker template53. Three consecutive authenticated Dec19 checks passed with complete HTTP200 reports in3.40s,2.20s,2.00s (`ops/e2e-playlist-check-budget.py`). Package guard100/100 passed after approved Dec26/Jan1 scheduling. Reviewer independently ran normal approve.sh at14:22: fresh check passed, approval200, derrick_pending200; no bypass. Earlier post-deploy audio-probe failure correctly returned a failed report, not a crash. External outages can still fail checks; a failed report never permits approval. Source214/214; local vendor14 passed, emulator half unavailable. Timeout recovery complete; sending/SES remains a separate friends Lead lane.

Approved existing API recovery scope. Owner: bsgen Lead. Implementation Bead: aerobeat-web-assembly-bh9b (assembly ledger). Status: bounded source fix validated and committed; parent review/deployment/live checks next. Parent owns deployment and repeated live Dec19 checks; no deployment by coder.

## Second slice: bounded transient retries (approved)

Owner: coder, assembly Bead aerobeat-web-assembly-klg5. Status: source implemented and validated; parent owns deployment/live repetition.

Observed after first deployment: guard 95/96 with map27306 provider502; two Dec19 checks returned complete HTTP200 in9s but failed different chart lookups (6b55, then6d96). Independent6b55 later returned HTTP200 in1.56s. The first fix prevents the29s crash, but one8s attempt cannot recover transient upstream failures. A persistent missing chart is contradicted by later recovery. Exact slow upstream step remains unknown.

Approved correction: retain8s per fetch, allow2 attempts, add optional20s overall resolve deadline shared across metadata, archive, body reads and backoff. Workers keep existing defaults and no overall deadline. No digest/cache/gate changes. Verify transient recovery and total deadline across retries, then full relevant suites and bundle; parent runs3 live checks and guard. No deployment by coder.

Second-slice results: service `npm run check` passed214/214 plus seam/taxonomy checks. New real local HTTP tests recover a metadata503 and archive-body timeout, enforce a shared deadline across metadata retry/backoff and archive body, and interrupt retry sleep at the deadline. Previous explicit failed-report and blocked-submission checks still pass. Vendor `npm test`:14 local contracts passed; AWS emulator half unavailable/skipped, not passed (old containers absent). Lambda Node22 ESM esbuild bundle passed. Both repos pass `git diff --check`. READMEs updated; no deploy or parent E2E script changes. Service commit `5b268a130be74ac43c660a11de48665a527f2697` pushed to main. Next: parent deploys, runs3 Dec19 checks and scheduled-package guard; upstream failures remain failed reports.

## Implementation and acceptance (first slice)

- API selects BeatSaver 8s/1 attempt per metadata/archive request; workers keep 30s/3 defaults.
- Response bodies are consumed inside each request attempt and native fetch deadline; SHA-256 still covers the complete archive. No cache identity or gate changes.
- Song lookups run concurrently; rows are emitted in playlist order. Lookup exceptions fail chart readiness explicitly and other checks continue.
- Regression checks: local HTTP stalls before headers, during metadata body, and during archive body; provider retries/body errors/digest; deterministic concurrency/order; POST check returns a failed report and refuses submission.
- Documentation: service and vendor READMEs explain budgets and failure behavior.
- Screenshot: N/A, API-only behavior. Local source/bundle proof is not deployed acceptance.
- Validation: service `npm run check` passed (211 cases, including native TimeoutError wrapping, plus seam/taxonomy checks); vendor `npm test` passed 14 local contracts, with AWS emulator checks explicitly skipped because emulators were unavailable. Lambda esbuild bundle with Node 22 target passed after the final provider edit. Both repos passed `git diff --check`.
- Service commit: `bd354bf01c72e2e0d1bc773a468c8b5b69a84fe3`, pushed to main. Vendor commit contains API wiring, README and this diagnosis/implementation record.
- Next acceptance: parent reviews/deploys and repeats authenticated Dec19/check against production. Require complete reports within the Lambda deadline; any lookup timeout must remain failed, not approval-ready. No live claim is made by these local tests.

## Exact observed failure
Reviewer POST daily-2026-12-19/check intermittently returns HTTP500 with {message: Internal Server Error}. Reproduced success once in6.59s, then Reviewer reproduced failure again. Lambda REPORT logs show repeated Status: timeout at exactly29000ms. Earlier map11d65 package also failed at29.19s and independently recovered.

## Expected behavior
Return a complete mechanical report or a structured provider failure inside the HTTP budget. Never bypass a failed check to approve.

## Execution path
POST check -> handler checkPlaylist -> sequential loop over4 songs -> each lookupChart -> pipeline.lookup -> BeatSaverProvider.resolve -> metadata GET AND full archive GET/hash -> fetch/get retries3 at30s each. songInfo separately probes metadata/CDN with4s timeouts. Lambda deadline29s.

## Most likely root cause
Provider's single30s timeout already exceeds Lambda29s deadline, and sequential song processing multiplies work. External CDN variance produces success or hard Lambda termination. Proven budget mismatch; exact slow upstream request in each historical timeout unknown (no per-step tracing).

## Alternatives
Payload size is less likely: check report is small and failures occur at exact deadline. Persistent bad chart contradicted by passing report. Authentication contradicted by successful same credentials and non-auth timeout logs.

## Previous fixes
No fix yet. Retrying recovered once but did not eliminate root budget mismatch.

## Unknowns and minimal reproduction
Repeated authenticated Dec19/check, preserving checks, captures intermittent500. Need controlled slow-provider regression to confirm bounded failure and parallel elapsed time. Do not infer missing charts or authorize on timeout.

## Proposed verification / smallest fix
Bound API-only provider work below deadline (worker keeps long download retry budget), run independent song checks concurrently preserving deterministic result order, and convert lookup failure into an explicit failed mechanical row. Keep every existing chart/audio/sanity gate and source digest verification. Add focused slow/error provider regression plus full suite. Deploy then repeated live Dec19 checks, notify Reviewer only when healthy.

## Debugging record
Problem: intermittent package/check500.
Observed symptom: Lambda29s timeout.
Root cause: request work budget exceeds Lambda deadline.
Evidence: REPORT Status timeout; provider30s x3;4-song sequential loop; full archive hash on lookup.
Failed approaches: a retry recovered transiently, not a fix.
Corrective action: bound API-only fetch/retries and parallelize independent song checks.
Verification test: controlled slow/error path, repeated live check.
Related components: provider/beatsaver.js, playlist-check.js, vendor Lambda provider config.
Remaining uncertainty: upstream latency distribution, exact historical slow request.
