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

Actual installed result: `ops/evidence/dmca-installed-proof-a157c3d.json` (143 checks, four actual correlated deliveries, all registered cleanup operations absent). These remain results of that pinned build, not a claim that the suite reran on every later release. Public policy publication is separately pinned by the website owner.

## Incoming mail and the delegated watch

The published registered-agent Gmail remains the contact. Derrick confirmed Google forwarding and created the new keyword filter there, keeping originals; the optional AeroBeat Gmail was not used. The private receiving alias is only the forwarding destination. Root MX and the registered public contact were not changed.

Actual subdomain MX/SES identity/rule and private receiver are live. Normal mail stores only opaque incomingId/receivedAt, then stops before the body action. The setup-only Google original.eml exception was disabled immediately after human confirmation: DMCA_INBOUND_SETUP_RELAY=off. Do not turn it on again unless Derrick is present and explicitly ready for another setup. A narrowly scoped Raw-send grant is required for that exception; SESv2 Raw uses ses:SendRawEmail, not the Simple-send action.

The actual Query-only profile aerobeat-inbox-readonly assumes aerobeat-dmca-reader and can Query only dmca-inbound/dmca on the social table. No Scan, mutation, mailbox or other-partition permission. For an ad-hoc metadata-only read from this repo:

```sh
AWS_PROFILE=aerobeat-inbox-readonly node ops/query-dmca-inbound.mjs
```

Coordinator43415 delegated the15-minute native poll to DMCA Lead8f8. It alerts the Coordinator with only IDs/time, then acknowledges exact local snapshot IDs only after confirmed relay or review. Do not run a competing watcher, auto-baseline unresolved notices or reset its state. Keyword matching is best-effort; Derrick also checks originals/spam. Target review remains two business days, not staffed24x7. No automatic legal decisions are introduced.

Installed proof: ops/evidence/dmca-inbound-installed-20261203.json. After relay OFF, exactly one authorized tagged test sent to the published Gambit Gmail forwarded to the private receiver; the real full DynamoDB item had only pk/sk/d and d only incomingId/receivedAt. No body/header/attachment/code was captured in evidence. Human IAM changes were verified against the complete JSON files; the agent never bypassed the initial explicit denies.
