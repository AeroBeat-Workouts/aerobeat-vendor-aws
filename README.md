# aerobeat-vendor-aws

## Radio schedules

The Dec 25 and 26 schedules were recovered. The temporary `radio-only` Lambda job now accepts only `dry-measure` by direct invocation until 8 PM ET on Dec 24, 2026. It hides those two dates in memory, uses Dec 24 as the previous day and validates all 16 stations on each rebuilt day without writing to storage. Do not replay the nightly job.

The API’s normal nightly invocation runs Radio after the existing jobs. Dry runs skip it. Package the approved CC0 year table as `radio-years.json` beside the Lambda entry. The producer uses the installed recipe and converter, scans song details, and builds the snapshot in memory only. It creates missing private schedules for tomorrow and the following day with conditional writes. It does not publish recommendations or replace an existing broadcast. Check `nightly.radio` in the nightly result for coverage or failure. The producer reads packages in batches of 16, preserves catalog order and stops starting storage requests when less than 15 seconds remain. `radioTiming` logs the last stage reached, elapsed milliseconds and completed read counts, even on failure.

### Radio exclusion diagnostic (pug5d)

`scripts/radio-exclusions.js --diagnose-radio-nulls` is a **live read**, not a dry run. It uses the same isolated preset and environment as the migration below. It requires separate authorization. Do not repeat the Dec 25 run. It checks one inventory of 9,247 families and reads only the 6,834 indexed null packages. Limits: 65,000 read units, no writes, 5 decimal GB and two hours. `reasons` can overlap; `combinations` counts each package once. `disagreementOnlySanity` checks for missing charts or notes and notes running past the audio in the base package. It is not a playback test. Offline: `node --test test/radio-exclusions.test.js`.

### Radio duration index (offline candidate)

New BeatSaver base chart rows store `radioDurationSeconds`, the measured source duration plus lead once. Radio reads it only after selecting the matching base and all 18 variants. A null value excludes an unusable timeline. Missing or malformed values fall back to the package. `radioTiming.reads` counts completed package reads, not families.

For this migration only, stage an isolated sibling `aerobeat-bsgen-service` at `38e1ede8f52b2efd24da3fa7fee3a81eba69c3e9` with only `src/domain/selected-musical-profile.js` from `e9af8539b3fdbe251c8f2320a24a3714ae5c710f`. Do not change the shared generator. The runner requires installed preset 1.2.3 before scanning and rejects zero eligible bases before reading packages.

For offline review, run `node --test test/radio-duration-*.test.js`. The standalone `scripts/radio-duration-migrate.js` accepts exactly one option. `--scan-radio-duration` uses **live database reads** only. It stops at load 20 or higher and returns the eligible count and first ten map IDs without fetching packages. Deduct its reported usage before any subsequent pass. `--apply-radio-duration` means **live writes**, not a preview. No migration, replay or deployment is authorized by this document.

Only after separate approval, use one process outside nightly with the installed API's `TABLE_PREFIX` (`aerobeat-`), `BUCKET`, `STABLE_VERSION`, `STABLE_WEIGHTS`, `CONVERTER_VERSION` and `CONVERTER_PROFILE` in us-east-1. The runner blocks midnight to 6 AM ET and stops at midnight or the remaining time limit, whichever comes first. It selects at most 9,247 unindexed bases with package digests and uses `src/radio-duration-backfill.js` to set only missing values. It verifies every write immediately with a strong read and reports after ten. It stops on drift, failed requests or missing telemetry. A stopped write may have succeeded; investigate before any separately approved restart.

After deducting both Dec 25 inventories, the runner allows at most 4 hours 57 minutes, 86,734.5 read units, 150,000 write units including both indexes and 11,594,827,947 response bytes. The runner reserves capacity before each request, counts HTTP body lengths plus a 16 KiB header allowance and requests at most 32 MiB per package. It stops rather than using a partial package. Totals are for this pass only and exclude unknown costs of failed calls.

## Recommendation snapshot (Phase 1, offline candidate)

`src/recs-job.js` exports a separate Lambda handler for `{ "job": "recs" }`. It is not part of the API's nightly invocation. The proposed target uses the same nightly rule, a five-minute timeout, `TABLE_PREFIX` and the private `BUCKET`. Infrastructure and live use require separate approval.

The offline candidate also prepares private Radio schedules. Match the API build's selected presets, `STABLE_VERSION`, `STABLE_WEIGHTS`, `CONVERTER_VERSION` and `CONVERTER_PROFILE`. The job checks current takedowns and all 18 selected catalog entries, reads the analyzed base package for duration, and reports eligible seconds, pool seconds and slot count per station. It fills missing `stations/<date>.json` files for tomorrow and the following day without replacing an existing schedule. Coverage-only never builds schedules. Two failed broadcast days in the last week after the last successful play exclude a song. Retries and multiple reports on one day count once. Version mismatches and test accounts do not count. Stations mix in matching songs from the three most recent released calendar days unless the theme opts out. The cutoff follows `daily.releaseHourUtc` at build time, not the future broadcast date. Real package-read time against the five-minute limit and era-year input still need validation before rollout.

For Eras, use an approved local MusicBrainz release JSON dump and a JSON array of public `{artist,title}` catalog pairs. Stream `mbdump/release` through `scripts/radio-years.js` on the assigned Spark only. Use `set -o pipefail` and keep output only after both commands succeed: `tar -xOJf release.tar.xz mbdump/release | node scripts/radio-years.js songs.json > years.json`. This keeps only matching core artist, title and earliest recording first-release year, not tags or ratings. Matching ignores case and whitespace but preserves remix qualifiers. Missing dates stay unmatched. Set `RADIO_YEARS_FILE` to the local derived `years.json` file, never the dump. The job joins it against the current snapshot only when building missing schedules. Without a file configured, Eras stays off air. An unreadable or invalid JSON file stops schedule creation. No hosted API requests or automatic uploads.

- With `coverageOnly: true`, read only catalog and cached details. Count maps with a base chart and distinct valid map/version pairs. A map with no valid base hash counts as unversioned, never matched. Other map outcomes are absent, incomplete, mismatched, excluded or matched. This measures chart metadata, not package availability. It never reads activity or publishes. Missing details need a separate one-time fill; the nightly job never fetches or writes them.
- Normal operation reads completed plays over 30 days. Only distinct non-test athlete counts leave the aggregation step. Popularity averages saturating counts (count divided by count plus scale): athlete weight 2, scale 10; provider plays and downloads weight 1 each, scale 1,000. Omit missing signals, retain measured zeros. Unlike the existing on-request popularity rebuild, which counts non-test events carrying a song, this job counts only completed song plays. It does not change that rebuild.
- Publish schema version 1 gzip JSON under `recs/snapshot-YYYY-MM-DD.json.gz` using the UTC date. The file includes `date`, `builtAt`, `schemaVersion`, and object indexes `songs`, `artists`, `genres`. Match cached details to an exact base chart version. Exhausted batch reads and empty matches fail before publication. Prune older snapshots only after a successful write, retaining yesterday for fallback. A missed job or failed prune can leave older objects until the next successful cleanup.
- The API dependency `readRecsSnapshot(date)` returns parsed data or null. The ranker owns daily fallback, caching and live safety, package and version checks. The snapshot is not proof of current eligibility.

### One-time missing-detail fill (4cfzk.4)

This operator command is separate from the nightly job. Use Node 22.23 or compatible, the matching service checkout and one private working directory. `node scripts/recs-fill.js frozen.jsonl` checks the 9,636-pin input without network access. Only the approved run adds `--fill`. Keep the exact input and adjacent `.fill.sqlite` file together across restarts. The latter locks the lane and saves the proposed item before each conditional insert. Never start a second copy from another path. Reported request units are for successful calls in this process, not cumulative billing across restarts.

Existing keys are untouched. A new row requires the same version, complete fields and a successful ranged download check. `explicit` records the provider boolean or `"unknown"` when omitted. Omit legacy `nsfw` for unknown status. Radio and For You allow unknown ratings without treating them as clean. Confirmed explicit songs and legacy `nsfw: true` remain excluded. The first 40 unknown inserts used a legacy deny flag; startup removes it only under the exact undo condition and updates the saved undo payload. `declaredAi` describes AI use, not content safety. Restart rechecks earlier safety-only skips, never pending or inserted payloads. Invalid non-boolean flags are skipped. Throttling triggers backoff. Resolve other faults and rerun with the same inventory. The final coverage check measures the frozen keys, not the entire live catalog.

For authorized undo only, stop the writer, open the original inventory with the logged run ID and use `undoCommand` on its `undoItems()` entries. The delete condition requires the same run marker and exact details. Preserve any condition failure; never replace it with an unconditional delete.

### Bounded cache sample

`node scripts/recs-sample.js ranked.jsonl daily.jsonl` selects 400 distinct frozen chart pins without connecting to AWS. It orders IDs by SHA-256 for a reproducible sample independent of input order. The files contain `mapId` and `pin.sourceVersionHash`. Unpinned IDs are skipped; conflicting pins stop selection.

Only with separate approval, the `--read-sample` mode reads the selected `songinfo` keys in us-east-1. It waits two seconds between 20-key batches, never retries, and stops on throttling, unprocessed keys, missing capacity readings or a batch above 10 read units. Successful output is aggregate only. The result measures agreement with frozen pins, not current BeatSaver availability or coverage of unpinned maps.

## Nightly availability correction

Installed December7: corrected read-only readiness, one real priority-zero
package, and one narrow support-email Delivery all passed. The EC2 worker
terminated normally after idle; no persistent Spark worker was added.
The first natural scheduled nightly passed the December8 morning check (rt35s):
zero failures, and all eight current/NEXT daily metadata and package reads passed.
The catalog scan remains bounded; this is not whole-catalog regeneration.

Nightly alone resolves missing legacy cached availability through the existing
fresh BeatSaver metadata + ranged archive availability check. Explicit unavailable,
NSFW, tombstones and private providers remain excluded; network/unknown results fail
closed. Fresh probes share existing deadlines and are deduplicated per invocation.
Dry runs perform no metadata-cache, state, reservation, queue, delivery or launch
writes. The unrelated cached public Save/API predicate is unchanged. See
`ops/NIGHTLY-BACKFILL-RUNBOOK.md`; Backend2 owns separately authorized deployment and
actual installed dry/readiness verification. Source tests are not installed PASS.

## Nightly internal email

Nightly alerts now call only service `notify.opsNightly({text})`, with fixed
`aerobeat.workouts@gmail.com` recipient/subject and no marketing footer.
`NIGHTLY_ALERT_TO` is unused; no arbitrary recipient or transactional fallback
exists. The only new switch is actual boolean
`notify.opsNightly.email.enabled: true` through existing admin settings; keep
global email OFF. Existing SES provider, suppression and receipt events are reused.
Backend2 must selectively apply the narrow service patch onto paired37f60a6 and
bundle it into **both API and private SES receipt receiver** before testing actual
Delivery. See `ops/NIGHTLY-BACKFILL-RUNBOOK.md` for exact approved-test/readback
contract. Source tests do not prove live email; this child performs no cloud writes.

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

## Song scores (local adapter)

`createDynamoSocialStore().recordSong(key, athleteId, completionId, points, achievedAt, epoch)`
uses `song#<songId>` and an ISO UTC achievement time. One transaction records the
athlete's unique song completion and any changed scores. It returns `true` for a
new completion (including losses) and `false` for a replay. Use a distinct
completion ID for each song finish, not a shared playlist ID.

`get` and `query` expose `{sk, athleteId, points, achievedAt, epoch}`. `best#<athleteId>`
is the personal/Friends high score. `latest#<athleteId>` follows achievement time,
not arrival order. Only a newer finish can switch `global#<athleteId>` to a different
public epoch. Within that epoch even a delayed higher score counts. A null epoch
never publishes. Readers must check current consent and match the profile's
`globalEpoch` before displaying a stored public score. Conflicting writes retry
up to five times. Run `node --test test/song-store.test.js` offline with the mocked
DynamoDB client; this does not verify a deployment.

## Account achievements (source integration, not deployment)

The social adapter supplies `putIfAbsent(pk, sk, data)`: a native conditional
DynamoDB put that returns false only for an existing item, preserving its original
server date. Lambda composes `createAchievements` against this store. Durable
completion rows use an athlete-specific achievements partition, separate from
Friends data, and contain only the completion date (the stable run ID is hashed
into the item key). Free/Pro awards and UTC windows live in the service domain;
current paid/admin equipment permission remains distinct from earned ownership.
See the service README and `.plans/2026-12-03-achievements-api.md` for the API body
and integration responsibilities. `test/achievement-store.test.js` checks SDK
command construction and failure handling without real AWS. Deployment and live
Dynamo acceptance remain with the bsgen Lead; no new infrastructure is required.

## Friends ghosts (source/local build, not deployed)

Lambda composes the service's `createGhosts` with the existing social store,
blob store, capture presigner and current Friends graph, and passes it to
`createApi`. Ghosts use their own `ghosts/` object namespace, not diagnostic
captures. The service owns per-run consent, numeric-format validation, owner
listing/withdrawal, current paid-Friend authorization and under-13 account cleanup.
Private upload/download URLs retain the existing one-hour expiry; withdrawal
cannot recall already issued URLs or downloaded recordings.

This isolated review was built against service commit
`87ddd2b65948d28fefdfba4e8ec72ffc24388c6f` in `../.backend2-ghosts`, including owner
listing and under-13 cleanup. No service handler/store, worker, IAM or deployment
changes are included. No live AWS call or deployed acceptance is claimed.

`ops/deploy.sh` has no build-only option: do not run it for offline validation.
Its bundle options are Node 22, bundled ESM and the `createRequire` banner. For an
isolated service worktree, esbuild's CLI alias flag cannot remap relative imports.
Use this temporary build-process resolver instead, without editing sibling trees:

```sh
npm ci --ignore-scripts --no-audit --no-fund
mkdir -p dist/lambda .tmp # existing watchdog test needs this temporary parent
SERVICE_SOURCE="$PWD/../.backend2-ghosts" node --input-type=module <<'JS'
import { build } from 'esbuild';
import { resolve } from 'node:path';
import { writeFileSync } from 'node:fs';
const result = await build({
  entryPoints: ['src/lambda.js'], bundle: true, platform: 'node',
  target: 'node22', format: 'esm', outfile: 'dist/lambda/index.mjs',
  banner: { js: "import{createRequire as __cr}from'module';const require=__cr(import.meta.url);" },
  logLevel: 'warning', metafile: true,
  plugins: [{ name: 'explicit-service-source', setup(b) {
    b.onResolve({ filter: /^\.\.\/\.\.\/aerobeat-bsgen-service\// }, args => ({
      path: resolve(process.env.SERVICE_SOURCE, args.path.replace('../../aerobeat-bsgen-service/', ''))
    }));
  }}]
});
writeFileSync('dist/lambda/metafile.json', JSON.stringify(result.metafile, null, 2));
JS
node --check dist/lambda/index.mjs
(cd dist/lambda && zip -qX ../lambda.zip index.mjs)
npm test
```

The ignored bundle is `dist/lambda/index.mjs` (archive `dist/lambda.zip`);
`dist/lambda/metafile.json` records the actual inputs. The normal vendor suite
retains its existing sibling-service test imports and explicitly skips unavailable
AWS emulators. Local builds and offline tests do not establish S3/DynamoDB or
installed Friends-ghost behavior; the owner must run approved deployment and
live acceptance separately.

Offline validation on 2026-12-03: normal `npm test` passed all 107 cases after
creating the existing watchdog test's `.tmp` prerequisite. The unchanged suite
also passed all 107 cases with a temporary Node resolver redirecting sibling
service imports to the pinned worktree. Both runs explicitly skipped unavailable
AWS-emulator cases. The actual bundle contains 41 pinned service inputs, including
`domain/ghosts.js`, and no canonical sibling-service inputs. Syntax validation,
built Lambda OPTIONS preflight (204), and `bash -n ops/deploy.sh` passed. These are
source/local-build checks only, not an authenticated ghost flow or deployment.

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

## Private copyright inbox metadata (approved inbound C)

The new receiving address is **notices@dmca-inbound.aerobeat-workouts.com** in
us-east-1. This does not replace the registered agent's address or change root MX.
The existing Gmail mailbox remains the place where Derrick reads original mail.
The project receives only an arrival signal for human follow-up: no automatic
legal review, confirmation, rejection, removal or deadline decision.

`src/dmca-inbound.js` is a private SES receipt Lambda. SES invokes it synchronously
before any body action. It hashes the SES-assigned ID and writes exactly
`{incomingId, receivedAt}` into `aerobeat-social`, partition `dmca-inbound`, sort key
`receivedAt#incomingId`. It stores no sender, recipient, subject, headers, body,
attachment or raw-mail archive. Ordinary mail returns `STOP_RULE_SET`, including
large mail: it never depends on SNS's 150 KB body limit. No event/body logger,
public HTTP endpoint, mailbox credentials, OAuth or S3 mail action is provisioned.

### One-time Gmail forwarding confirmation exception

`DMCA_INBOUND_SETUP_RELAY` defaults to `off`. Only while explicitly `on`, and only
for exact `forwarding-noreply@google.com` to the exact owned inbound address with
SES SPF, DKIM, spam and virus verdicts all PASS, may the first Lambda continue to
the private SNS body action. The same Lambda receives Base64 MIME from that exact
SNS topic and rechecks sender, recipient, authentication and the live flag. It
relays the unchanged original as an `original.eml` attachment **only** to
`gambitgamesllc@gmail.com`, using the existing
`notifications@aerobeat-workouts.com` sender, `aerobeat-notifications` configuration
set and suppression check. The existing simple-body sender cannot attach an EML,
so this one-purpose raw-MIME sender retains those exact identity/recipient bounds;
it is not a general notification or forwarding feature.

Body handling is in memory only. No verification code is extracted, stored,
printed, pasted into chat or confirmed automatically. No project archive or dead
letter queue is created. SES/SNS/Lambda can transiently retry setup delivery;
turning the flag off also blocks queued SNS messages from being relayed. Only the
approved owned recipient mailbox receives the original setup email. A Google
message over 150 KB cannot use this setup route; normal legal mail remains
metadata-only regardless of size. Actual Google authentication/envelope shape,
attachment usability and manual Gmail confirmation still require the owner test.

Offline checks (no credentials, AWS operations or emails):

```sh
node scripts/run-tests.js all dmca-inbound.test.js
bash -n ops/deploy-dmca-inbound.sh
bash ops/deploy-dmca-inbound.sh --build-only
node --check ops/query-dmca-inbound.mjs
```

### Operator deployment and Derrick's manual setup

**bsgen only, with approved credentialed deployment:**

```sh
# Provision only the receiving subdomain MX and SES verification TXT, never root MX.
AWS_PROFILE=aerobeat DMCA_INBOUND_SETUP_RELAY=off bash ops/deploy-dmca-inbound.sh --provision-dns
# Enable the narrow setup exception only immediately before Derrick requests confirmation.
AWS_PROFILE=aerobeat DMCA_INBOUND_SETUP_RELAY=on bash ops/deploy-dmca-inbound.sh
# Immediately after Derrick confirms, close the exception.
AWS_PROFILE=aerobeat DMCA_INBOUND_SETUP_RELAY=off bash ops/deploy-dmca-inbound.sh
```

The deployment creates project-named private Lambda/role/log group/SNS topic and
SES receipt rule set/rule `aerobeat-dmca-inbound`. The first rule actions are
RequestResponse Lambda, Base64 SNS, then Stop Rule Set. SES and SNS invocation
permissions are limited to this account and exact rule/topic ARN. The SNS policy
permits only the SES receipt rule. The Lambda role can PutItem only in the
`dmca-inbound` partition and send only with the existing project identity/config
and exact owned recipient, plus suppression lookup and its own logs. It cannot
read the inbox, alter accounts or legal records, or use a shared admin token.
An existing foreign active SES receipt rule set or conflicting project rule order
stops deployment for owner review; the script never overrides it. DNS changes
are limited to subdomain MX `10 inbound-smtp.us-east-1.amazonaws.com` and
`_amazonses.dmca-inbound.aerobeat-workouts.com` verification TXT. Conflicting
records are not overwritten. Receiving-identity verification can remain pending
while DNS propagates; source deployment is not receiving-readiness proof.

Derrick's steps, once bsgen verifies receiving readiness and enables setup:

1. Sign into **gambitgamesllc@gmail.com**, the currently published registered-agent
   mailbox (existing free Gmail; no new mailbox). Open Settings → See all settings
   → Forwarding and POP/IMAP → Add a forwarding address. Enter
   `notices@dmca-inbound.aerobeat-workouts.com` and request confirmation. Do not
   change the published registered-agent address. Repeat for the existing
   AeroBeat Gmail only if Derrick also wants its copyright mail forwarded.
2. In the Gambit inbox, open the AeroBeat setup email and its `original.eml`
   attachment. Review Google's original confirmation and confirm manually only
   if it matches this request. Never send the code/link to an agent or paste it
   into logs/chat. Nothing in this code confirms the request for you.
3. Tell bsgen/Lead only that confirmation succeeded so they switch setup **off**.
   In the mailbox just configured, open the search-options icon. In **Has the
   words**, enter `DMCA OR copyright OR "[AeroBeat-DMCA]"`. Choose **Create filter**,
   select **Forward it to** the confirmed SES alias, then **Create filter**. Keep
   Gmail originals; do not select delete/archive, all-mail forwarding, or apply
   the filter to existing conversations. Keyword filtering is best-effort: Derrick
   still checks the original mailbox and spam folder for notices.
4. bsgen sends the approved owned forwarded fixture and verifies an opaque
   ID/time appears while no body is stored or relayed with setup off. Parent owns
   the human follow-up: target two business days, reviewer Derrick, no staffed24x7
   claim. Actual forwarding selection and installed delivery remain manual gaps.

The parent owns adding `[AeroBeat-DMCA]` to existing outbound copyright subjects.
The public form still has only its in-page receipt; this adds no acknowledgement
email. The protected review queue remains the reliable review path. Parent and
Coordinator must install the actual 15-minute read-only queue watch; this query
script alone is not a running watcher or a new mailbox/service framework.

### Read-only watchdog seam

`ops/query-dmca-inbound.mjs` is the single CLI for both queues. Each call makes
two bounded, consistent DynamoDB Queries and prints:

```json
{"inbound":{"items":[{"incomingId":"<64hex>","receivedAt":"<ISO UTC>"}],"nextCursor":null},"webQueue":{"items":[{"id":"<project notice ID>","status":"received","receivedAt":"<ISO UTC>"}],"nextCursor":null}}
```

Web rows come only from `dmca` keys beginning `notice#`, filtered to
`status=received`. `id` is the existing project notice ID (`d.id`), not claimant
identity. The provider projection requests only `d.id`, `d.status`, `d.receivedAt`:
claimant contacts, work descriptions and bodies are never retrieved. Inbound
rows remain only opaque ID/time. No Scan, writes, legal actions or admin token.

`--limit` is 1–100 per queue (default 50). `--since` restricts only inbound time.
Continue inbound pages with `--cursor`; continue web pages with `--web-cursor`.
Drain each independently until its cursor is null; an empty filtered web page
can still have a next cursor. Each call reads both queues, so ignore repeats from
an already-drained queue while paging the other. Cursors are page continuation,
not subscriptions. Every 15-minute poll starts fresh and drains both queues;
compare namespaced IDs (`inbound:<incomingId>` / `web:<id>`) against known IDs.
This also finds delayed receipts instead of losing them behind a timestamp-only
watermark. The parent persists only seen IDs across restarts; no `--state` file
feature is added here. Parent/Coordinator own the timer, ID deduplication and
phone relay; this source starts no timer or agent.

```sh
AWS_PROFILE=aerobeat-inbox-readonly node ops/query-dmca-inbound.mjs --since 2026-12-03T20:00:00.000Z --limit 50
```

The watchdog identity needs only `dynamodb:Query` on
`arn:aws:dynamodb:us-east-1:<account>:table/aerobeat-social`, restricted with
`ForAllValues:StringEquals:{"dynamodb:LeadingKeys":["dmca-inbound","dmca"]}`. It needs
no SES, SNS, mailbox, other-partition, Scan or mutation access. Output contains
only project IDs/status/timestamps and safe pagination keys. A source-only test cannot establish a
working Gmail filter, DNS, SES receipt rule or staffed response process.

### Coordinator's 15-minute poll and acknowledgment

`ops/poll-dmca-watchdog.mjs` drains both metadata feeds and compares them with a
private local ID-only state file. It prints `checkedAt`, `newWebNotices` (ID/time),
`newIncomingMail` (opaque ID/time) and counts. It does not send alerts or advance
state during a poll: a failed phone/Coordinator handoff must not lose an alert.
The Coordinator owns the Derrick relay and delegated the native15-minute timer,
polls and exact-snapshot acknowledgment to DMCA Lead8f8 on Dec3. The actual
Query-only profile `aerobeat-inbox-readonly` is configured and verified; it stores
only a role/source-profile reference, no copied keys. Use the owning Lead's state
and never create a competing timer or acknowledgment stream. Installed receiving,
human Google confirmation, relay-OFF and one actual published-Gmail filter test
are recorded in `ops/evidence/dmca-inbound-installed-20261203.json`; see
`ops/DMCA-RUNBOOK.md` for the current operation. These results do not imply24x7 staffing.

From this repo, with the approved read-only profile:

```sh
mkdir -p .tmp
AWS_PROFILE=aerobeat-inbox-readonly node ops/poll-dmca-watchdog.mjs --state .tmp/dmca-watchdog-state.json > .tmp/dmca-watchdog-poll.json
```

If both new arrays are empty, do not alert. Otherwise the Coordinator asks Derrick
to review the new notices/mail, using the native phone tool and its normal budget.
After successful routing (or explicit human review of the identified items),
acknowledge exactly that saved snapshot:

```sh
node ops/poll-dmca-watchdog.mjs --state .tmp/dmca-watchdog-state.json --ack .tmp/dmca-watchdog-poll.json
```

Only acknowledgment writes local seen IDs, atomically; no AWS records, email or
settings are changed. Do not acknowledge on query/alert failure. Do not run
concurrent owners or overwrite a snapshot before acknowledgment. State contains
only web/inbound ID arrays, no body, sender, contact or credential; it stays out of
Git in `.tmp`. Restart with the same state. First poll reports existing received
items too; never silently baseline unresolved real notices. Owned synthetic test
items may be acknowledged only when their operator confirms they are test data.
This command and source tests alone are not a running watcher or Gmail coverage.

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
- **Predeploy guard:** `ops/guard-predeploy-daily.mjs` runs before any cloud mutation or deployment build. It checks the actual candidate service's default generator fingerprint against the December 1 catalog fixture, then requires today's and tomorrow's daily IDs to have valid metadata and successful actual package GETs. See the paired-deploy command below.
- **Post-deploy guard:** `ops/guard-scheduled-packages.mjs` retains the broader approved/scheduled-playlist metadata check. It does not fetch package bodies and does not replace the predeploy guard.
- **Bucket:** lifecycle (transient audio 1 day, captures 90 days, abort uploads) and CORS for capture uploads are set by `deploy.sh`.
- **Other live E2E scripts:** `ops/e2e-curation.sh`, `ops/e2e-roles.sh`, `ops/e2e-rating-capture.sh` (dev accounts from Secrets Manager `aerobeat-dev-accounts`). Live runs still require their existing authorization.
- **Retired December6:** the legacy music and playlist live E2Es were removed because their setup AND cleanup replaced the shared production Cognito client's return URLs and other settings. They are no longer supported entrypoints. No replacement live workflow is shipped here; source tests are not new live music/playlist proof. The focused check is `node scripts/run-tests.js all retired-e2e-entrypoints.test.js`; it only checks that the retired files are absent and makes no AWS call.
- **My Music storage:** Library audio is stored per athlete at `library-audio/<athlete>/<sha256>.<ext>`: private (served only by short-lived presigned URL) and deliberately outside every lifecycle rule, so it never expires. `upload-meta/<sha256>.json` tells the generator where one copy of the file is.
- **Manual Spark backfill:** `ops/spark-backfill.sh start|stop|status`, `ops/enqueue-backfill.mjs` retain the older manual priority-zero path. Approved nightly source integration now admits at most eight default-only submissions per release-calendar night through the existing on-demand EC2 launcher, once Backend2 verifies compatible worker pins and MIN_PRIORITY=0. No always-on Spark or new timer is added. See `ops/NIGHTLY-BACKFILL-RUNBOOK.md` for bounds, actual release-calendar current/NEXT readiness GETs, existing ops/notification alerts, metastore resume state and the separately authorized installed checks. This is source integration, not a deployed-nightly claim. Chart sweep: `ops/sweep-charts.mjs`, `ops/fix-chart-sweep.mjs`.

### Required before a custom paired API deploy (Backend2)

The normal deploy bundles `src/lambda.js` with its fixed relative sibling service
imports. Its guard selects that same real service root, not a `SERVICE_SOURCE`
environment override which esbuild would ignore. A custom staging/resolver build
must instead check **the exact service tree its bundle will use** immediately
before its separately authorized deployment:

```sh
# Set this to the service root actually selected by the paired build/resolver.
# Do not point it at canonical main when the bundle uses an isolated worktree.
SERVICE_SOURCE=/absolute/path/to/actual-staged-aerobeat-bsgen-service
AWS_PROFILE=aerobeat node /home/derrick/.dsh/projects/aerobeat/aerobeat-vendor-aws/ops/guard-predeploy-daily.mjs --service-source "$SERVICE_SOURCE"
# Continue the separately approved paired deploy ONLY on exit 0 (use && or set -e).
```

Pass the same `STABLE_VERSION` and `STABLE_WEIGHTS` as the candidate Lambda when
nondefault (defaults are the catalog's 1.5.3 and pinned weights). `API` optionally
selects the API base; `ADMIN_TOKEN` optionally supplies an existing admin token,
otherwise the command reads the existing token from Secrets Manager using the
selected AWS profile. Never print or commit the token.

The guard only imports candidate identity code and makes read-only secret/API
GETs. It does not deploy, build/write a ZIP, queue generation, repair packages,
change Lambda environment or touch caches. It deliberately omits analysis options
when normalizing the candidate recipe. The expected legacy fingerprint is
`ae4c76432d1613a7e10a671be4e0b86adb64601d709f2530dc08e704cb732080`, verified against
`ops/chart-sweep-2026-12-01-rows.json`. Today's date comes from the API's daily
release calendar, not the operator's timezone. It requires `daily-<today>` and
`daily-<tomorrow>` (no archive fallback), checks every distinct song's default
metadata and downloads/parses its converted package. A missing day, cache miss,
non-2xx, invalid JSON or malformed response fails closed. A known live failure
must be repaired by its owner, not bypassed; it does not prevent landing guard
source. A pass protects this predeploy boundary, not subsequent installed behavior.
The existing post-deploy check remains required.

Focused offline regression: `node scripts/run-tests.js all predeploy-daily-guard.test.js`.
The local mock HTTP checks both dates and actual GETs, candidate-source mismatch,
response failures, and source ordering before cloud commands/build steps.

## Capped recording analysis

The on-demand CPU runtime has a hard project-wide **$10/month analysis-compute cap**, one active model and no idle tasks. Finalization, cleanup, storage and playback are separate from that cap. The real December4 dense-sampling benchmark passed two60-minute views:3603 total billed model seconds, about$0.09882 nominal Fargate analysis compute ($0.100884 conservative budget charge). Finalization/cleanup added about$0.00533 nominal compute.

See `ops/RECORDING-ANALYSIS-RUNBOOK.md` and `ops/evidence/recording-cloud-full-two-view-20261204.json`. This validates the controlled loopback API/S3/Batch runtime, not production-client activation, physical-camera accuracy or an AWS invoice. The production API remains unchanged.
