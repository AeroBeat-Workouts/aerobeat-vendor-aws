# Friends slice6 — SES email and real SMS screens

Status: final cosmetic renderer3af17e0 is installed heldOFF after Release Lead cleared the API-gate dependency at16:47 ET, December2. Email design is approved; no further resend. Published review3f2cd84 has actual SMS, signup and core-social proof. Friend privacy controls remain a required public-launch gap.
Owner: Friends Lead session-ce35fc1e-a1ed-4f9f-a4e3-7aca101cac2f.
Coordinator: session-43415b9f-d800-4133-977e-393b093a76a8.
Beads: da54-va4 sender; da54-mtg core QA; da54-e3y missing privacy controls.

## Boundaries

- Email staysOFF until privacy controls ship and Friends is confirmed live. Report to Coordinator before any flag flip. SMS staysOFF; provider readiness is not product enablement.
- The real postal address lives only in `notify.postalAddress` and in-memory rendering. Never copy its value or the rendered real message into Git, plans, fixtures, screenshots or logs. Synthetic-address previews only.
- The final authorized test was sent exactly once at16:30 to the approved inbox. No further resend for wording or deployment. Tests use owned synthetic athletes and exact queue keys, never another athlete's mail or identity indexes.
- Preserve adult consent, quiet hours, caps, STOP, suppression, scheduled-package guards and unrelated work. Coordinate backend deployments with bsgen and Release Lead. Birthday/fixed-difficulty0.1.3 remain held.

## Delivered code and actual email test

SES domain/DKIM/MAIL FROM and production access are verified. The adapter uses explicit `aerobeat-notifications`, BOUNCE+COMPLAINT suppression and preflight checks. Permanent suppression drops a row; transient/provider failures retain it. The initial403 was the implicit human wizard configuration outside the existing allowed namespace; selecting the project configuration fixed it without own-user policy changes.

Service77adcdc made the entire AeroBeat wordmark #1E5BD6 and the footer two address-content lines: “AeroBeat by Gambit Games LLC”, then the complete address without repeated company/summary. Plain text retains the same content. Full service228/228 and SES13/13 pass. Source3af17e0 adds Derrick's16:41 approved “move”→“workout” email-only wording; SMS is unchanged and the full suite remains228/228.

The final real DynamoDB queue→source77 dispatcher→SES test passed at16:30. Exactly1 accepted, MessageId010001a238aa7d14-4b86c898-9900-4cbf-b8f2-004966002b92-000000. Pre-send Boolean assertions checked both fixes without logging postal content. Deployed signed POST unsubscribe returned200 and persisted opt-outs; owned cleanup passed, unrelated queue reads0, both global flagsOFF. Receipt: `.tmp/ses-email-final-e2e.json`. This is source-dispatcher/real AWS acceptance, **not a Lambda send**; it precedes the later Release hold. Derrick approved design at16:41 and explicitly requested no new resend for the wording change.

## Installed baseline and deployment coordination

The15:40 heldOFF deployment installed service4456f95/vendor734a6bc, Lambda revision8f0549dc-d740-4fe2-93f8-5f5e5223c6bf, SHA256nA/Q1425RPrEkjWyTbGAWvEqkWD8NKTecx4wry3L05c=, LastModified20:40:43Z, Active/Successful. Existing guard124/124 and public daily200 passed, both flagsfalse.

A new deploy started just before the16:33 Release/Coordinator hold. It was stopped at tables bootstrap before Lambda update; exact configuration readback confirmed the unchanged15:40 baseline. Release cleared the dependency at16:47 for the already-approved cosmetic scope only. Final3af17e0 (77adcdc plus the approved wording) deployment started16:48 with the existing guard and no flag changes. Completed exit0. Final local ZIP exactly matches Lambda SHA256bjhHR/tPpOmcg2qY6jySLA9Elo4D5PgjaWcy24Wb7/E=, revision1d18de7e-6419-4c08-b88f-a8e4f7e3ee04, LastModified21:48:34Z, Active/Successful, nodejs22.x/arm64. Built entry contains the final workout copy, single-blue wordmark and new company footer. Existing guard136/136, public dailyHTTP200, configuration BOUNCE+COMPLAINT, consistent flagsfalse/false without reading postal. Exact new baseline was reported to Release and Coordinator before API reruns. No test send during deployment. Log: `.tmp/ses-final-deploy-after-clear-20261202.log`.

## Published UI proof and known privacy gap

Public review3f2cd84, bundle integration-B1XsFaTu.js, test79a3d48: SMS30/30, birthday/rights27/27, core Friends18/18; no page errors. Terms/Privacy popups use the exact live legal pages without consenting or submitting. Real SMS start returns sent:false; code is editable and no confirmation bypass or delivery occurs. Three SMS comparisons0.00%; birthday/rights below1.7%. Current carrier screenshots were inspected and delivered to bsgen. Website198e13a explicitly excludes marketing sharing/sale of mobile numbers and SMS opt-in data.

Core social proof uses real API B→A request, UI acceptance/reaction, real API synthetic activity/feed, keypad/Home/playlist progress and navigation. It does not prove physical gameplay or sharing controls. Five full strict comparisons are at most1.50%; the existing160x90 progress crop is1.41%. The wrapper initially exited1 only because owned rights/referral keys were absent from its cleanup allowlist. Cleanup-only recovery deleted/verified all owned partitions, activity, canonical/identity/email rows, four handle/code indexes and scoped counters; no product rerun, foreign partitions, queues, totals or settings changes. Evidence: UI `.tmp/friends-social-public-check.log` and `.tmp/friends-cleanup-recovery.log`.

QA-only0.1.2 notes must say **friend privacy controls coming**. Existing Privacy→Friends navigation is not proof of missing on/off/share/search controls. Bead da54-e3y must wire existing controller actions into the glass kit, preserve adult on/all-shared defaults and teen locks, and prove normal UI persistence before public Friends or email enablement. Spark-c CPU browser/tunnel/own launcher were stopped and returned16:29; shared runtime files untouched.

## Acceptance and next step

Native acceptance belongs to this Friends Lead session. Preserve g23q/birthday/sms/ses keys plus friends-core-social and friends-privacy-controls; UI identity is independent of API pins. Do not duplicate the live matrix here. Candidate screenshots are regression references, not approved design truth; no kit/gate/pin was weakened for unrelated content-authoring provenance drift.

HeldOFF technical slice da54-va4 is complete and closed; birthday da54-5al and core QA da54-mtg also closed. No further email test. Next is approved da54-e3y privacy UI after the0.1.2 priority, then actual normal UI persistence proof before public Friends/email. Current QA-only artifact stays unchanged. Moderation and birthday-day work remain separate later slices.
