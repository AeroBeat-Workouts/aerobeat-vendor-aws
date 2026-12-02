# Friends slice 6 — SES email and real SMS screens

Status: implementation and first public UI proof passed; held-OFF backend deployment approved for about15:40 ET December2,2026. Revised email appearance awaits Derrick. Carrier-link follow-up is approved and in progress.
Owner: Friends Lead session-ce35fc1e-a1ed-4f9f-a4e3-7aca101cac2f.
Coordinator: session-43415b9f-d800-4133-977e-393b093a76a8.
Bead: da54-va4. Parent: aerobeat-web-assembly/.plans/2026-12-01-friends-design.md, slice6.

## Boundaries

- Live `notify.email.enabled` and `notify.sms.enabled` stay OFF until Derrick approves. Provider sending readiness is not product enablement.
- The supplied complete postal address exists only in live `notify.postalAddress`. Never put its value or a rendered real message body into Git, plans, fixtures, screenshots or logs.
- Only the explicitly authorized Gmail inbox may receive a test. Use an owned synthetic athlete and exact queue keys, never another athlete's pending mail or identity indexes. Test enablement is instance-only.
- SMS sending is not implemented. Retain adult-only explicit consent, quiet hours, caps and STOP rules.
- Preserve unrelated work, including ops/e2e-playlist-check-budget.py. Coordinate deployment with bsgen and Release Lead.

## Milestones

1. Complete: SES domain, DKIM and MAIL FROM verified; production sending available; account suppression BOUNCE+COMPLAINT.
2. Complete: SESv2 adapter, Lambda injection and least-scope sender/configuration-set IAM changes; bounce/complaint preflight fails closed. Known permanent suppression drops queued mail; transient errors retain it.
3. Complete: postal setting privately stored and both product flags explicitly false. Source dispatcher renders branded HTML plus plain text; legally required notices retain complete text.
4. Complete:13/13 adapter tests,225/225 complete service suite, actual Lambda bundle. Real DynamoDB queue → source dispatcher → SES acceptance → deployed signed POST unsubscribe200. Owned rows cleaned; unrelated queued rows read0.
5. In progress: push coherent source/docs and run approved held-OFF deployment; verify deployed version, health and existing release guard. Do not send another test without fresh approval.
6. Pending: Derrick confirms revised mailbox arrival/appearance. No real-athlete enablement before that decision.
7. In progress: add approved Terms/Privacy links to SMS consent, publish and repeat affected actual public proof/captures; preserve sending OFF.

## Confirmed SES403 diagnosis

The domain's implicit `my-first-configuration-set` fell outside the existing agent policy's allowed AeroBeat configuration-set namespace. Domain/account/inbox verification, suppression reads and secret reads passed; the identity had no resource policy. Missing tags were not the cause.

Correction: explicitly select project-owned `aerobeat-notifications`, with BOUNCE+COMPLAINT suppression, and allow that exact configuration set in the Lambda sender policy. Leave the human's wizard default untouched. No own-user policy mutation or permission widening was made.

The corrected real queued check passed. First plain test MessageId010001a2384b5099-f3f361d3-89a5-4c18-b96e-911f63d902b8-000000; Derrick confirmed arrival and From address. He requested branding rather than accepting that appearance.

Revised HTML+plain test accepted once at15:22, MessageId010001a2386c8b3d-2ef8e82f-b110-4c52-b003-ba0dfb86e673-000000. It has an AeroBeat wordmark, blue/aqua treatment, one Open AeroBeat button, labelled Unsubscribe, short friendly copy and small grey mailing footer. No remote images/tracking or visible raw URLs. Visual preview used a synthetic address only. Actual postal details remained in memory. Appearance approval remains pending.

## Actual UI results and next approved delta

Source6c489e4 and screenshot/transport13835bf are pushed on friends-ui. Local real SMS flow27/27 passed; three SMS image comparisons0.00%, Account0.01%. The first attempt had one isolated503 console error after all functional assertions passed. Sanitized resource-location diagnostics were added; repeat passed without weakening the page-error gate.

Published963ad1d, exact integration-DFFb80pa.js: SMS27/27 and birthday/rights27/27 passed, no page errors. Strict1280×720 comparisons were0.00% for three SMS states and below1.7% for birthday/rights states. Actual published consent/code captures were visually inspected and delivered to bsgen. Real start returned sent:false; no confirmation bypass or SMS delivery. Owned Cognito/athlete/social fixture rows were cleaned. Spark-a CPU assignment was stopped/cleaned and returned at15:30.

The approved follow-up adds Terms and Privacy Policy links directly below consent. Exact live paths /legal/terms/ and /legal/privacy/ both return200 without redirect. A conservative content check did not find the explicit mobile/SMS opt-in marketing-nonsharing clause; docs gardener session-3dcba385-b2c1-43e4-b95b-ed399fffd16b was asked to inspect/add the approved statement. UI coder795188f4-76c1-492c-aee4-2b7e0b6b69f9 owns the small link delta. New CPU-only8GiB spark-a window15:45–16:15 is explicitly granted by Spark Center; new published captures are required after the link change.

The full assembly gate has known unrelated content-authoring provenance drift; focused UI tests11/11, import/JSDoc checks and actual integration build passed. No gate or pin was weakened. Candidate screenshots are regression references, not Derrick-approved design baselines.

## Acceptance and continuation

The live acceptance matrix belongs to Friends Lead session-ce35fc1e-a1ed-4f9f-a4e3-7aca101cac2f. Preserve the nine birthday/rights keys; update them with exact published evidence, then add SES and SMS states with honest source/local-built/installed levels. Do not duplicate its live percentages here.

Next: commit/push sender code, deploy heldOFF in the approved slot and run the release guard. Then validate the small legal-link delta locally and on the published build within the new Spark window, recapture carrier screenshots, update Beads/native acceptance and report. Birthday month/day server work is0.1.3 and held; do not overlap this backend bundle.
