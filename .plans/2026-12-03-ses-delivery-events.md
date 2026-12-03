# SES delivery event wiring

Status: vendor implementation and offline validation complete; parent owns service, integration and installed proof for Bead aerobeat-web-assembly-uevo.

## Decision and next check
Use existing SES configuration set -> default EventBridge bus -> private dedicated Lambda -> service createNotify.recordEmailEvent. No public HTTP handler. Sender acceptance is not delivery. No AWS calls, credentials, deployment or emails are authorized in this lane. Commit explicit owned files on current main; parent integrates/pushes.

## Tasks
1. Implement optional sender notificationId tag and acceptance messageId; private event validation and service wiring.
2. Implement deployment source and document commands/IAM/resources. Ordinary coder 5f920ba6-190e-40e1-b76f-2f3bc3ea34f4 owns deploy script/docs; launch verified running.
3. Run focused sender/event tests, offline bundle and syntax validation; inspect and commit explicit files. Nonvisual scope; screenshots N/A. Real AWS event delivery remains parent-operated installed acceptance.

## Scope
Preserve suppression checks, unsubscribe headers and delivery flags. Validate SES source, event kind, configuration-set/sender tags, notification ID and message ID. Persist only the agreed event contract, never raw email content or contacts. Service owner supplies protected pre-send notifydelivery receipts and recordEmailEvent semantics.

## Initial state
main tracks origin/main; unrelated .tmp/ and .wt-vendor-api013-proof/ untracked and protected.

## Results
All three implementation/offline checks passed in native acceptance_tracker: ses-tracked-acceptance, ses-private-receipts (source-only), ses-private-offline-bundle (local-built). Nonvisual screenshots N/A. The live tracker is owned by this vendor coder session; the parent retains installed delivery acceptance.

- npm run test:ses: 15 passing, 0 failing.
- node scripts/run-tests.js all ses-events.test.js: 26 passing, 0 failing. Includes real createNotify + Dynamo social adapter commands with injected transport, protected pre-send receipt recording, and unknown receipt rejection. It also verifies no athlete/settings reads are needed.
- npm test: 79 passing, 0 failing; existing AWS-emulator suite skipped because local emulators were unavailable.
- bash -n ops/deploy.sh ops/deploy-ses-events.sh: pass.
- bash ops/deploy-ses-events.sh --build-only: pass. Bundle and zip created offline, syntax checked.
- Imported actual built private handler rejects a non-SES envelope before AWS initialization: pass.
- Existing deploy-style esbuild of src/lambda.js and node --check dist/lambda/index.mjs: pass against current sibling sources.
- git diff --check: pass.

Deployment/docs worker completed and reviewed its three owned files. No active workers/jobs remain. No credentials, AWS calls, deployment, email, push or Bead mutation occurred. Existing scratch directories remained untouched. Operator must deploy the matching service/vendor sources and obtain an actual SES event with a durable copyright receipt. Sender acceptance does not prove delivery; delivery means recipient mail-server acceptance, not inbox appearance or reading. Live IAM/resource behavior remains untested by design.

Parent follow-up: simplified receiver composition to social only plus a no-op athlete lookup. Removed meta settings and athlete store initialization. Narrowed the DynamoDB GetItem/PutItem grant with ForAllValues:StringEquals dynamodb:LeadingKeys=[notifydelivery]. README documents partition scope and opaque UUID tags. Re-ran all 26 event cases, shell syntax, offline receiver bundle/syntax/import check and git diff --check successfully. No AWS calls or installed IAM claim.

