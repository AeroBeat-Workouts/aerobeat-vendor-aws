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

Image layout is `/app/aerobeat-vendor-aws` and `/app/aerobeat-bsgen-service`. The default exec entrypoint is:

```text
node /app/aerobeat-vendor-aws/src/recording-worker.js
```

The parent owns that CLI and `createWorkoutRecordingProcessor({store,media,analyzer})` from `/app/aerobeat-bsgen-service/src/domain/workout-recording-processor.js`. The processor's assigned input is `process({athleteId,sessionId,deviceId})`. These identifiers must resolve the athlete-owned finalized recording through injected metadata/media stores; a job must not substitute arbitrary browser poses or user-provided object paths for that recording. Parent wires processing outside the HTTP finalization request.

**The CLI argument/stdin manifest syntax and actual AWS storage environment names are not yet supplied.** This package does not invent them, provide a fake worker, configure tables/buckets/credentials, create infrastructure or claim a recording job ran. Until the real entrypoint and processor arrive, the build prints `applicationSourcesPresent:false`; that image supports the independent CPU smoke only. Running its default entrypoint will fail because the application file is absent. After the parent provides the real CLI/store/media contract, rebuild from the integrated source roots and test one actual job separately. Merely seeing both source files does not prove a job works.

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
