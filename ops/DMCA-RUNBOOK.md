# DMCA operations

## Live procedure

The registered designated agent is Derrick Barra. Review received web notices through the protected `GET /v1/admin/dmca/review-queue`; record review using the existing protected notice actions. The approved target is two business days, not continuous staffing. Receiving a notice does not automatically reject it, remove content or confirm infringement.

Only human-confirmed infringements count toward three confirmed strikes in365 days. Account/service termination and reinstatement require separate protected account decisions. Termination denies the old bearer access to service while retaining data and billing-management access. A successful counter-notice put-back does not itself reinstate the account.

Removal quarantines inaccessible copies and deletes active objects, revoking old presigned audio URLs. A full valid counter-notice permits same-content put-back in the10–14 US-business-day window unless court action or another hold applies. Use the protected exact per-notice `POST /v1/admin/dmca/notices/:id/restore` for an individual case. Do not use global run/nightly as a test shortcut.

## Ongoing copyright email is enabled

After the owned installed proof passed, the Coordinator authorized these settings:

- `notify.dmca.email.enabled`: true
- `notify.dmca.email.deliveryEventsReady`: true
- `notify.email.enabled`: false
- `notify.sms.enabled`: false

The change used supported admin settings PUT and read-back verified every other setting unchanged. It did not invoke a dispatcher or drain old mail. Only typed copyright notice/counter-notice messages can use the DMCA-only path. Old untagged transactional mail and ordinary social/termination/reinstatement email remain held while generic email is off; do not bulk-enable or drain them to clear a backlog.

The existing `aerobeat-nightly` rule invokes main Lambda `{job:"nightly"}`; it processes due DMCA cases and notification delivery, as well as referrals. It is a production scheduled operation, not an owned-test command. SES configuration `aerobeat-notifications` publishes Delivery/Bounce/Complaint to the private `aerobeat-ses-events` Lambda. This receiver may access only the social table's `notifydelivery` partition. It has no public Function URL. Send acceptance is not delivery; check the correlated provider Delivery event. Delivery means recipient-server acceptance, not proof a person read it. Suppression and other existing transport safeguards remain enabled.

## Test and evidence boundaries

`ops/e2e-dmca-installed.mjs --run-owned` creates fresh suppressed synthetic identities/content and uses SES success-simulator recipients only. It never invokes global restore or creates a Stripe subscription/model job. Exact registered fixtures are cleaned and absence checked. It uses an explicitly synthetic historical counter receipt for due-window coverage; it does not claim ten production days elapsed.

The sender test uses the matching-source dispatcher on Pico against real owned AWS queue entries, SES and the deployed private receiver. It is not evidence that the main Lambda transmitted those test messages. Never log/store rendered postal footers, tokens, passwords, signed URLs, recipient contacts or message bodies in source/results/screenshots. Source credentials stay on Pico; do not transfer them to browsers or Sparks.

Actual installed result: `ops/evidence/dmca-installed-proof-a157c3d.json` (143 checks, four actual correlated deliveries, all registered cleanup operations absent). Separate incoming-mail/watchdog setup is owned by the approved inbound plan and is not implied complete by these four checks. Public policy publication is separately pinned by the website owner.
