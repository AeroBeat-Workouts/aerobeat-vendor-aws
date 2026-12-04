# Fix the installed Google setup relay send permission

Owner API Lead, approved C/cp6i scope. Observed: actual SES metadata receipt18:21:38, SNS publication/delivery counters positive, relay Lambda three redacted errors; Gmail original.eml absent. Expected: narrowly authenticated Google setup message reaches fixed registered-agent Gmail, in memory only. Execution: SES metadata Lambda -> private SNS -> relay Lambda -> suppression lookup -> SESv2 SendEmail with Content.Raw. Source relay sends Raw; deployed role grants only ses:SendEmail. AWS SESv2 authorizes Raw as ses:SendRawEmail. Read-only IAM simulation confirms GetSuppressedDestination allowed, so no suppression-boundary change is needed.

Leading cause: missing raw-send permission in this dedicated role, not MX/SES/SNS/authentication. Alternative content/provider rejection remains possible until the actual resend; do not claim delivery from simulation. No previous fix was attempted. Existing errors are deliberately redacted, so the original provider error text is unavailable and must not be exposed.

Minimal reproduction: actual setup transport with the deployed Simple-only role. Proposed verification: simulate Raw with the actual sender/recipient context before/after replacing the action, then one human Google Resend and actual Gmail receipt. Smallest fix: replace this role's Simple-send action with Raw-send only; retain exact sender, exact recipient, configuration-set resources, suppression lookup, permission boundary and setup flag. Fix the deploy source too so redeployment cannot revert it. No agent policy edits, different principal, disabled guard or body/code logging.

Problem: installed setup relay cannot use its declared Raw transport.
Observed symptom: downstream relay errors, no confirmation attachment.
Root cause/evidence: code Content.Raw versus IAM ses:SendEmail; AWS action mapping; suppression simulation allowed.
Failed approaches: none; no blind resend.
Corrective action: Raw-only grant on owned receiver role and deployment source.
Verification: IAM simulation, shell syntax, one actual Google resend/receipt; relay off after human confirmation.
Actual result: owned role changed to Raw-only with all sender/recipient/configuration/boundary conditions preserved; IAM simulation allowed, missing context0. Source shell syntax and105 existing cases plus the new real-deployment-policy regression passed (AWS emulators skipped). One human Google Resend succeeded: original.eml reached Gmail and Derrick manually confirmed forwarding18:48. Setup flag OFF18:49, Active/Successful readback. No content/provider hypothesis remains open for that successful setup message. Ordinary forwarded-fixture/filter test is separate; do not treat setup-body receipt as normal-mail coverage.
