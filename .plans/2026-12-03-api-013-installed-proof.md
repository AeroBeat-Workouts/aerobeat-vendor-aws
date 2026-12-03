# API-013 installed API proof

Status: completed installed QA; parent review pending. Owner: delegated installedQA worker.

## Current action
Create and run `ops/e2e-api-013.py` once against the deployed API (service 39d501b, vendor code 734a6bc; worktree baseline 86c2080). Parent owns final review and acceptance. No product source edits or deployment.

## Scope and steps
1. Inspect README, existing disposable Cognito fixtures and deployed contracts (complete).
2. Add a small Python regression runner using existing AWS CLI / urllib conventions; run genuine HTTP with fresh owned free and paid athletes.
3. Exercise birthday privacy/calendar/omission/teen/under-13 rules; Fixed difficulty paid gate, rating invariance and activity retention, free/spoof/downgrade refusal before writes, Automatic and legacy compatibility.
4. Remove accounts through under-13 removal and clean only remaining owned DynamoDB rows. Verify absence, record secret-free evidence, commit explicit files and push only `review/api-013-installed-proof`.

## Boundaries
Only sanctioned dev client 7nrgqs49odsj1g0lf8n9h0m5rr and USER_PASSWORD_AUTH; SUPPRESS and email_verified. Passwords, secret values and tokens remain in process memory. Paid status comes from authenticated admin tier endpoint and is verified by GET /v1/me. No raw tier writes, client changes, shared identities, global settings, dispatch, email/SMS, generation, public notices, deployment or publishing. Source 39d501b remains unchanged.

## Evidence and documentation
Secret-free results go in `ops/evidence/api-013-installed-proof.json`. Screenshots N/A: HTTP/data boundary only. Parent owns the acceptance matrix. No Beads ledger exists in this vendor repository; assignment is API-013. Runner and this plan document usage/results; no unrelated README change is needed.

## Results

`AWS_PROFILE=aerobeat python3 ops/e2e-api-013.py` completed at 08:44 ET on 2026-12-03: **73 assertions passed, 0 failed**, including HTTP status assertions, state comparisons and cleanup. This is genuine installed HTTP plus consistent reads of owned DynamoDB rows, not mocks. The build references above are the Coordinator-supplied live deployment identity; this runner does not independently attest the deployment artifact.

The first invocation failed before fixtures/HTTP because the installed AWS CLI rejected stdin-file JSON. Only this observed runner defect was corrected; the subsequent single real API regression passed. See `ops/evidence/api-013-runner-diagnosis.md`. Syntax parsing also passed. No product defects were observed or product code edited.

- Both fresh Cognito accounts used SUPPRESS, verified-email attributes and USER_PASSWORD_AUTH on the sanctioned dev client. GET /v1/me returned free for both initially. Existing authenticated admin tier API returned 200; the paid fixture then returned paid with the same JWT. The independent free fixture stayed free. Downgrade returned 200 and the next /me returned free with that same JWT.
- Birthday writes and self reads returned 200; initial/cleared birthday was null, leap-day read was exactly month/day, invalid Gregorian dates and explicit null/string/zero day returned 400 without stored-profile changes. Same-month omission retained the date; changed-month omission cleared it. Teen locks remained effective (override 400). Submitted birth years were absent from owned social rows.
- Automatic seed and paid Fixed activity returned 201. Fixed retained one event with normal duration/hits/punches/calories/score fields and no adaptive rating evidence. The entire stored adaptive record and public rating view (R, sigma, sections, play weights, blended score, timestamps) remained equal. Free Fixed, free body-spoof and downgraded Fixed returned 403 with activity/rating snapshots unchanged. Free Automatic object, legacy string and omitted difficulty each returned 201.
- Cleanup exercised the existing under-13 account-removal route for both fixtures (200, under13, removed true). Athlete/email/identity records and Cognito users were verified absent. Scoped remainder cleanup removed **5 activity rows, 4 social rows and 2 rating/meta rows**. Consistent reads/scoped scans verified zero remaining owned activity/social/meta rows. No leftovers were observed.

Evidence is secret-free; no tokens, passwords, secret values, shared identities, settings or app clients were persisted/changed. No email/SMS, public notice, chart generation, deployment or publication occurred. Canonical vendor and service remain untouched (their pre-existing untracked `.tmp/` directories were preserved).

## Delivery
Explicit runner, JSON evidence, diagnosis and this plan are committed together on `review/api-013-installed-proof`. Parent owns final review and API-proof acceptance. No source-only result is substituted for this actual run.
