# aerobeat-vendor-aws

AWS implementations of the `aerobeat-bsgen-service` vendor seams. The service
itself never imports AWS; this package supplies the stores it runs on in production.

| Seam | AWS | Notes |
| :--- | :--- | :--- |
| BlobStore | S3 | Objects tagged `project=aerobeat`. CDN invalidation on delete is a TODO once CloudFront exists. |
| CatalogStore | DynamoDB | One table, GSIs `byMap` and `byIntermediate`. |
| QueueStore | DynamoDB | Lease and fence via conditional writes on `leaseId`. SQS cannot fence a stale worker, so it is not the authority. |
| Takedown store | DynamoDB | `tombstone` row per map plus `audit#…` rows. |

Tables are pay-per-request and tagged `project=aerobeat`. `ensureTables` creates
them; `ensureBucket` creates the bucket (for emulators or first setup).

Transient YouTube audio lives under `transient-audio/`. In production, add an S3
lifecycle rule that expires that prefix after 1 day, as a backstop to the service's
own sweeper.

## Tests

`npm test` runs the seam contract against both the service's local stores and these
AWS stores. The AWS half runs against local emulators, never a real account:

```sh
docker run -d --rm --name aerobeat-s3  -p 19090:9090 -e initialBuckets=aerobeat-test adobe/s3mock
docker run -d --rm --name aerobeat-ddb -p 18000:8000 amazon/dynamodb-local
npm install && npm test
```

If the emulators are not reachable, the AWS half is skipped with a printed notice.
`aerobeat-e2e-testing/test/e2e/aws-stores.test.js` runs the full pipeline and API on
these stores.

## Not yet

Compute (GPU workers on g6.xlarge), the API front door (API Gateway/Lambda),
CloudFront, and infrastructure code. Those need real AWS access.

## Deployed (2026-11-29)

`ops/deploy.sh` (rerun to update) deployed the API to **https://api.aerobeat-workouts.com**
in us-east-1. Everything is named `aerobeat-*` and tagged `project=aerobeat`:

| Resource | Purpose |
|---|---|
| S3 `aerobeat-charts-<account>` | Converted charts and raw bsgen charts; `transient-audio/` expires after 1 day; private |
| DynamoDB `aerobeat-{catalog,queue,takedowns,usage}` | Same stores as local, on-demand billing |
| Lambda `aerobeat-api` (arm64, 1 GB) | The service API; never generates, queues for GPU workers |
| HTTP API `aerobeat-api` + custom domain | `api.aerobeat-workouts.com`, CORS for the game site and localhost:5173, 20 req/s |
| Secrets Manager `aerobeat-admin-token` | Admin bearer token until an account system exists |
| IAM role `aerobeat-api` | Only these resources; capped by the agent policy boundary |

Live smoke test passed: cache miss 404, guest request 401, admin request 202 queued,
job status 200, takedown then 410, restore 200, CORS for aerobeat-workouts.com.
Cost at idle is near zero (pay-per-request everything); the GPU worker is the real
cost and waits on the quota request.

## API provider deadline

The Lambda API gives BeatSaver metadata and archive requests **8 seconds per attempt,
two attempts**, including body downloads. One **20-second overall resolve deadline**
covers metadata, archive and retry backoff together, below Lambda's 29-second deadline.
This allows transient recovery without resetting the total budget on each request.
Independent playlist songs are checked
concurrently, with report order preserved. Lookup failures explicitly fail the
mechanical report; all existing checks and archive digest verification remain.
The separate song-info probes retain their 4-second deadlines. GPU workers retain
the provider default of 30 seconds and three attempts.

## Playlist source NPS (isolated review)

Lambda's existing song-info lookup now uses `src/song-info.js`. Alongside unchanged
BPM/artist/duration/audio metadata, it returns `nps: number | null` and
`npsDifficulty: "Expert" | "Hard" | null`. Selection uses the current BeatSaver
`versions[0].diffs`: Standard Expert first, Standard Hard only if Expert is absent.
An Expert with invalid/missing NPS stays missing, never silently falls back to Hard.
Other characteristics, ExpertPlus, older versions and BPM are not substitutes.

The service applies canonical curation rule 4: lowest/second-lowest opener, at most
1.6 NPS upward absolute difference, at most 6.0 NPS per song, hardest not last.
Celebration does not waive that curve. Missing NPS fails explicitly. Non-BeatSaver
song-info remains unavailable; converted Flow/Boxing bundles do not declare source
Standard NPS. Storage, presigning, senders, configuration and deployment are unchanged.

Read-only live probe on 2026-12-03 returned 4b4 Expert 4.057, 80b Hard 4.087 and
2eece Expert 0.893 NPS. Current upstream BPM was 228/169/132 (the reported failure
used 170/169/132); either tempo order passes the NPS curve, with independent BPM
spread retained. Full `npm test` passes locally; unavailable AWS emulators are skipped
by the existing runner. No installed/deployed acceptance or public data change is claimed.

## Controlled playlist replacement (isolated review)

`createDynamoMetaStores().playlistStore.atomicReplace({candidate, original,
scheduled, archived, date})` accepts the service's preflight snapshots and their
new status/audit copies. The service validates the future same-date association,
the candidate's own reviews and Derrick approval before calling it.

The adapter sends one native DynamoDB transaction updating the two existing
`playlist#…` rows and `daily#<date>`. It schedules the candidate, archives the
original with `replacedBy`, appends both audit entries and repoints the calendar.
It does not replace whole rows. Songs, checks and unrelated attributes remain
untouched. Conditions compare the preflight snapshots (including absent optional
review fields), require the original's scheduled date and the candidate's
Derrick-pending association/date, and require the calendar still point to the original.
A concurrent edit or missing row rejects the entire operation with no sequential
fallback. Conditional conflicts return `invalid_request`; other AWS errors propagate.

`node scripts/run-tests.js all playlist-revisions.test.js` tests the actual AWS
command with a mocked document client and the real SDK serializer with a mocked
HTTP handler. All 21 focused cases and all 51 `npm test` cases pass locally;
the 14 AWS-emulator contract cases are skipped when the emulators are unavailable.
These checks do not prove a live DynamoDB transaction. The existing deploy policy
already grants `dynamodb:UpdateItem` on
project tables, which covers these transactional updates; no IAM expansion or
new table is needed. The existing `ops/deploy.sh` esbuild invocation and
`node --check dist/lambda/index.mjs` pass against the matching local service and
real sibling providers. This is a local build, not installed acceptance.
Production mutation, account actions and notice delivery are outside this change.

## Notification email

`src/ses-email.js` supplies the service's SESv2 sender. It uses
`notifications@aerobeat-workouts.com` and the project-owned
`aerobeat-notifications` configuration set. Each send checks bounce/complaint
suppression first; lookup failures fail closed. Social alerts include one-click
unsubscribe headers. The service supplies HTML plus the plain-text alternative.

The deploy script provisions the configuration set and grants the Lambda role
only the sender/domain/configuration-set SendEmail resources and suppression
lookup. It leaves the domain's existing default configuration set untouched.
Provider readiness does not enable product delivery: `notify.email.enabled` and
`notify.sms.enabled` remain OFF until Derrick approves. SMS has no live adapter.
The complete postal footer comes only from live settings and must never be logged
or copied into source, fixtures or screenshots.

`npm run test:ses` runs the focused sender tests. With fresh approval to send one
message to the fixed authorized inbox, `node ops/e2e-notify-email.mjs --send`
exercises an owned real DynamoDB queue row, source dispatcher, SES acceptance and
the deployed signed unsubscribe endpoint. It overrides delivery only in that
instance, never changes global flags or reads another athlete's queued messages,
and cleans its owned rows. Mailbox arrival/appearance still needs inbox review.

### Delivery events (private receiver)

`send(to, subject, text, unsubscribeUrl, html, tracking?)` accepts an optional sixth
`{notificationId: string}` argument. Only tracked sends include SES
`EmailTags: [{Name: "notificationId", Value: notificationId}]`. It returns
`{messageId: string}` for SES acceptance, never a delivered status. The service
creates a protected `social.get/put("notifydelivery", notificationId)` receipt
before sending; events cannot create a receipt for an unknown notification.
`transactional({...message, copyright: {noticeId, kind: "notice" | "counter_notice"}})`
returns `notificationId`. The base receipt stores that copyright reference, not
contacts or message bodies.

`recordEmailEvent({notificationId, messageId, type: "Delivery" | "Bounce" | "Complaint", at})`
returns `{recorded: boolean}`. Events are durable separate rows in `notifydelivery`
with keys `notificationId#Type#messageId`; the base receipt stays at
`notificationId`. `emailDelivery(notificationId)` aggregates those rows. An event
can safely arrive before send acceptance is recorded. A send response's message ID
alone is never interpreted as a Delivery event.

Copyright email requires **both** `notify.dmca.email.enabled=true` and
`notify.dmca.email.deliveryEventsReady=true`, plus the existing
`notify.postalAddress` requirement. Only an authorized operator may enable these
after the receiver is deployed. The global social-email and SMS flags remain
unchanged; neither narrow flag enables those channels.

Sender acceptance is not proof of delivery. `ops/deploy-ses-events.sh` connects the
existing `aerobeat-notifications` configuration set to the **default EventBridge
bus** for Delivery, Bounce and Complaint events. Rule `aerobeat-ses-events` matches
only `source=aws.ses`, detail types `Email Delivered`, `Email Bounced` and
`Email Complaint Received`, the mail tag
`ses:configuration-set=aerobeat-notifications`, and exact
`detail.mail.source=notifications@aerobeat-workouts.com`. The source field is the
sender in AWS's documented event envelope; no undocumented `ses:from-address`
automatic tag is required.
The handler validates those fields again and passes receipt identifiers to the
service's `createNotify.recordEmailEvent`. It does not log raw SES messages.
Delivery means recipient mail-server acceptance, not inbox arrival or reading.

Resources in us-east-1:

| Resource | Purpose / permissions |
|---|---|
| SES destination `aerobeat-notification-events` | Enabled Delivery/Bounce/Complaint events on the existing configuration set; default EventBridge bus |
| EventBridge rule `aerobeat-ses-events` | Restricted event pattern above; dedicated Lambda target |
| Lambda `aerobeat-ses-events` | Private Node 22 arm64 receiver, 256 MB, 30 seconds; `src/ses-events.js` bundled as `index.mjs`, handler `index.handler`; no function URL or API route is provisioned |
| IAM role/policy `aerobeat-ses-events` | Existing `aerobeat-agent-admin` boundary; only DynamoDB GetItem/PutItem on `aerobeat-social`, restricted by `dynamodb:LeadingKeys=["notifydelivery"]`, and log stream/write on its own log group; no SES send, HTTP invocation, table creation, athlete or settings access |
| Log group `/aws/lambda/aerobeat-ses-events` | 14-day retention |

The rule, Lambda, role, configuration set and log group carry `project=aerobeat`.
SES destinations inherit their configuration set's ownership (no separate tag API).
Lambda invocation permission is restricted to `events.amazonaws.com`, this account
and this rule ARN. The consumer instantiates only the social adapter and a no-op
athlete lookup; it loads no athlete/settings stores or SES sender. Notification
ID tags are opaque UUIDs, never notice IDs or contacts. Event recording needs only
the `notifydelivery` partition, with consistent reads. Reruns update the named
resources; unexpected AWS errors and partial target failures stop the deployment.
Other SES destinations, the domain default configuration set and global delivery
flags remain unchanged.

Offline checks from this repository (dependencies and matching sibling service
source must already be present; these commands do not use AWS or credentials):

```sh
bash -n ops/deploy.sh ops/deploy-ses-events.sh
node scripts/run-tests.js all ses-email.test.js
node scripts/run-tests.js all ses-events.test.js
bash ops/deploy-ses-events.sh --build-only
node --check dist/ses-events/index.mjs
```

The build produces `dist/ses-events/index.mjs` and `dist/ses-events.zip` using the
local esbuild binary, without downloading packages. Source tests/builds are not
installed delivery evidence.

**Operator only, with separate deployment approval** (not part of offline tests):

```sh
# Existing configuration set and aerobeat-social table must already exist.
AWS_PROFILE=aerobeat bash ops/deploy-ses-events.sh
# Full API deployment also calls the receiver deploy after provisioning SES/tables.
AWS_PROFILE=aerobeat bash ops/deploy.sh
```

Deploy requires the operator's permission to manage these named IAM, Lambda,
CloudWatch Logs, EventBridge and SES resources and pass the bounded execution role.
It neither sends email nor enables product delivery. Installed acceptance still
requires an approved copyright message, an actual SES event and its durable
notification receipt; a queued row or SES send response is insufficient.

## Copyright-notice rehearsal

The API wires the service's DMCA notice handler to the social store, takedowns,
playlists, My Music audio deletion and notification queue. The nightly job restores
due counter-notices unless the claimant has recorded a lawsuit. Email remains
queued while email sending is disabled.

Preview an unrecorded notice without changing data:

```sh
AWS_PROFILE=aerobeat node ops/dmca-rehearsal.mjs --dry-run --notice notice.json
```

The notice body follows the service's admin DMCA API. The preview lists affected
songs, stored objects, playlists, calendar replacements, recipients and strikes.
A calendar day without an archive replacement makes the command exit unsuccessfully.
A newly launched archive may legitimately have no replacement yet.

Run the live test only within an approved production rehearsal window:

```sh
AWS_PROFILE=aerobeat node ops/dmca-rehearsal.mjs --rehearse
```

This creates two throwaway paid accounts and two synthetic playlists, exercises
removal and restoration, then cleans them up. One test playlist briefly appears
in the paid archive. No real song is tombstoned, and upload completion is skipped
so the test does not launch GPU generation. Append-only audit rows remain.

For a live browser check, add `--hold /absolute/workspace/path/continue`. The script
pauses after removal and writes a one-hour uploader token to `continue.token` with
owner-only permissions. Do not print, share or commit this file. Create `continue`
to resume restoration and cleanup; the pause also expires after 30 minutes.
Use a workspace path: sandboxed shell calls may not share `/tmp`.
Do not kill the held process, because that bypasses cleanup. `--keep` deliberately
retains test data and should not be used without a separate cleanup plan.

## License

The code is [MIT](LICENSE), Copyright (c) 2026 Gambit Games LLC.

Third-party files keep their own licenses:

- the AWS SDK for JavaScript (Apache 2.0).
- `esbuild` (MIT).

AeroBeat, the AeroBeat logo and AeroBeat art are trademarks of Gambit Games LLC. The open-source license covers the code only and grants no right to use the AeroBeat name or branding; forks must use a different name.

## GPU worker (on demand)

Song generation runs on an EC2 GPU instance that exists only while there is work:

- The API (`src/launcher.js`, via the service's `onQueued` hook) starts a worker from
  launch template `aerobeat-worker` when new work is queued and none is running. It tries
  g6.xlarge, then g5.xlarge, then g4dn.xlarge across every us-east-1 zone, because GPU
  capacity there runs out often (g6 was unavailable everywhere on 2026-11-30).
- The worker (`src/worker.js`) drains the queue, then shuts the machine down after 10
  idle minutes; shutdown terminates it. A 6-hour hard stop is set at boot.
- Image: AMI built with `ops/provision-worker-host.sh` (bsgen 1.5.3, weights 9616d0e0…).
  Code updates ship without a new image: `ops/publish-worker-code.sh` uploads source the
  worker pulls at boot; `ops/worker-template.sh <ami>` updates the template.
- Cost: roughly $0.80/h (g6) or $1.01/h (g5) only while running. Running a g6 all month would be ~$590.
- `WORKER_MIN_QUEUED` is the load threshold for when Spark workers become first choice.

Verified live 2026-11-30: an admin request for BeatSaver 562b2 started a g5.xlarge,
which generated all five difficulties; the API served the converted bundle; the worker
terminated itself after ~10 idle minutes.

## Operations (2026-12-01)

- **Converter identity is pinned** in `ops/converter-version`: it is part of every chart's cache key. Deploy warns when the converter source drifts; bump it only together with a reconversion (a mismatch hid the whole catalog on 2026-12-01).
- **Post-deploy guard:** `ops/guard-scheduled-packages.mjs` fails the deploy if any song in an approved/scheduled playlist stops serving.
- **Bucket:** lifecycle (transient audio 1 day, captures 90 days, abort uploads) and CORS for capture uploads are set by `deploy.sh`.
- **Live E2E scripts:** `ops/e2e-playlists.sh`, `e2e-curation.sh`, `e2e-roles.sh`, `e2e-rating-capture.sh` (dev accounts from Secrets Manager `aerobeat-dev-accounts`).
- **My Music:** `ops/e2e-music.sh [youtubeVideoId]` is the live E2E (34 checks). It makes a throwaway paid athlete and free friend, uploads a synthesized track, adds a YouTube link through the relay, shares a playlist, checks the limits, and cleans up (`KEEP=1` keeps the data). Library audio is stored per athlete at `library-audio/<athlete>/<sha256>.<ext>`: private (served only by short-lived presigned URL) and deliberately outside every lifecycle rule, so it never expires. `upload-meta/<sha256>.json` tells the generator where one copy of the file is.
- **Spark backfill:** `ops/spark-backfill.sh start|stop|status`, `ops/enqueue-backfill.mjs`; backfill is priority 0 and never runs on AWS. Chart sweep: `ops/sweep-charts.mjs`, `ops/fix-chart-sweep.mjs`.
