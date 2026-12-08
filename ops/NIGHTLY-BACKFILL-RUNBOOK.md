# Nightly default backfill and readiness

Installed release complete December7. Parent native tracker874426 records3/3 required installed outcomes: read-only current/NEXT readiness, one priority-zero package plus automatic idle termination, and one narrow internal email Delivery. Parent owns implementation Bead2yuve; prior proposal Beadwz2wt closed as draft delivered. The first natural scheduled writing run is morning follow-up rt35s, assigned to6364; no whole-catalog completion is implied. Backend2 is the sole API ZIP/environment deployer after C4 GO. The implementation child must not deploy, invoke a writing nightly, POST generation, publish worker code or change cloud resources. Existing predeploy guard `ops/guard-predeploy-daily.mjs` and its December 1 fixture remain required and unchanged.

## First natural scheduled run verified — December8

Morning maintenance rt35s verified the existing scheduled invocation, without invoking another nightly. The actual meta row advanced to `lastCheckedAt=2026-12-08T07:30:50.433Z`. The full Lambda completion report at07:31:46.904Z (request52efb517-bb62-4c37-bc32-470106e3e28e) reported128inspected/128ready, zero failures, pending, submissions or queued jobs; the natural notification phase sent zero emails/SMS. Cursor120 and4215remaining catalog references are bounded progress, not whole-catalog completion.

At09:57ET, the unchanged read-only predeploy guard against the selected paired service verified actual default metadata AND converted packages for all eight distinct songs across December8 and9. The default generator fingerprint remained `ae4c76432d1613a7e10a671be4e0b86adb64601d709f2530dc08e704cb732080`. No writing invocation, paid test, resubmission, email, settings or worker change was performed for this check. The first-run task can close; existing once-daily morning read/report maintenance continues.

## P0 legacy availability correction (December 7, source only)

Backend2's installed B2LDNF/386d read-only nightly reported eight `not an available public song` errors before default metadata/package reads, despite independent guard/package checks passing. The old nightly predicate required `activity.getSongInfo(...).available === true`; legacy cache records may not carry that field. Package presence alone is not source-availability permission. B2 subsequently confirmed the exact cold-cache condition: `activity.getSongInfo('beatsaver:15c6') === null`, while the existing fresh `fetchSongInfo` returned availabletrue/nsfwfalse/seconds246. The failure is therefore UNKNOWN cold-cache metadata, not actual provider unavailability; the same fallback covers null and missing-field legacy records. No production cache backfill is needed or authorized.

Only nightly now uses `src/nightly-song-eligibility.js`. Cached explicit `available:false` or `nsfw:true` still rejects. Cached `available:true` retains existing behavior. Missing/null availability reuses the **unchanged** `src/song-info.js` fresh BeatSaver metadata GET and one-byte ranged archive GET; fresh availability must be true and NSFW false. Failed/unknown/404/timeout results reject. No new provider, endpoint, retries, cache writes or Save/API behavior change is introduced. The unrelated `isKnownPublicSong` predicate is intentionally unchanged.

The reconciler's existing provider and tombstone gates run before this helper, for both readiness and admission. Each song is checked once per invocation, with no result retained across invocations. Before a fresh lookup, at least eight seconds must remain in the applicable existing deadline (60-second readiness budget or overall run deadline), for the existing two four-second probes. Insufficient budget rejects; it never assumes a catalog hit means public. No concurrency or retry expansion is added.

Offline actual-helper regression now covers eight ready legacy current/NEXT references through real `fetchSongInfo` with fixture HTTP boundaries, sixteen metadata/package reads and zero cache/state/reservation/queue/delivery/launch writes. This is SOURCE-ONLY proof, not installed readiness. Backend2 must bundle the new helper with the source pin and exact paired service, retain the guard/identity/cap/settings/global flags, and under a new C4 GO rerun only `{"job":"nightly","backfillDryRun":true}`. Read back all eight actual song outcomes and zero submitted/queued. This correction authorizes no cloud deployment, production metadata patch, paid generation, POST or resubmission from the source child. Ops Delivery proof remains separate and pending.

## What runs

The existing `aerobeat-nightly` event (`{"job":"nightly"}`) now calls `src/nightly-backfill.js` from `src/lambda.js`, then retains referral, DMCA and notification work. There is no additional schedule, 15-minute identity poll, dashboard, provider, database or worker service. The existing rule is 07:30 UTC (02:30 ET in winter); it is not moved by this change.

The nightly reads the actual bundled service's default recipe, using the Lambda's STABLE_VERSION/STABLE_WEIGHTS and CONVERTER_VERSION/CONVERTER_PROFILE. Analysis options are omitted, not explicitly set to null. It does not import an identity from a different checkout or generate recipe combinations. The current candidate is the Backend2-selected paired service, not necessarily canonical main.

Each invocation checks the configured release-calendar current date and NEXT date. Exact calendar owners must be scheduled with songs; an archive fallback never counts. Current-day missing readiness is already a release miss at 02:30 ET and is reported as such, rather than silently checking only a later tomorrow. Output includes both release instants and the run deadline. Default release is 05:00 UTC; the configured `daily.releaseHourUtc` controls date semantics.

Readiness GETs deployed default metadata and actual converted-package JSON. Metadata must refer to the same runtime generator/converter identity in the existing catalog. Cache hits without readable packages are failures. These reads are bounded to 60 seconds within the run budget; unchecked songs are explicitly NOT ready. Queued work never counts as ready.

## Bounded work and state

- At most **eight submit calls per release-calendar night**, sequential within each invocation, including failed calls and CPU reconversions. A native conditional UpdateItem reserves each slot before submission in the existing meta table (`kv#nightly-default-backfill-budget#<date>`). Repeated, overlapping or interrupted invocations cannot reserve more than eight total; unused/failed reservations are conservatively not refunded. Dry runs never reserve a slot. This is not the historical manual 1300-song batch.
- At most 128 candidate references inspected, and at most 180 seconds of reconciliation work (further reduced by Lambda's remaining time, reserving 25 seconds for finishing/other nightly work). One provider resolve may finish after the admission deadline; the existing provider caps it at 20 seconds. Enumeration uses the existing paged catalog/playlist/queue adapters, not a new bulk-generation path.
- Current/NEXT songs go first; remaining scheduled references and distinct public catalog songs follow in stable order. Only available, non-NSFW public BeatSaver references are admitted. Private uploads/YouTube references and tombstones are excluded. Missing provider-availability metadata is not permission to generate.
- Existing `pipeline.submit(ref, {}, {priority:0,purpose:"backfill"})` is used. Its nightly queue adapter preserves existing queued, leased, done, failed and unknown rows instead of resubmitting terminal jobs. Missing packages behind terminal rows require an operator action, not an automatic retry loop.
- `kv#nightly-default-backfill` in the existing meta table stores the target identity, cursor, cycle-pending bit, last successful identity, lastCheckedAt and bounded last report. The next night resumes unfinished scanning. A full pass with no missing packages or failures is required before success. Submitting eight jobs is never recorded as fully reconciled. An incompatible worker does not advance target/progress state.
- The small cap trades immediate whole-catalog repair for legible bounded cost. Large catalogs can take many nights. The per-night cap also applies to duplicate operator invocations, but is not a monthly dollar budget; C4 owns any material cost approval and scheduling policy.

## Compatible existing EC2 worker

The existing launcher is reused with maxWorkers=1. Backfill counts for this nightly launch. Athlete-request launcher behavior stays unchanged. The existing worker still terminates after ten idle minutes; its boot hard stop remains six hours. No Spark service or hardware claim is introduced.

**Source correction:** `ops/worker-template.sh` now writes MIN_PRIORITY=0, so the existing priority-ordered queue can drain backfill while preferring athlete priority-one requests. This is a source change only: no active EC2 instance or cloud launch template was changed. Backend2 must perform the separately approved compatible worker rollout with MIN_PRIORITY=0 and verify actual recipe/model/converter pins, then set these Lambda environment values from that runtime:

- `WORKER_GENERATOR_FINGERPRINT`: worker's actual default generator fingerprint.
- `WORKER_CONVERTER_FINGERPRINT`: worker's actual converter fingerprint (including profile).
- `WORKER_MIN_PRIORITY=0`.

The existing API role must retain UpdateItem permission on the existing meta table for the atomic per-night admission counter. No new table or IAM expansion is introduced by this source change.

Missing/mismatched pins or a minimum priority other than zero are reported and prevent new bulk admission. These values document actual compatible runtime pins, not a waiver for publishing canonical source blindly. Current approved service reference is STABLE_VERSION 1.5.3, STABLE_WEIGHTS 9616d0e03c4e370e68a45b9d247322a814e54dc9d121a448c67b0dc7198f235c, converter web-content-authoring@0.1.0+src.105a65b55f8c, with omitted analysis normalizing to the ae4c legacy fixture.

Backend2 must set the existing Lambda timeout to 240 seconds before enabling the nightly controller; the current deployed/source-script default of 29 seconds leaves less than four seconds after the finishing reserve and is not a usable nightly budget. This source does not modify the deployed timeout or deployment script. A shorter timeout can repeatedly leave work unfinished. Backend2 owns verifying timeout and existing EC2 permissions with the affected bundle, not the implementation child.

## Alerts and missing-run detection

Launch errors, queued age over 30 minutes, expired worker leases, failed/unknown readiness jobs, unavailable/private daily songs, missing calendar rows, identity mismatch and actual package GET errors appear in the bounded report. `failureCount` is the total; `failures` retains the first 16 details. Existing CloudWatch operations output logs `{level:"alert",nightlyBackfill:...}`. Unexpected reconciliation errors use the same shared alert function as readiness reports, including failures before calendar data exists. Ordinary mode queues the fixed internal ops alert once, then continues the existing nightly jobs and notification delivery. Dry mode emits no alert/output log and performs no notification or nightly writes, including on exceptions.

C4's20:23 approval supersedes the optional transactional recipient: alerts call only `notify.opsNightly({text})`. The service fixes the recipient to `aerobeat.workouts@gmail.com` and subject to `AeroBeat nightly readiness needs attention`. `NIGHTLY_ALERT_TO` is no longer read and need not be set; it cannot redirect mail. No fallback to globally gated transactional mail exists.

### Minimal setting and real delivery check (Backend2 only after new C4 GO)

1. Apply only the narrow service ops commit onto the actual paired service37f60a6, then the vendor integration commit. Do not intake canonical main or the excluded all014/7e83 changes. Bundle the matching patched service into **both the API and the separate private SES receiver** (`src/ses-events.js`); the old receiver's service ignores non-copyright receipts. Existing SES configuration-set `aerobeat-notifications`, suppression checks and notificationId tags are reused. Verify the installed receiver/event routing, not just source.
2. Read actual settings booleans. Keep `notify.email.enabled` OFF and do not enable SMS/DMCA/global switches for this test. The only required new setting is `notify.opsNightly.email.enabled: true` (actual boolean, not a string), through existing admin settings PUT with a reason. No postal setting is required for this exact internal nonmarketing path. Other settings retain their existing values/controls. No provider/account/SMTP secret is added.
3. Test trigger contract: there is **no new public email/test endpoint**. An explicitly approved internal test calls `notify.opsNightly({text:"C4 approved synthetic nightly delivery test"})`, retains its returned notificationId, then runs existing `notify.deliver()` using the actual existing stores/provider/settings. The method rejects `to`, `subject` and `tag` overrides. This is a real-send action requiring B2's separate approval, not an action performed by this source child. Alternatively the existing ordinary nightly event produces this same path for an actual readiness failure; that event also runs the other nightly jobs and may admit paid generation, so do not invoke it merely as an email test without the broader explicit GO. Dry nightly never emits a test email.
4. Read the existing `notifydelivery` receipt at notificationId and event rows with prefix `notificationId#` using approved operator reads, or existing internal `notify.emailDelivery(notificationId)`. Require receipt `tag:"ops-nightly"` and an actual private SES `Delivery` event, matching messageId to the accepted event. `accepted`/queued is NOT delivery. `delivered` means recipient mail-server acceptance, not inbox placement. Bounce/Complaint outrank Delivery. No new readback dashboard or public endpoint is added. Retrying delivery does not resend an already accepted/terminal receipt.

The source tests use injected SDK/store fixtures, never real mail. Backend2 must prove one real alert only after the new C4 deployment/test GO. Parent6364 retains the independent operations/phone relay and missed-run check; source completion does not claim installed delivery.

Parent6364 owns morning maintenance: independently verify that the existing nightly invocation succeeded and `lastCheckedAt` advanced after07:30 UTC, then report tomorrow's readiness and any failures to C4. This is the existing maintenance/operations route, not a new monitoring service. A dead scheduler cannot alert through its own worker heartbeat. Query the existing meta row or existing Lambda logs using the approved read-only operations identity; do not install a competing polling service. `lastReport` records current errors even when incompatible workers prevent progress.

## Backend2 installed checks (separate authorization)

The sole NIGHTLY acceptance matrix belongs to parent session6364 (reported native revision866805). Required installed row keys are `nightly-default-readiness-installed`, `nightly-priorityzero-package-installed`, and `nightly-internal-ops-alert-installed`; all remain pending until Backend2 returns actual installed evidence under C4 GO. Screenshots N/A for these nonvisual backend checks. Offline tests below do not establish installed acceptance. Do not duplicate the matrix/percentages or modify the unrelated completed website QA6ed matrix.

First bundle this owning vendor source with the exact paired service chosen for deployment. Run the unchanged predeploy guard against that same tree and environment. Only C4 GO permits deployment. Do not weaken the guard for a known missing package.

After the separately approved deployment, a read-only invocation skips ALL writing nightly work, including referral/DMCA/notification delivery:

```sh
AWS_PROFILE=aerobeat aws lambda invoke --function-name aerobeat-api \
  --cli-binary-format raw-in-base64-out \
  --payload '{"job":"nightly","backfillDryRun":true}' /tmp/aerobeat-nightly-dry.json
```

Read `backfill.identity`, `calendar`, `failureCount`, `pending`, `remainingCatalog`, `bounded` and `reconciled`. Dry run does not write state, queue notifications, submit jobs or launch a worker. The function returns a budgeted diagnosis, not permission to perform paid work.

Only after separate authorization for the production batch:

```sh
AWS_PROFILE=aerobeat aws lambda invoke --function-name aerobeat-api \
  --cli-binary-format raw-in-base64-out \
  --payload '{"job":"nightly"}' /tmp/aerobeat-nightly-result.json
```

This second invocation also performs the existing nightly jobs. Inspect the actual submitted count (<=8), job states and launch result. Backend2 must prove one compatible existing EC2 worker drains priority-zero work, the resulting default metadata and actual packages are readable, and repeat invocation does not duplicate/resubmit those jobs. Observe actual idle termination; a source fixture does not prove it. Distinguish dry/readiness acceptance from authorized enqueue/worker/package acceptance. No new generation test or paid work is authorized for the implementation child.

## Offline tests

```sh
node scripts/run-tests.js all nightly-backfill.test.js
node scripts/run-tests.js all predeploy-daily-guard.test.js
npm test
```

These are source fixtures and existing adapter tests, not installed nightly, live DynamoDB, paid generation or alert-delivery acceptance. Screenshots are not applicable to this nonvisual change. Backend2 retains the installed checks above.
