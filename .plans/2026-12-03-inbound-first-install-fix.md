# Inbound first-install CLI fix

Owner: API Lead, approved C scope cp6i; parent inbound plan remains authority. No new resource or security scope.

Observed: actual deployment269 stopped in check_active with `SyntaxError: Unexpected end of JSON input` before any AWS mutation. Expected: no active receipt set means absent; a foreign set must still stop activation. Execution: describe-active-receipt-rule-set stdout -> Node JSON.parse(s) -> failure. Actual read-only reproduction returned exit0 and zero stdout bytes; a nonempty JMESPath projection showed Active:null/RuleCount:0. Root cause is AWS CLI suppressing the empty response object, not missing permission or foreign ownership. Those alternatives are contradicted by successful API exit and explicit null/zero projection.

No previous fix was attempted. Unknown: later provisioning and DNS/provider readiness; only the real retry/read-back can establish them. Minimal reproduction is a first account with no active receipt set. Verification: empty input must resolve absent, real/foreign metadata must retain existing checks, then retry approved deployment and inspect actual receiving status. Recommended smallest fix: parse s.trim() or '{}' in this one existing check, preserving all rule-order/foreign-set refusals. Shell syntax and actual first-install retry are the relevant checks.

Problem: first-install parser rejects absent configuration.
Observed symptom: Unexpected end of JSON input.
Root cause/evidence: successful CLI returned0bytes; Active:null,RuleCount:0.
Failed approaches: none.
Corrective action: default empty response to the empty object only.
Verification: shell syntax plus actual approved first-install retry/read-back.
Related file: ops/deploy-dmca-inbound.sh check_active.
Remaining uncertainty: DNS/SES verification and actual Google confirmation relay, not source pass.
