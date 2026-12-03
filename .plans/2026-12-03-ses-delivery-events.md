# SES delivery event wiring

Status: vendor implementation and offline validation complete; parent owns service, integration and installed proof for Bead aerobeat-web-assembly-uevo.

## Decision and next check
Use existing SES configuration set -> default EventBridge bus -> private dedicated Lambda -> service createNotify.recordEmailEvent. No public HTTP handler. Sender acceptance is not delivery. No AWS calls, credentials, deployment or emails are authorized in this lane. Commit explicit owned files on current main; parent integrates/pushes.

## Tasks
1. Implement optional sender notificationId tag and acceptance messageId; private event validation and service wiring.
2. Implement deployment source and document commands/IAM/resources. Ordinary coder 5f920ba6-190e-40e1-b76f-2f3bc3ea34f4 owns deploy script/docs; launch verified running.
3. Run focused sender/event tests, offline bundle and syntax validation; inspect and commit explicit files. Nonvisual scope; screenshots N/A. Real AWS event delivery remains parent-operated installed acceptance.

## Scope
Preserve suppression checks, unsubscribe headers and delivery flags. Validate SES source, event kind, configuration-set tag, exact mail.source sender, notification ID and message ID. Persist only the agreed event contract, never raw email content or contacts. Service owner supplies protected pre-send notifydelivery receipts and recordEmailEvent semantics.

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

## First-install destination-query correction

Observed: bsgen reports an actual SES read returning {} and the deployment query exiting255 before mutations. Expected: no EventDestinations means zero matching destinations, so the script creates only its named destination. Path: SES get-configuration-set-event-destinations -> AWS CLI JMESPath filter/count -> DEST_EXISTS case. Root cause: filtering a missing list yields null, which length rejects; existing tests did not exercise first-install absence. An empty real list works, so permissions and destination-name mismatch do not explain this query-specific failure. No earlier fix addressed this null case. The actual installed state after owner deployment remains unknown.

Minimal fix/verification: coalesce EventDestinations to an empty literal array before filtering; keep exact name match and existing create/update cases. Assert the query in the existing focused suite and exercise the actual AWS CLI query offline against missing, empty, one named and unrelated destination responses. Preserve all provider/IAM guards and unrelated resources. No provider credentials or mutations are needed.

Validation: actual installed AWS CLI JMESPath evaluator used only against an unsigned loopback synthetic SES response server, with credential/config paths disabled. Old query reproduced exit255 for {}; corrected source-extracted query returned missing=0, empty=0, one named=1, unrelated=0. The existing focused deployment assertion now retains the coalesce/exact-name expression; all27 event cases pass. Both deploy scripts pass bash -n, receiver --build-only bundle/syntax passes, git diff --check passes. No real AWS request, credential use, mutation or provider-delivery claim. Scratch runner remains untracked under .tmp/check-ses-destination-query.mjs; no new framework or dependency.

Debugging record: Problem: first-install query rejects absent list. Observed symptom: owner SES read {} then exit255. Root cause: length(null). Evidence: actual owner read failure plus query source. Failed approaches: no prior null-list correction. Corrective action: empty-array coalescing before filter. Verification test: four offline destination shapes plus existing suite/shell/build. Related component: deploy-ses-events.sh destination query. Remaining uncertainty: installed deployment and delivered events.

## Sender-envelope diagnosis and bounded correction

Observed failure: offline parser reproduction with a documented-shape Delivery envelope, correct mail.source and configuration-set tag returns null without ses:from-address; adding only that tag makes it parse. No live provider failure is claimed. Expected: accept documented Delivery/Bounce/Complaint envelopes for the exact project sender without relying on an undocumented automatic tag.

Execution path: SES configuration-set destination -> EventBridge pattern -> private handler parseSesEvent -> recordEmailEvent. Both pattern and parser incorrectly require ses:from-address. The original synthetic fixture supplied this guessed tag, so the tests confirmed the assumption instead of detecting the missing real field. The leading cause is this unsupported tag dependency. Wrong sender/configuration-set or malformed event are alternative legitimate rejection causes, contradicted by the reproduction's otherwise valid fields. No previous corrective fix was attempted for this dependency.

Unknown: actual installed SES event shape and delivery. Only bsgen's approved real event can resolve that. Minimal reproduction and verification: remove only the undocumented tag from a valid synthetic event; old parser returns null. Revised tests must accept all three supported documented envelopes without it, reject wrong/missing mail.source even if the guessed tag is present, and keep existing private/configuration-set/receipt guards. Change only the parser and deploy pattern to exact detail.mail.source plus the documented configuration-set tag; rerun sender/event suites, offline bundle and shell syntax. References: https://docs.aws.amazon.com/ses/latest/dg/monitor-using-event-publishing.html and https://docs.aws.amazon.com/ses/latest/dg/monitoring-eventbridge.html .

Correction validation: parser and EventBridge rule now require the exact documented mail.source plus configuration-set tag. Representative synthetic Delivery/Bounce/Complaint fixtures omit ses:from-address and are accepted; wrong/missing mail.source is rejected, even with a matching guessed tag. A focused regression also parses the deployed rule JSON and asserts the same fields. Sender suite15/15 and event suite27/27 pass; both deploy scripts pass bash -n; receiver --build-only bundle/syntax and actual bundled invalid-envelope check pass; git diff --check passes. No provider pass, AWS action or installed delivery evidence is claimed.

Debugging record: Problem: undocumented sender-tag dependency. Observed symptom: correct-source event without tag parses as null. Root cause: pattern/parser require guessed automatic tag. Evidence: offline before/after-tag reproduction. Failed approaches: original fixture mirrored the same assumption. Corrective action: exact mail.source field. Verification test: supported envelopes without tag accepted; wrong source rejected. Related components: ses-events parser, deploy rule, focused fixtures. Remaining uncertainty: installed SES event acceptance/durable delivery.

Parent follow-up: simplified receiver composition to social only plus a no-op athlete lookup. Removed meta settings and athlete store initialization. Narrowed the DynamoDB GetItem/PutItem grant with ForAllValues:StringEquals dynamodb:LeadingKeys=[notifydelivery]. README documents partition scope and opaque UUID tags. Re-ran all 26 event cases, shell syntax, offline receiver bundle/syntax/import check and git diff --check successfully. No AWS calls or installed IAM claim.

