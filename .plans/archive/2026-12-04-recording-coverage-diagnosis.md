# Diagnose cloud coverage rejection

Status: DIAGNOSIS COMPLETE12:17; driver-only correction implemented/offline checked12:25, independently read-only reviewed by BackendLead2 (GO/no in-scope defect). Case(a): a driver contract error is reproduced. No worker/image change. Sourcef363d97 is pushed; checkpointcf9efc8 preceded code and expanded existing self-test passed with no AWS calls/prefix rejection retained. C4's one further confirmation started12:27 and actually PASSED both views,playback and deletion; exited0. Each real model returned36001 samples/targets,7201 baseline,zero coalesced,endpoint3600,native gap0.13333333333321207,full sample_limit and4 finite metrics. This verifies the correction at the affected real model boundary; it does not reconstruct the earlier erased DTO. Full result ops/evidence/recording-cloud-full-two-view-20261204.json; independent ledger/media/no-idle readback also passed.

Exact frozen-image/fixture decode-only result:36001 selected native frames,7201 baseline,36001 burst,zero coalesced,all36001 targets,first0,last3600. Max native sample gap0.13333333333321207 makes ONLY the old gap predicate false. Full-target loop then classifies sample_limit at lastDecoded3600. No inference was run. This demonstrates both operator-contract defects without claiming recovery of the erased paid DTO's other fields. Evidence ops/evidence/recording-coverage-decode-only-20261204.json.
Owner: API6364 / Bead9bpmg. C4 approved one further full retry after a diagnosed fix, within the existing cap.

## Exact observed failure
The durable CLI exited1 with `failure.phase=two-sequential-real-models`, `errorClass=IncompleteLogicalCoverage`. The first real analyze job SUCCEEDED,1903 billed seconds,53284microUSD settled. Its raw timing and processed checks passed. Both finalizers and all cleanup jobs passed. Actual media/snapshot absence, no active ECS tasks,63980microUSD cumulative charged/0 reserved/activeNULL were independently verified. There was no second model.

## Expected behavior
Verify the full60-minute logical sampling window, not physical raw EOF or fake target counts. Preserve genuine~10fps burst/2fps baseline work, real timestamps, configured bounds and actual provider billing. A benchmark assertion must match the worker's documented native-frame semantics.

## Execution path
The real loopback API stores hits and per-view clocks. Dispatcher admits one model into the real monthly ledger. Batch executes immutable4a with service09a8/CLI7c85. Python selects fixed targets onto native decoded frames. The worker stores its private analysis DTO and prints only processed=true. The driver reads the saved DTO, calls safeCoverage, then appends the result. safeCoverage threw before the append. Finally cleanup deleted media and the snapshot normally. Thus the failing sampling values are not retained in this attempt's evidence.

## Most likely root cause and known findings
The actual first failing clause is UNKNOWN because the private DTO was deleted before its safe facts were recorded. Do not label a genuine worker coverage gap or a successful logical coverage result without evidence.

Three source findings are demonstrated:
1. Driver69–76 requires maxSampleGapSec<=0.1001, but worker take_targets consumes due targets on the first actual native frame and deduplicates. Actual timestamp gaps are not guaranteed equal to target spacing. This is an unsupported native-gap assumption.
2. Python MAX_SAMPLES36001 plus inclusive0..3600 targets can finish all36001 targets, then classify the next loop as sample_limit before checking logical cutoff. The separate driver77–78 guard would reject this full-target boundary too. This alone does not explain the observed FIRST compound assertion.
3. Driver485 validates before evidence.coverage.push, so any rejection destroys the safe diagnostic values during normal cleanup. This loss is proven, independent of the original failing field.

## Alternative hypotheses
- Native-frame quantization or concatenated fixture timestamps violates the strict gap clause. Plausible; exact-image/fixture decode-only reproduction is running.
- Full target cap classification produces sample_limit. Proven possible from source, but would normally fail the SECOND assertion, not this observed error.
- Status, clock, counts or configured limit differs from the expected DTO. Not excluded without the DTO. Source mapping and configured env agree with the intended bounds; processed=true alone is not enough to exclude these cases.
- Actual resource-prefix truncation. Not established; the model finished in1903 billed seconds, below3595 inner wall, but other prefix conditions still require facts.

## Why previous fixes are unrelated
The earlier Scheduler IAM repairs were verified through actual scheduled cleanup; they resolved AccessDenied and are not weakened. The current model really ran and settled. Host restart durability was separately corrected with an isolated no-restart user unit. Neither is evidence that coverage passed.

## Unknowns
Actual saved analysis status/reason/sampling are unavailable after unversioned cleanup. The CLI deliberately does not log private numeric DTOs. No claim that ordinary CloudWatch logs contain them. Read-only exact-image native decode/selection can isolate deterministic timestamp/count assumptions, but is not model inference or installed-product acceptance.

## Minimal reproduction
Use the exact frozen4a image and approved raw3600.166667s fixture read-only. Feed synthetic0..3600000 hits every100ms to the exact sampling functions; sequentially grab/retrieve native frames without running MediaPipe, recording only operational sampling counts/timestamps. The initial diagnostic failed because the600-mode host fixture belongs toUID1000 while the image defaults to10001. The corrected local diagnostic uses the existing file owner's UID1000, no permission/file change, network disabled. A separate malformed Docker reference attempt failed before a container ran and is not test evidence.

## Proposed verification
Compare actual decoded sample times/counts/coalesced targets to each original driver predicate. Keep this no-inference reproduction separate from paid model proof. Before any authorized paid retry, preserve a whitelisted operational projection of status/reason/sampling BEFORE assertions and report failed field names. Do not expose hits, landmarks, URLs or identifiers.

## Recommended fix
The read-only reproduction now proves the native-gap mismatch and full-cap classification. Make a driver-only correction: preserve whitelisted operational status/reason/sampling facts before validation; require this fixture's EXACT36001 samples and targets,7201 baseline,36001 burst,zero coalesced and endpoint3600 (within numeric epsilon). Report measured native max gap rather than incorrectly treating it as the requested grid. Accept sample_limit ONLY when those complete targets and last-decoded3600 prove completion; retain rejection of every prefix, wall/decode limit, missing field or incomplete target. This strengthens actual-work/target checks instead of accepting a resource prefix. No worker/image change or private DTO logging. Focused regressions must prove full native jitter/full cap accepted and each missing-target/short-end/real-resource prefix rejected.

## Debugging record
Problem: first cloud model was rejected by an operator coverage assertion.
Observed symptom: SUCCEEDED/1903s model, then IncompleteLogicalCoverage; private DTO removed by normal cleanup.
Root cause: original clause unknown; diagnostic loss proven, unsupported native-gap assumption and full-cap classification identified.
Evidence: real attempt2 JSON; exact frozen source; Lead2 read-only source analysis.
Failed approaches: unrelated Scheduler/host defects resolved separately; first local diagnostic file UID mismatch and malformed-reference command were not coverage tests.
Corrective action: no speculative code change; finish exact-image decode-only reproduction and record safe facts before future assertions.
Verification test: exact native timestamp/count selection plus focused driver regression, then one approved full paid retry.
Related components: driver safeCoverage/run; Python sampling_targets/take_targets/analyze; stored DTO lifecycle.
Remaining uncertainty: actual erased DTO fields and final full two-view result.
