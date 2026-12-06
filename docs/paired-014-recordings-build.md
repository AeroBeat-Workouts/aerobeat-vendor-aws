# Frozen 0.1.4 plus recordings — source/local build

This lane merges the two frozen histories. It does not deploy or change AWS, IAM,
provider configuration, identities, data or worker infrastructure. The original
0.1.4 and recording artifacts remain intact. Production approval, backup, rollback
and installed checks belong to the release owner.

## Inputs

`scripts/paired-014-roots.mjs` contains the exact approved source pins and selects
only the dedicated detached service, AWS, Cognito and Stripe worktrees. The service
and AWS histories must each contain both approved frozen parents. Cognito and
Stripe must equal their original 0.1.4 pins. The build rejects tracked dirty source
and rejects newer consent modules or canonical sibling source in the bundle.
Installed third-party dependencies reuse the existing recording SDK installation;
the generated input snapshot records the actual bytes consumed by esbuild.

## Checks and one artifact

From the merged service root, run the complete existing check with the pinned
loader (not the unstable sibling HEADs):

```sh
NODE_OPTIONS="--import=/home/derrick/.dsh/projects/aerobeat/.paired-014-recordings-aws/scripts/paired-014-loader.mjs" npm run check
```

From this AWS root:

```sh
node --import ./scripts/paired-014-loader.mjs scripts/run-tests.js
node --test ops/recording-worker/production-runtime.test.mjs
node scripts/build-paired-014.mjs
```

The last command replaces this task's candidate at the single final path
`dist/paired-014-recordings.zip`, containing root `index.mjs`. It does not touch
original frozen 0.1.4 or recording artifacts. Its neighboring
`dist/paired-014-recordings/` directory records the actual esbuild metafile, complete
input hashes/source tuple, and artifact size plus hexadecimal/base64 SHA256.
The actual Node22-target bundle is imported and checked for OPTIONS204, protected
self-data/recording routes and unconfigured private Batch handling before archiving.
These offline checks do not establish installed IAM, S3, Cognito, Stripe, worker,
Batch, Scheduler or provider behavior. Unavailable AWS emulator cases remain skips.

## Runtime and configuration

The ZIP exports the existing `index.handler`. HTTP uses the existing API with BOTH
0.1.4 self-account rights and recording routes. Private `aws.batch` terminal events
reach the same recording runtime instance before HTTP routing. Existing nightly
account-removal retries remain; recording cleanup jobs use the existing worker CLI.

Existing 0.1.4 auth, Stripe, capture and chart-bucket settings are unchanged.
Self-account deletion additionally awaits the existing recording cleanup before
billing/identity finalization. Account export includes owned recording session and
personal-analysis metadata from the same private athlete snapshot. Physically
existing owned source chunks and saved clips receive the recording adapter's
existing five-minute private byte links, appended to the usual file inventory.
Missing/already-cleaned source bytes do not receive dead links. Capture, library
and ghost grants keep the original chart-bucket seam and lifetime. Full recording
removal erases participant/derived-analysis fields and owned media while retaining
the shared financial/cost ledger and existing durable late-PUT cleanup.
Recording activation uses a separate `RECORDINGS_BUCKET`, never the chart `BUCKET`.
It requires the existing recording deployment's:

- `RECORDINGS_ANALYZE_QUEUE_ARN` and `RECORDINGS_ANALYZE_JOB_DEFINITION_ARN`;
- `RECORDINGS_FINALIZE_QUEUE_ARN` and `RECORDINGS_FINALIZE_JOB_DEFINITION_ARN`;
- `RECORDINGS_SCHEDULE_GROUP`;
- `RECORDINGS_DEADLINE_ROLE_ARN` and `RECORDINGS_CLEANUP_ROLE_ARN`.

Optional `RECORDINGS_STATE_PREFIX` defaults to `workout-recording-state/`. The worker
uses `BUCKET` and `AEROBEAT_RECORDING_STATE_PREFIX`; if customized, its prefix must
match the API's. Analyze requires the existing real Python/model image configuration.
No alternate runtime or infrastructure has been added by this merge.

The approved recording limits remain 4GiB total, 8MiB/chunk, 8192 chunks/view and
60 minutes logical duration; playback grants remain five minutes. Analysis keeps
the original global single-job and finite-cost admission, trusted provider resource
billing, deadline and uncertain-submit behavior. Finalization and cleanup remain
independent of analysis-budget refusal. Detailed existing runtime/worker/role
requirements remain in `docs/workout-recording-storage.md` and
`ops/recording-worker/README.md`.

The release owner must separately confirm the existing recording driver/job
infrastructure, exact production configuration and paired rollback before any GO.
This source/local task does not apply the CSP proposal or authorize a deployment.
