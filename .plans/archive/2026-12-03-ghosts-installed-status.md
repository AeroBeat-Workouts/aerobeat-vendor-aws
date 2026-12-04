# Correct the Ghosts operator's create-status expectation

Observed: first actual run job15 failed `normal-per-run-consent-create HTTP200`; real response was201. Both fresh actors, adult/Friends consent and normal friendship passed. Supported account removal and scoped cleanup completed. No private numeric bytes were uploaded before the assertion, so S3 transport is still untested.

Expected: a successful new ghost returns201, exactly as the production handler declares. The runner helper defaults to200 and the create call omitted its explicit201 expectation.

Execution: valid fresh owner POST /v1/ghosts -> createGhosts.create -> handler line670 overrides status201 -> runner api() compares to its default200 and throws. This is a harness mismatch, not a product rejection.

Root cause: ops/e2e-ghosts-installed.mjs create call uses the default success status despite the frozen HTTP contract. Evidence: actual safe HTTP result201 and explicit handler status201. Alternatives such as authorization or invalid payload are contradicted by the201 response. Private PUT/validation may still reveal a separate issue later; no claim is made yet.

Previous fixes: none. Unknown: actual S3 upload/read path, because execution stopped before it. Minimal reproduction is one valid POST with the current runner. Verification: inspect frozen handler/test contract, then rerun the same normal API flow with an exact201 expectation. Do not weaken this to any2xx or change the API.

Smallest fix: pass201 only on the new-ghost create call. Keep all scope, credentials, explicit consent, paid/current-Friend and cleanup checks unchanged. The original failed log stays in .tmp; a fresh owned run uses new IDs and exact cleanup, never old data.

Problem: installed operator mistakes successful create for failure.
Observed symptom: actual201 versus expected200.
Root cause/evidence: handler line670, runner helper default200 and omitted create override.
Failed approaches: none.
Corrective action: exact201 create expectation only.
Verification test: actual fresh two-actor Ghosts flow and its scoped cleanup.
Related files: ops/e2e-ghosts-installed.mjs; service src/api/handler.js.
Actual rerun job18 PASS:54 assertions,36 cleanup checks,915-byte synthetic numeric camera payload, genuine current-Friend paid gate/Free denial, private byte equality, unfriend/withdrawal and supported account/object erasure. No product change was needed. Existing URL/late-PUT grants retain normal one-hour lifetime; no elapsed-hour or physical gameplay claim. Evidence ops/evidence/ghosts-installed-proof-87ddd2b.json.
