# Private copyright inbox metadata and one-time forwarding setup

Status: approved bounded product C implementation. Parent Lead session-8f8f563e-547b-49b1-ab48-49ff357f5109 owns ledger and installed acceptance. Parent Beads aerobeat-web-assembly-kk1j and aerobeat-web-assembly-fk1x; bounded inbox/watch setup Bead aerobeat-web-assembly-cp6i is claimed by the parent Lead; API lifecycle plan ../aerobeat-bsgen-service/.plans/2026-12-03-dmca-compliance-gaps.md. Coordinator session-43415b9f-d800-4133-977e-393b093a76a8 relayed Derrick's A+C approval and one-time setup exception.

## Decision and next checks
Implement only notices@dmca-inbound.aerobeat-workouts.com, in us-east-1. Never change root MX, the registered agent address, public legal decisions or global email/SMS flags. bsgen owns all credentialed DNS/SES deployment and owned forwarded tests. This lane performs offline source/build tests only.

SES invokes a private Lambda synchronously first. It writes only opaque incomingId and receivedAt into the existing social table partition dmca-inbound, then returns STOP_RULE_SET for ordinary mail. Regular mail, including large attachments, never reaches a body action or depends on SNS's150KB limit. No raw mail archive, body/attachment persistence, raw event log, OAuth/mailbox credentials, automated confirmation or legal decision is introduced.

One setup-only exception: explicit DMCA_INBOUND_SETUP_RELAY=on plus exact forwarding-noreply@google.com sender, exact owned inbound recipient and SES authentication/scan passes may return CONTINUE into a private SNS action. SNS supplies Base64 MIME transiently to the same private Lambda; it rechecks the setup flag, topic and sender/recipient guards and relays an original.eml attachment in memory through existing SESv2 identity/configuration-set to ONLY gambitgamesllc@gmail.com. No MIME parser, verification-code extraction, stored code, logs or auto-confirm. Operator turns flag off once Derrick confirms. SNS is only a transient setup transport; its150KB limitation applies only to the Google setup message. Actual Google envelope/authentication and attachment usability remain an installed setup check.

## Ownership / steps
1. Implement src/dmca-inbound.js and focused test with injected clients. Retain no input beyond the two metadata fields; negative setup/topic/recipient/authentication tests.
2. Ordinary worker owns only ops/deploy-dmca-inbound.sh and a read-only ops/query-dmca-inbound.mjs. Source provisions only project resources/subdomain DNS records; no existing SES delivery script edits. Protect existing receipt rules and root MX. Document activation conflicts rather than replacing foreign active rule sets.
3. Lead owns relevant README section, integration review, actual offline bundle/shell/tests, explicit commits and push. Parent/Coordinator own15-minute metadata-only watchdog and Derrick escalation, not a continuous agent here. Reviewer Derrick; operating target two business days, not staffed24x7.

## Approved simple Gmail handoff

The published registered-agent mailbox is gambitgamesllc@gmail.com. Configure
its copyright filter first; it is not merely a setup-relay destination. Derrick
may also configure the existing aerobeat.workouts@gmail.com if intended. These
are existing free accounts; no new mailbox or paid service is required.

Add and manually confirm the SES alias, then create a filter with Has the words
`DMCA OR copyright OR "[AeroBeat-DMCA]"`, forwarding new matches while keeping
Gmail originals. No all-mail forwarding, deletion/archive or applying to existing
conversations. Keyword matching is best-effort; Derrick still checks original
mail and spam. Parent has tagged existing outbound legal subjects. The public
form has its on-page receipt only, not an email acknowledgment. The queue is the
reliable path; Coordinator owns the actual15-minute timer and phone relay.
Parent's poll/dedupe wrapper is vendor275222b, normal105/105 plus actual local
CLI acknowledgment check; it does not itself establish installed mail coverage.

## Watchdog contract
Approved cp6i extension: the same CLI makes two bounded Query calls on social partitions dmca-inbound and dmca, not duplicate tools. Output {inbound:{items:[{incomingId,receivedAt}],nextCursor},webQueue:{items:[{id,status:'received',receivedAt}],nextCursor}}. Web id is existing project notice d.id (there is no separate projectId field); only notice# rows with received status qualify. Provider nested projection excludes claimant/work/body before transport. Limit1..100 per queue; inbound --cursor and web --web-cursor are independently drained even on empty filtered pages. Optional --since affects inbound only. Read-only IAM dynamodb:Query on aerobeat-social with LeadingKeys=['dmca-inbound','dmca']; no shared admin mutation token, writes, SES sending, Scan or legal actions. Parent/Coordinator schedule every15minutes and persist only namespaced seen IDs across restarts. No --state file feature is added: reuse the parent's existing watcher state rather than a second state mechanism. Start each poll fresh, drain both queues and dedupe IDs so delayed receipts are not missed.

## cp6i unified-query extension result

Extended only the existing query CLI, focused test, README and this plan; no core/notify, sender, inbound receiver or deploy changes. Parent's stable outbound subject tag is complete at service a157c3d. No extra public-form email acknowledgement is added. Optional local --state was deliberately omitted to keep one state owner: parent/Coordinator persist only namespaced seen IDs in their existing watchdog state. They own the actual native15-minute timer/phone relay; no continuous agent or mailbox framework is introduced here.

Actual affected checks: query node --check passes, focused inbound/query20/20 passes, vendor local suite101/101 passes (AWS emulator suite explicitly skipped because emulators are not reachable), git diff --check passes. Background bash-160 collected exit0. New tests assert two real QueryCommands with exact partition/key/status and nested provider projection; web status filtering, safe ID-only output, independent cursor, foreign-key rejection and empty-but-paginated web pages are covered. No AWS/credential calls or real data. Existing receiver source and local bundle remain unchanged from the original source delivery.

## Execution result and resume

Implementation is source/local-build ready. Owned files: src/dmca-inbound.js, test/dmca-inbound.test.js, ops/deploy-dmca-inbound.sh, ops/query-dmca-inbound.mjs, README.md and this plan. Other owners' fixture ops and deployment plan remain untouched. Deployment worker92a5c49f-0fe6-44cb-b878-90bf9e150c4d completed its two files without AWS actions or commits. Lead integrated source/tests/docs and corrected the deployment prerequisite/IAM to the existing verified domain identity, retaining exact notification From and fixed owned recipient.

Actual checks: focused inbound18/18, sender15/15, delivery-events27/27 and complete vendor98/98 pass. Actual local esbuild bundle plus node syntax, zip build, shell syntax and real bundled handler empty-envelope STOP before client initialization pass. Query tests use the real QueryCommand with injected transport; wrong recipient/topic/flag/authentication and unsafe query input cannot broaden output or relay. Existing runner only; no framework, install or simulated provider pass. Screenshot N/A: nonvisual private mail/store functions. No real AWS calls, credentials, DNS, sends or Gmail access occurred. Background bash-128, bash-132 and final bash-136 collected exit0. Final affected rerun after domain-identity and representative SNS fixture corrections: inbound18/18, shell syntax, actual receiver bundle/syntax, query syntax and diff whitespace checks all pass.

The native acceptance tracker in this source-owning session16e25605-97d8-4228-b28f-97111068e195 owns source/local rows metadata-only, setup-relay, readonly-query, offline-bundle. Scope snapshot is this approved C source implementation: four required nonvisual rows, first three source-only and last local-built; no golden pins. Parent/bsgen own installed acceptance separately. No source/local percentage establishes installed readiness.

Resume: bsgen deploys the final pin with setup off, checks only receiving-subdomain DNS/SES, enables setup immediately before Derrick requests Google's confirmation, then turns it off immediately after manual confirmation. Derrick selects only the intended copyright Gmail forwarding filter and retains originals; choosing the correct existing source mailbox/filter is a human setup step, not an all-mail-forwarding grant. bsgen proves an owned forwarded fixture produces only ID/time with setup off. Parent/Coordinator wire their15-minute read-only watchdog and two-business-day human follow-up; this lane starts no continuous worker. Foreign active receipt sets/rule order or DNS conflicts stop for operator review. Real Google envelope/authentication,150KB setup limit, attachment usability, sender readiness and actual forward confirmation remain concrete installed checks, not source failures.

References: https://docs.aws.amazon.com/ses/latest/dg/receiving-email-action-lambda.html ; https://docs.aws.amazon.com/ses/latest/dg/receiving-email-action-sns.html ; https://docs.aws.amazon.com/ses/latest/dg/receiving-email-notifications-contents.html ; https://docs.aws.amazon.com/ses/latest/dg/receiving-email-permissions.html .

## Validation / installed gap
Use existing focused test runner; actual offline esbuild bundle and shell syntax. Representative SES metadata and SNS Base64 notification fixtures are synthetic, never captured private mail. Prove normal/large mail STOP before body path, only exact Google+flag-on relays to fixed recipient, stale SNS is blocked after flag off, wrong topic/source/authentication rejected, persistence contains exactly two safe fields. No source-only test is actual provider/forwarding evidence. Exact setup steps and final pins go to parent and bsgen. No credentials, AWS operations or real sends in this lane.
