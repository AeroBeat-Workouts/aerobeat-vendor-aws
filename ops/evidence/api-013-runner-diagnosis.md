# Runner preflight diagnosis

Observed: initial invocation stopped at Secrets Manager before creating any fixture or making HTTP calls. Sanitized runner error: `secretsmanager:get-secret-value:AWSFailure`.

Expected: AWS CLI accepts JSON input from process stdin. Execution: runner subprocess -> `--cli-input-json file:///dev/stdin` -> local AWS CLI parsing -> failure before AWS request.

Minimal reproduction using only a secret identifier (not a secret value) returned exit 252: `Invalid JSON received`. The same read with ordinary CLI arguments and ARN-only output succeeded. Thus credentials/access are working; this installed CLI's stdin-file input path is not. No prior fixes were attempted. Alternate access/credential failure is contradicted by successful ARN projection. The underlying CLI stdin implementation is not investigated further because it is outside this task.

Corrective action: pass JSON directly as an in-memory subprocess argument, as existing fixture runners do. Do not write passwords or tokens to files, logs or evidence. Verify by the next actual runner invocation. No product source change.

Problem: installed runner preflight.
Observed symptom: stdin JSON parsing refused.
Root cause: local CLI stdin-file input incompatibility.
Evidence: exit 252 minimal reproduction; direct argument ARN projection succeeds.
Failed approaches: initial stdin invocation only.
Corrective action: direct JSON argument, captured output/errors.
Verification test: rerun real regression after this observed runner-only correction.
Related components: ops/e2e-api-013.py, installed AWS CLI.
Remaining uncertainty: why this CLI build rejects stdin files (out of scope).
