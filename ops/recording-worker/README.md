# Portable CPU recording-worker image

This builds a generic, one-shot Node CLI container with the local Python pose analyzer. It does not deploy anything or choose paid compute. There is no Lambda runtime interface client, HTTP server, queue poller, GPU runtime or infrastructure here.

## Build locally

Requires Node22, Docker access, prepared service/vendor source and the existing official model. From the vendor repository:

```sh
node ops/recording-worker/build.mjs \
  --service-dir /absolute/path/to/.backend2-integration \
  --vendor-dir /absolute/path/to/vendor-working-tree \
  --model-path /absolute/path/to/.form-recording-host/dist-integration/assets/mediapipe/pose_landmarker_lite.task \
  --tag aerobeat-recording-worker:review
sh ops/recording-worker/smoke.sh aerobeat-recording-worker:review
```

The service must contain `scripts/analyze-workout-video.py`, `scripts/workout_pose_metrics.py`, `scripts/workout-video-analysis-requirements.txt` and `src/domain/workout-video-analysis.js` (module source6dd0c7f plus runtime pins920d28d). The build script creates and removes its own temporary context. It copies only:

- The application entrypoint and processor, when present, and their literal relative JavaScript import closure under the two source roots.
- The analyzer wrapper and the two explicit Python worker files above.
- The exact CPU requirements, isolated SDK manifest/lock, Dockerfile, smoke script and pinned model.
- Minimal ESM package metadata and repository licenses when present.

It never copies whole repositories, root `node_modules`, root package file-dependencies, `.git`, `.env`, credentials, `.venv`, customer data, audio or video. Computed imports and non-JavaScript local imports are not staged; add a concrete needed source explicitly if the actual application introduces one. An unresolved literal source import fails the build preparation. The command only builds; it never pushes an image or runs a job.

## Runtime contents

- `python:3.12-slim-bookworm`, with the Node22 executable from `node:22-bookworm-slim`.
- ffmpeg/ffprobe and their Debian runtime libraries; explicit MediaPipe CPU delegate, not a GPU workload.
- Python `/opt/venv/bin/python`; model `/opt/aerobeat/models/pose_landmarker_lite.task`.
- All18 exact Python pins from the service requirements, installed with `--no-deps`. OpenCV-headless intentionally substitutes for MediaPipe's declared contrib distribution; `pip check` is therefore not claimed clean. Actual imports/decode/model execution are the acceptance check.
- Only DynamoDB/S3 SDK clients, DynamoDB document helpers and S3 presigning from the existing vendor dependency set. Their own package/lock lives here, avoiding root dependency conflicts.

The model must have SHA-256 `59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a` (actual existing asset5,777,746bytes). Both staging and image build check it; nothing downloads a replacement. The official Google Pose Landmarker Lite float16/1 model card declares Apache2.0: https://developers.google.com/static/ml-kit/images/vision/pose-detection/pose_model_card.pdf .

The image uses UID/GID10001, `/tmp` for scratch, `HOME=/tmp` and `MPLCONFIGDIR=/tmp/matplotlib`. Defaults exposed for application composition are `AEROBEAT_RECORDING_PYTHON=/opt/venv/bin/python` and `AEROBEAT_RECORDING_MODEL_PATH=/opt/aerobeat/models/pose_landmarker_lite.task`. These are paths, not credentials. Application storage/environment flags remain owned by the entrypoint author.

## Application entrypoint and storage handoff

Image layout is `/app/aerobeat-vendor-aws` and `/app/aerobeat-bsgen-service`. The image has an empty `ENTRYPOINT` and this default exec-form `CMD`:

```text
node /app/aerobeat-vendor-aws/src/recording-worker.js
```

Default `docker run -i IMAGE` still reads one job from stdin. An explicit command, including a Batch Command, replaces `CMD` rather than appending to a fixed Node entrypoint. For example, `docker run -i IMAGE sh -c 'exec node /app/aerobeat-vendor-aws/src/recording-worker.js'` accepts the same identifier-only stdin. Nonroot execution and read-only runtime support are unchanged.

The CLI composes the S3 snapshot/media adapters and service `createWorkoutRecordingProcessor({store,media,analyzer,withLocalVideo})`. It runs one job and exits. Only `analyze` imports and initializes the real video analyzer. It is not a queue poller or a configured production consumer. Identifiers resolve an athlete-owned recording; input cannot supply media keys, paths or browser pose data.

Run `node src/recording-worker.js --manifest /private/job.json`, or supply the same JSON on stdin with no arguments:

- Finalize: `{ "schemaVersion":1, "athleteId":"…", "sessionId":"…", "deviceId":"…" }`, with optional `kind:"finalize"`. Assemble, probe and publish the retained video and replace its slot without model or analysis-budget configuration. Analysis admission never gates video publication.
- Analyze: `{ "schemaVersion":1, "kind":"analyze", "athleteId":"…", "sessionId":"…", "deviceId":"…" }`. Analyze the already assembled private video as a separate job; this CLI adds no admission or provider API.
- Cleanup: `{ "schemaVersion":1, "kind":"cleanup", "athleteId":"…" }`. Clean expired media without initializing an analyzer.

Input is bounded to64KiB. Extra fields and malformed identifiers fail before storage initialization. No timeout, sampling, event, pause, pricing or budget overrides are accepted in any job.

`BUCKET` is required. Optional storage settings are `AWS_REGION`, `AEROBEAT_RECORDING_STATE_PREFIX` and `AWS_ENDPOINT_URL_S3` (only an owned loopback HTTP(S) emulator, path-style). These remain validated for every kind; other SDK endpoint overrides are ignored. Credentials come from the existing SDK chain; do not put credentials in a manifest. Only analyze requires `AEROBEAT_RECORDING_PYTHON` and `AEROBEAT_RECORDING_MODEL_PATH`, supplied by this image. Finalize and cleanup ignore even malformed analysis environment values and never initialize the analyzer. The callback adapter is `withLocalVideo(key,use,{maxBytes}) => media.withLocalVideo(key,{maxBytes},use)`.

Success stdout contains only `processed` (true/false for work/duplicate) or `cleaned:true`, plus optional `nextCleanupAtMs`. That hint must be a positive safe integer epoch in milliseconds; a defined invalid value causes generic failure rather than silently losing the scheduling instruction. Example: `{"cleaned":true,"nextCleanupAtMs":1796340301000}`. No identity, media key or path is echoed. The runtime must retain the private athlete job and run the same `kind:"cleanup"` job at or after that epoch. A pre-due retry can return the same hint because unrevocable chunk PUTs can recreate objects before expiry. There is no automatic consumer or five-minute sleep here;6364 owns the actual runtime schedule/cost approval.

Failure is the generic `Recording worker failed.` on stderr and nonzero exit, never a provider message or private identity/media path. A processed job can still have an honest unavailable/partial analysis; its measurements remain in the private snapshot, not stdout. Paid runtime, durable dispatch and ownership remain parent-owned. The CLI does not create buckets, change IAM or approve compute.

## Operator analysis budget

`AEROBEAT_RECORDING_ANALYSIS_TIMEOUT_MS` optionally sets the analyzer child-process timeout in milliseconds. It accepts only decimal strings from `1` through `2147483647`, with no sign, whitespace, leading zeros, fraction or exponent. The upper bound is Node's signed 32-bit timer ceiling, not a workout-duration or sampling cap. For the approved local benchmark, set `AEROBEAT_RECORDING_ANALYSIS_TIMEOUT_MS=3600000` (one hour). This does not launch compute or establish full-workout throughput.

Only analyze reads and validates this value before runtime initialization, then passes the numeric value as `timeoutMs` to the real video analyzer. Finalize and cleanup ignore it, including malformed values, so an analysis configuration error cannot block retained video publication or cleanup. Omitting the variable for analyze omits that argument, preserving the CPU analyzer factory's default; the CPU artifact owns its inner analysis wall budget. This setting does not change sampling policy. Timeout, sampling and scored-hit event overrides are never accepted in the job manifest or stdin; actual scored-hit events come from authoritative stored session metadata, not authored chart notes.

## Checks and evidence boundaries

```sh
node ops/recording-worker/test-build.mjs
node --check ops/recording-worker/build.mjs
sh -n ops/recording-worker/smoke.sh
```

The three staging cases are source-only checks, not worker simulations or deployed acceptance. The smoke script runs one disposable container with no network, credentials, mounts or service entrypoint, two CPUs,1GiB memory and128MiB temporary storage. It verifies actual Python/Node/CV imports, the model identity, ffmpeg-generated silent black MP4 and ffprobe metadata, then the real Python CLI and Node wrapper. Expected result is `insufficient_visibility`/`no_usable_pose_measurements`, no observations, all metrics null,10 decoded frames and bounded inference with no truncation.

Passing this check proves a containerized CPU **negative-video boundary**, not positive-person detection, form accuracy, browser MediaRecorder compatibility, full-workout throughput, installed storage integration or AWS execution. It uses generated footage only. The model and libraries are real; no mock analyzer substitutes for them.

## Local build results

Actual local Docker29.1.3 build and offline/nonroot/read-only smoke passed on linux/amd64. Image `aerobeat-recording-worker:review-7vlh3`, ID `sha256:dd81b73e6d079d63debc38fccf8136e54328e009cc1f4a081290419d6345db4f`. Docker image listing reports1.56GB local size, below5GiB. Its separate image-inspect Size field reports401,221,745bytes; use the larger listing value for the artifact budget. Other architectures are not tested. Initial source used the committed analysis service worktree at1e2fc9649ae4df2a4bdb30825227c48bd6c944a3 because the parent integration service did not yet contain the analyzer/processor. Application entrypoint/processor were absent and explicitly reported; this is a smoke-capable runtime image, not a completed recording job.

Actual versions: Python3.12.16, Node22.23.5, MediaPipe0.10.32, OpenCV4.12.0, NumPy2.2.6, ffmpeg/ffprobe5.1.9. The silent generated MP4 passed ffprobe checks; actual Python CLI and Node wrapper each decoded10 frames/inferred5 at0–0.8s, returned honest no-pose/null results with no truncation. Direct loop times0.071s/0.062s exclude cold initialization and are not workout throughput. No container remained running.

The first smoke exposed copied0600 files/0700 source directories from host umask0077. The Dockerfile now sets readable/traversable runtime code/model modes before switching to UID10001; repeating the exact nonroot smoke passed. It does not work around this by running the application as root.

Paid runtime and deployment remain pending owner/human approval, outside this package.

## Integrated CLI results

The final cleanup-hint CLI produced `applicationSourcesPresent:true` and image `aerobeat-recording-worker:integrated-cli`, ID `sha256:a60ddb32e3171b1763a16778f5e850d9fcf8867cdfd2c1ef8a726bd6d35e038c`. Local listing is1.56GB; image-inspect size401,249,741bytes. This was an actual linux/amd64 local build, not an image push or cloud execution. The service CPU closure was frozen at `9f0eb5750b1a104a38db7fa2f92c0c38533830e1`, including retained cleanup after PUT expiry and explicit comparison context; relevant processor/analyzer sources were unchanged from that pin when building. Both actual negative and storage-backed positive checks below passed again on this final image, including preserved scheduling hints. Final logs `/tmp/backend2-recording-worker-finalhint-{build,negative,storage,vendor}.log`. Rebuild if either source root changes after staging.

Exact build and checks, from the isolated integrated vendor root:

```sh
node ops/recording-worker/build.mjs \
  --service-dir /home/derrick/.dsh/projects/aerobeat/.backend2-integration \
  --vendor-dir /home/derrick/.dsh/projects/aerobeat/.backend2-vendor-integrated \
  --model-path /home/derrick/.dsh/projects/aerobeat/.form-recording-host/dist-integration/assets/mediapipe/pose_landmarker_lite.task \
  --tag aerobeat-recording-worker:integrated-cli
sh ops/recording-worker/smoke.sh aerobeat-recording-worker:integrated-cli
S3_ENDPOINT=http://127.0.0.1:19090 DDB_ENDPOINT=http://127.0.0.1:18000 npm test
node ops/recording-worker/test-build.mjs
```

Normal vendor tests passed135/135, including12 CLI tests; the optional AWS emulator seam skipped. The separate actual storage-backed flow exercises the real HTTP API, S3 adapters and final image.

### Local S3 emulator setup

The cached Adobe S3Mock has a conditional-write race in its default concurrent HTTP handlers: simultaneous conditional creates or same-ETag updates can both return200. Sequential stale-write checks alone do not reveal this. Use its **primary connector**, with one request worker, so each conditional operation is atomic. Requests from the two actual SDK clients remain concurrent; no client/dispatcher lock or fake submit is added. The secondary9090 connector does not inherit these worker settings.

```sh
docker run --detach --rm --name aerobeat-recording-cli-s3 --memory 1g \
  -p 127.0.0.1:19091:9191 \
  -e SERVER_SSL_ENABLED=false \
  -e SERVER_TOMCAT_THREADS_MAX=1 \
  -e SERVER_TOMCAT_THREADS_MIN_SPARE=1 adobe/s3mock:latest
node ops/recording-worker/test-storage-cli.mjs \
  --service-dir /home/derrick/.dsh/projects/aerobeat/.backend2-adaptive-events \
  --fixture /home/derrick/.dsh/projects/aerobeat/.backend2-pose-fixture/.tmp/approved-fixture-silent.mp4 \
  --image aerobeat-recording-worker:integrated-cli \
  --endpoint http://127.0.0.1:19091
docker stop aerobeat-recording-cli-s3
```

Actual diagnostic validation with this configuration produced exactly one200 and one412 in12 concurrent conditional-create trials and5 concurrent same-ETag update trials across independent clients. This repairs the local emulator's API semantics; it is not a change to the production S3 adapter or an AWS acceptance claim.

### Observed split-job flow

The unchanged approved13.8s person fixture stays private and is never committed or baked into the image. Four actual nonmodel finalizers publish videos. Two independent S3 clients race analysis admission: one persisted reservation/global slot and one callback win. The first actual model job yields4 finite metrics,414 decoded frames and64 samples (28 baseline,45 burst,9 shared) under the2fps/10fps policy. A second, sequential admitted job uses the same13.8s raw source with a controller logical end of2s. It honestly returns `partial/analysis_end_limit`,17 samples (5 baseline/15 burst),62 decoded frames, and last inferred timestamp2s; byte-identical playback still contains the full13.8s source. Both actual model runs report the trusted3595s inner wall budget.

Explicit **synthetic** trusted billed-wall reports of0s then1000s exercise reservation release and a synthetic$10 cap. They are not local Python/process elapsed time or real provider billing. The fourth video's create/start preview and analysis dispatch show the monthly warning without preventing finalization, replacement or identical playback. The authoritative charged ledger remains unchanged by preview/refusal. Default stdin and actual Batch shell-command override both work. Finalize/cleanup succeed with blank model settings and malformed analysis timeout. Strict CLI output, deletion/revocation and cleanup scheduling hints are checked. The final offline/read-only/nonroot image fails honestly: exit1, empty stdout and one generic error.

The test creates only an owned loopback bucket with synthetic credentials. Containers use a read-only root, UID10001,2 CPUs,1GiB memory and512MiB scratch; no host credentials or source/media mounts. These are small-fixture settings, not the long-workout profile. The startup wait is bounded30s. This proves local HTTP/container/storage behavior and positive measurement, not form accuracy, browser capture, full-workout throughput, installed/cloud infrastructure or actual provider cost. The parent owns the30min one-/two-view benchmark;6364 owns runtime and cost approval. No paid launch is performed.
