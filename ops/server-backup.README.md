# Server application-data backup and restore

`server-backup.mjs` copies the application S3 bucket and all eight deployed
DynamoDB tables to a local directory. It is separate from `beatsaver-mirror.mjs`,
which archives upstream BeatSaver releases and cannot restore the application.

**Active (2026-12-03):** the first backup is on cookie's internal NVMe at
`/home/derrick/aerobeat-backup/latest`: 8,788 objects and 9,155 rows across eight
tables, about 1.8 GiB. All receiver files match the source by checksum. The real
restore routine restored the snapshot into isolated local filesystem destinations
and validated object SHA-256/counts. This is not an AWS restore or point-in-time
recovery test. No production cutover was performed.

The pico user timer is enabled for **02:30 America/New_York**; the next run at
activation was December 4, 2026, 02:30 EST. User services persist after logout
(`Linger=yes`). Cookie had 356 GiB free after the first copy. The first transfer
used the Coordinator's registered AeroBeat claim after Apex finished normally. Derrick's destination is cookie's **internal NVMe**, at
`/home/derrick/aerobeat-backup`, outside `~/.dsh/projects`. Do not use T9 or any
external SSD/USB drive. Chip's Coordinator approved this destination with at least
100 GB free remaining. The reported internal capacity is 938 GiB total, 533 GiB
used, 358 GiB free; verify current free space before each run. The owning
Coordinator coordinates cookie access with chip and approves the first bulk run.
Capacity matters more than speed. No drive repair is part of this work.

## Contents and exclusions

Each successful run creates a new complete logical snapshot. The previous snapshot
is never changed or deleted. Unchanged finalized objects are hard-linked from
matching previous snapshots or interrupted runs under the same root; new/changed
objects stream to temporary files, then rename before indexing. Original keys,
ETag, last-modified time, size, SHA-256 and content headers/metadata are recorded in
`objects.jsonl`. Hashed filenames prevent S3 keys becoming local paths. DynamoDB
records stream to one JSON Lines file per table. Raw DynamoDB values preserve
large numbers and binary values without a lossy JavaScript-number conversion.

Tables: `catalog`, `queue`, `takedowns`, `usage`, `athletes`, `meta`, `activity`,
`social`, with a configurable common prefix (default `aerobeat-`). Pagination is
used for both S3 listings and every DynamoDB scan, including empty scan pages.

The exclusions follow the actual deployment and service storage:

- `ops/deploy.sh` stores admin, Stripe and session-signing keys in Secrets Manager.
  The backup does not call Secrets Manager, Cognito, Lambda, IAM, STS or filesystem
  credential/configuration export APIs. AWS SDK credential resolution is used only
  to authorize S3 and DynamoDB requests; credential values are never exported.
- `src/index.js` stores service settings at `meta` / `pk=settings` / `values`.
  Only numeric and boolean knobs are exported. All `notify.*` settings are omitted,
  including the private `notify.postalAddress` and sending-enabled switches used by
  service `src/domain/notify.js`. Secret/token/password/credential/private/API-key
  setting names are also omitted. Unknown string/object settings are deliberately
  not copied; review any future nonnumeric public setting before adding support.
- All `meta` rows with `pk=kv#…` are omitted: these contain device/user sign-in codes
  from service `src/domain/device-auth.js`.
- Social `sk=smspending` rows contain SMS verification codes and are omitted.
  Both `pk=invite#…` and `sk=invite#…` rows are omitted: the latter is the reverse
  index containing the same bearer invite token (`src/domain/friend-graph.js`).
- Athlete records, user notification preferences, phone/contact information,
  consent/opt-out history, transactional messages, copyright records and private
  uploaded audio **are application data and remain included**. This is not a public
  archive or a general detector for secrets embedded in arbitrary user content.

No local environment files, credentials, private keys, machine configuration,
Cognito passwords or Secrets Manager values are copied. S3 current objects are
copied, not historical versions, delete markers, object ACLs/tags, bucket policy,
CORS/lifecycle rules or infrastructure. The existing worker-code source archive is
included because it is in the application bucket (its publisher includes source,
not environment or credential files). Database indexes/schema and TTL configuration
come from the normal infrastructure provisioning, not the exported data.

Snapshots contain private application data. Directories are created mode 0700 and
files 0600; keep the internal-disk destination access-controlled. This tool does not
encrypt snapshots or manage retention. The first run needs a full copy. Later runs
reuse local cached objects and need room for changed/new bytes and fresh table snapshots;
unchanged object files share storage through hard links. Retention/removal is a
separate operator action. Treat all completed object files as immutable.

## First live backup, only after internal-disk verification

Use Node 22+ and the repository's installed dependencies on **pico**, which already
has the approved `aerobeat` AWS profile. Cookie has no AWS CLI/profile deployment;
do not copy credentials there. Run AWS source reads on pico, then transfer only
the sanitized snapshot to cookie over SSH. The parent owns the transfer wrapper;
it is not implemented by this CLI. Do not copy credentials into the backup root,
SSH transfer or command arguments. The profile needs `s3:ListBucket`, `s3:GetObject` for the application bucket and
`dynamodb:Scan` for the eight source tables, not secret/configuration permissions.
Normal AWS transfer/read charges apply; do not launch unapproved bulk exports.

**Current operation is live and best-effort.** The API owner confirms there is no
guaranteed quiet writer window; do not stop production or change settings for this
backup. Nightly scans do not become atomic merely because traffic appears idle.
A guaranteed coherent recovery point would require a separately approved
write-quiescent maintenance window:
pause API mutations/uploads, GPU/backfill workers and nightly writers, and drain
in-flight writes. **This command does not pause production for you.** Strongly
consistent scans are used, but neither the scans nor the cross-service copy are a
point-in-time transaction. With writers active, the result is only a best-effort
copy: a later database record could refer to a blob not present in that snapshot.
Record the maintenance window outside the private data, then resume writers after
the command finishes or fails.

On cookie, verify `/home/derrick/aerobeat-backup` resolves to the internal NVMe,
not a symlink/bind mount to T9 or another external disk. Keep at least 100 GB free
**after** the incoming copy. Do not place the backup inside `~/.dsh/projects` or
`/mnt/dsh-volume`. Mount and capacity checks belong to the Coordinator:

```sh
findmnt --target /home/derrick/aerobeat-backup
lsblk -o NAME,TYPE,TRAN,SIZE,MOUNTPOINTS
df -h /home/derrick/aerobeat-backup
```

The source inventory reported approximately 1.7 GiB in 8,788 chart-bucket objects,
1.5 GiB in 2,410 site-bucket objects, and 8.2 MiB across the eight DynamoDB tables.
The current command covers the chart/application bucket plus those tables; the
site bucket is not silently included by inventory. The parent decides whether
static site artifacts need separate backup rather than redeployment from source.

After authorization, run from this vendor repository **on pico**, using an existing
pico-owned temporary staging directory selected by the parent:

```sh
# PICO_STAGING must be an existing absolute scratch directory, not cookie storage.
AWS_PROFILE=aerobeat node ops/server-backup.mjs backup \
  --root "$PICO_STAGING" \
  --bucket aerobeat-charts-843645575621 --prefix aerobeat- --region us-east-1
```

The parent-owned wrapper then copies only the completed snapshot via `rsync` over
SSH to `/home/derrick/aerobeat-backup/.partial-transfer-SNAPSHOT` on cookie. Retain
interrupted transfers for resumption. After a successful checksum comparison,
rename it to the final snapshot name on cookie. Retain at least the latest completed
pico snapshot in the same root for automatic reuse on the next run. Remove older owned staging
snapshots only under the chosen retention policy after successful publication. Do
not copy `.aws`, environment files, home or repository directories. Cookie needs
neither an AWS installation nor AWS keys.

The CLI's general default remains `~/aerobeat-backup` on whichever host executes
it; the pico-to-cookie strategy therefore **must supply `--root` for pico staging**.
The directory must already exist. The CLI does not detect hardware or verify mounts.
`--root` remains configurable for a separately approved future NAS destination,
not permission to use an external SSD/USB drive now.

Success prints the completed snapshot path and exits 0. Its `manifest.json` gives
start/end time, object count, per-table exported counts and excluded-row counts.
A new unique snapshot directory is published only after every export finishes.
Failures exit nonzero and leave `.partial-*`; rerun to create a new snapshot, never
restore partial directories. No source records or source objects are modified.
Failed partial directories can be removed later after investigating the failure.
Errors intentionally do not print raw AWS responses, record bodies or credentials.

## Pico-to-cookie wrapper and nightly timer

`ops/server-backup-cookie.sh` uses the existing pico AWS profile and copies only the
sanitized completed snapshot. It checks cookie's internal NVMe and leaves at least
110 GiB free before transfer (100 GiB reserve plus incoming-data allowance).
Transfers are capped at 10 MiB/s and run at idle I/O priority. A failed transfer
resumes the same pending snapshot; successful snapshots are never overwritten.
Both hosts retain hard-linked snapshots. Retention is operator-managed; the wrapper
stops when the reserve would be breached rather than deleting history.

Install reviewed scripts on pico in `~/.local/lib/aerobeat-backup/` and link its
`node_modules` to the existing installed vendor dependencies. Do not copy AWS
credentials or repository/home trees. Install the supplied `ops/systemd/` service
and timer in `~/.config/systemd/user/`. After the coordinated first transfer:

```sh
systemctl --user daemon-reload
systemctl --user enable --now aerobeat-server-backup.timer
systemctl --user list-timers aerobeat-server-backup.timer
journalctl --user -u aerobeat-server-backup.service
```

The timer runs at **02:30 America/New_York**, including daylight-saving changes.
Before an overlapping heavy Apex batch, coordinate with cookie Root and stop the
timer; re-enable afterward. Do not interrupt an active healthy Apex case to run a
backup. To stop future runs without deleting snapshots:
`systemctl --user disable --now aerobeat-server-backup.timer`.

A future NAS changes only the reviewed transfer destination/mount check, not the
snapshot or restore format. No NAS is configured by this change.

## Incremental object reuse

No new flag is needed. Every backup scans matching completed snapshots and
`.partial-*` runs under `--root` for reusable indexed objects, preferring newer
runs. An optional `--previous` can also nominate a snapshot outside that root:

```sh
AWS_PROFILE=aerobeat node ops/server-backup.mjs backup \
  --root "$PICO_STAGING" --previous "$PREVIOUS_SNAPSHOT" \
  --bucket aerobeat-charts-843645575621 --prefix aerobeat- --region us-east-1
```

Each cache candidate's manifest must match the source bucket/table prefix. For
each key in a fresh paginated S3 listing, matching ETag, last-modified time and size
allow reuse. The prior final file must exist with the expected size. It is
hard-linked into the new snapshot without an S3 GET or full rehash; restore still
checks its recorded SHA-256. ETag is an opaque change identifier, not an MD5 checksum.
Missing/size-mismatched files, changed/new objects, older indexes without the
required identity fields, or files on another filesystem are downloaded instead.
Do not edit linked object files: that would mutate every snapshot sharing the inode.

Every run freshly exports all eight DynamoDB tables, even when every object is
reused. Old scan cursors/pages are never resumed. Keep the write-quiescent window
for a coherent cross-service snapshot. `manifest.json` includes `reusedObjects`.
Each completed directory remains independently restorable; no shared object pool
is needed. The new snapshot records only keys currently listed in S3. Removed keys
remain in historical snapshots until retention/takedown policy removes them.

Keep the pico staging root between runs. Each run starts with an incomplete
manifest identifying its source. An object downloads to a `.part` filename, then
renames to its final name **before** a complete index row is appended. A retry can
therefore reuse finalized indexed bytes from an interrupted run without linking
an object still being written. Malformed partial index rows are skipped; unindexed
files and `.part` downloads are never reused. Partial runs remain non-restorable.
Fresh table scans always start from the beginning, never from partial table files.

There is no byte-range resumption of an interrupted object GET. Parent-owned
`rsync --partial --link-dest` transfers separately resume network copies and
preserve shared storage on cookie. Neither transfer orchestration nor retention
is implemented by this Node CLI.

## Restore procedure (isolated recovery first)

Restore is an import, not a merge/reconciliation tool. Use fresh, empty, private
resources with **both a different bucket name and a different table prefix**.
The command refuses the original names even with confirmation. Do not point it at
another live environment. Keep all API writers, dispatchers and GPU workers off
throughout recovery so restored queue/notification records cannot trigger work or
messages. Restore uses sequential puts; it never deletes destination data.
Identical reruns overwrite the same keys safely, but records already present and
absent from the snapshot would remain. Do not reuse a target for a different
snapshot; recreate empty targets instead.

1. Select a completed snapshot from a known quiescent window. Keep the original
   untouched. Preserve the source account/region infrastructure definitions.
2. In an approved AWS recovery environment, provision a new private bucket and
   tables. The table helper supplies the actual deployed keys and indexes. Example
   names below are placeholders to replace with a unique recovery target:

   ```sh
   export AWS_PROFILE=aerobeat AWS_REGION=us-east-1
   aws s3api create-bucket --bucket YOUR-UNIQUE-RECOVERY-BUCKET
   aws s3api put-public-access-block --bucket YOUR-UNIQUE-RECOVERY-BUCKET \
     --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
   node --input-type=module -e '
   import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
   import { ensureTables } from "./src/index.js";
   const names = Object.fromEntries(["catalog","queue","takedowns","usage","athletes","meta","activity","social"].map(n => [n, "recovery-aerobeat-" + n]));
   const c = new DynamoDBClient({ region: "us-east-1" });
   try { await ensureTables(c, names); } finally { c.destroy(); }
   '
   # Wait until all eight tables are ACTIVE before importing.
   aws dynamodb update-time-to-live --table-name recovery-aerobeat-social \
     --time-to-live-specification Enabled=true,AttributeName=exp
   ```

   Bucket creation above is for us-east-1; other regions need the appropriate
   location constraint. Configure lifecycle, CORS, project tagging and permissions
   from the reviewed deployment definitions for the recovery names. Do not run the
   production deploy script blindly: it targets production and installs schedules.
3. Run the restore on an authorized AWS-equipped machine such as pico, using a
   profile authorized only for recovery resources. If necessary, copy only the
   selected sanitized snapshot back from cookie into owned local staging; never
   move credentials to cookie. Set `RESTORE_SNAPSHOT` to that local snapshot path:

   ```sh
   AWS_PROFILE=aerobeat node ops/server-backup.mjs restore \
     --snapshot "$RESTORE_SNAPSHOT" \
     --bucket YOUR-UNIQUE-RECOVERY-BUCKET --prefix recovery-aerobeat- \
     --region us-east-1 --confirm-restore
   ```

   Required writes: `s3:PutObject` (including multipart upload),
   `s3:AbortMultipartUpload` and `dynamodb:PutItem` on recovery resources. Each
   object's size and SHA-256 are checked before upload; large objects use streaming
   multipart upload. Table counts and object count must match the manifest for exit
   0. SDK transient retries are bounded by its normal retry policy. There is no
   automatic infrastructure creation or production cutover.
4. If import fails, earlier target writes can remain. There is no rollback or
   all-files preflight transaction. Repair the cause and rerun the same snapshot,
   or discard/recreate the isolated resources. A failure does not affect the
   original production resources or the local snapshot.
5. Before any cutover, point an isolated service at the recovered resources and
   verify a known stored chart, durable audio, a playlist, athlete/library
   authorization and a takedown. Review queue leases/jobs and expired TTL records
   before enabling workers. Confirm copyright deletions since the snapshot are
   reapplied; never re-serve removed audio merely because an old backup contains it.
   Notifications remain disabled: global notification settings and secrets were
   not restored. Restore private settings/keys through the separately authorized
   secret-management procedure, not by adding them to a backup.
6. Authentication identity infrastructure (Cognito) and secret provisioning are
   separate recovery dependencies. Athlete IDs/references in these tables are not
   a Cognito password/user-pool backup. The API/deployment owner decides recovery
   validation and cutover; this tool never deploys or switches production.

## Focused local tests

```sh
node --test test/server-backup.test.mjs
```

The focused tests exercise pagination (including empty first DynamoDB pages),
credential/notification exclusions including both invite indexes, interrupted
exports, immutable snapshots and safe reruns, raw number/binary preservation,
checksums, isolated-target guards, streamed multipart completion/abort, and a real
CLI restore subprocess sending AWS SDK requests to a local synthetic HTTP protocol
server. No real AWS resources, credentials, drive health, NAS mount, authentication
recovery or deployed acceptance are exercised. These are local source/CLI tests,
not evidence that a live restore has already succeeded.

The `.mjs` test extension deliberately avoids the repository's custom `.test.js`
runner importing native Node tests and exiting before they complete. Suggested
package script for the owning integrator (not changed in this lane):
`"test:server-backup": "node --test test/server-backup.test.mjs"`.
