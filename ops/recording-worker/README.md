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

The image uses UID/GID10001, `/tmp` for scratch, `HOME=/tmp` and `MPLCONFIGDIR=/tmp/matplotlib`. Defaults exposed for application composition are `WORKOUT_POSE_PYTHON=/opt/venv/bin/python` and `WORKOUT_POSE_MODEL=/opt/aerobeat/models/pose_landmarker_lite.task`. These are paths, not credentials. Application storage/environment flags remain owned by the entrypoint author.

## Application entrypoint and storage handoff

Image layout is `/app/aerobeat-vendor-aws` and `/app/aerobeat-bsgen-service`. The default exec entrypoint is:

```text
node /app/aerobeat-vendor-aws/src/recording-worker.js
```

The parent owns that CLI and `createWorkoutRecordingProcessor({store,media,analyzer,withLocalVideo,now})` from `/app/aerobeat-bsgen-service/src/domain/workout-recording-processor.js`. The processor is now present in the parent integration source. Its finalization input is `process({athleteId,sessionId,deviceId})`; `withLocalVideo(key, async path => result)` downloads the authoritative private media into temporary local storage, calls the analyzer and removes the file afterward. The processor also passes the recording's `maxBytes` bound to that adapter. Job identifiers resolve the athlete-owned finalized recording through injected stores; no movement data or object key comes from the manifest. Processing remains outside HTTP finalization.

Parent's assigned CLI contract is `--manifest /private/job.json`, or the same JSON on standard input:

```json
{"schemaVersion":1,"athleteId":"<athlete>","sessionId":"<session>","deviceId":"<device>"}
```

Required runtime storage configuration is `BUCKET`; the image supplies default `WORKOUT_POSE_PYTHON` and `WORKOUT_POSE_MODEL` paths above. `WORKOUT_RECORDING_STATE_PREFIX` is optional, with its default owned by the storage adapter/CLI. Do not bake a bucket, credentials, private job manifest or media into the image. Parent's final vendor source root will be `.backend2-vendor-integrated`, with `src/recording-worker.js` and `src/workout-recording-storage.js` supplied there.

**The CLI/bootstrap and storage integration are not yet tested here.** This package does not provide a fake worker, configure buckets/credentials, create infrastructure or claim a recording job ran. While the entrypoint remains absent the build reports `applicationSourcesPresent:false`; that image supports only the independent CPU smoke, and its default command fails for the missing application file. Rebuild from the final integrated service/vendor roots and test one real job separately once the parent supplies those files. Merely seeing both source files does not prove a job works.

## Checks and evidence boundaries

```sh
node ops/recording-worker/test-build.mjs
node --check ops/recording-worker/build.mjs
sh -n ops/recording-worker/smoke.sh
```

The three staging cases are source-only checks, not worker simulations or deployed acceptance. The smoke script runs one disposable container with no network, credentials, mounts or service entrypoint, two CPUs,1GiB memory and128MiB temporary storage. It verifies actual Python/Node/CV imports, the model identity, ffmpeg-generated silent black MP4 and ffprobe metadata, then the real Python CLI and Node wrapper. Expected result is `insufficient_visibility`/`no_usable_pose_measurements`, no observations, all metrics null,10 decoded frames and bounded inference with no truncation.

Passing this check proves a containerized CPU **negative-video boundary**, not positive-person detection, form accuracy, browser MediaRecorder compatibility, full-workout throughput, installed storage integration or AWS execution. It uses generated footage only. The model and libraries are real; no mock analyzer substitutes for them.

## Local build results

Latest interface-aligned build: `aerobeat-recording-worker:review-7vlh3` now points to `sha256:fd2d5d95abdd1e1ad566c967507408b531711708d9f33b60a70edce1c960a7c4` (linux/amd64,1.56GB local listing). It uses the actual `.backend2-integration` service working tree (HEAD50fed314939bf7fa9408da8106989c4bcc79b459 plus the parent's uncommitted recording changes), including the real processor and its import closure. The processor export imports successfully inside the offline/read-only container; no job is invoked. The image exposes the assigned `WORKOUT_POSE_PYTHON`/`WORKOUT_POSE_MODEL` defaults, and actual CPU MP4 CLI+Node smoke passed again with10 decoded/5 inferred frames, honest no-pose/null results, no truncation. Entrypoint/storage bootstrap remains pending, so `applicationSourcesPresent:false` is still correct. The following initial-build record is historical.

Initial local Docker29.1.3 build and offline/nonroot/read-only smoke passed on linux/amd64. Image `aerobeat-recording-worker:review-7vlh3`, ID `sha256:dd81b73e6d079d63debc38fccf8136e54328e009cc1f4a081290419d6345db4f`. Docker image listing reports1.56GB local size, below5GiB. Its separate image-inspect Size field reports401,221,745bytes; use the larger listing value for the artifact budget. Other architectures are not tested. Initial source used the committed analysis service worktree at1e2fc9649ae4df2a4bdb30825227c48bd6c944a3 because the parent integration service did not yet contain the analyzer/processor. Application entrypoint/processor were absent and explicitly reported; this is a smoke-capable runtime image, not a completed recording job.

Actual versions: Python3.12.16, Node22.23.5, MediaPipe0.10.32, OpenCV4.12.0, NumPy2.2.6, ffmpeg/ffprobe5.1.9. The silent generated MP4 passed ffprobe checks; actual Python CLI and Node wrapper each decoded10 frames/inferred5 at0–0.8s, returned honest no-pose/null results with no truncation. Direct loop times0.071s/0.062s exclude cold initialization and are not workout throughput. No container remained running.

The first smoke exposed copied0600 files/0700 source directories from host umask0077. The Dockerfile now sets readable/traversable runtime code/model modes before switching to UID10001; repeating the exact nonroot smoke passed. It does not work around this by running the application as root.

Paid runtime and deployment remain pending owner/human approval, outside this package.
