# Portable CPU recording worker image

Status: packaging implemented; actual Docker build and nonroot offline CPU smoke pass. Preparing source handoff; application CLI/storage contract still parent-owned and pending, no recording job claim. Base vendor base1a818750acb7e91d18364f92f0099d276b9bbb32. Bead assembly7vlh3, child of ejzjm. Integration owner Backend Lead2 session-e5a42381-4b4d-4ec5-acb8-1ba73ec55cdb.

## Current action and scope
Build a generic one-shot CPU CLI image in ops/recording-worker. Preserve /app/aerobeat-vendor-aws and /app/aerobeat-bsgen-service. Parent owns vendor/src/recording-worker.js and service/src/domain/workout-recording-processor.js; no implementation or storage/control edits in this lane. No Lambda RIC, SQS, infrastructure, daemon, GPU, AWS calls, paid runtime choice, deployment or services. Image <5GiB; local Docker access29.1.3 verified, disk46GiB free.

## Steps and checks
1. Inspect source/dependencies and Docker access; complete. Parent integration50fed currently lacks analyzer/processor; initial actual smoke may use committed isolated analysis source. Entrypoint/manifest/storage environment contract requested from parent, do not invent it.
2. Implement Dockerfile, explicit-source staging/build script, isolated SDK package/lock and documentation. Copy only literal local JS import closure plus explicit Python worker files/requirements and pinned official task. No .git, .env, credentials, media, .venv, node_modules or entire live trees enter context.
3. Actual Docker build and independent actual generated silent-video CPU smoke, without requiring missing application entrypoint. Record image/runtime/dependency/model identity and exact gaps; source checks are not installed AWS acceptance.
4. Commit coherent explicit owned files, push HEAD:refs/heads/review/backend2-recording-image; leave source/CLI/storage handoff. No paid runtime permission request from this lane.

## Delegation
Child668d38e3-9548-4bcf-a4fb-7af3db9ab34b (launch verified) owns only smoke.py/smoke.sh under ops/recording-worker. No installs/downloads/commits. Parent owns Dockerfile/build/package/docs/tests and actual image checks.

## First container smoke diagnosis, 18:30 ET
- Exact failure: `/opt/venv/bin/python: can't open file '/opt/aerobeat/smoke.py': [Errno 13] Permission denied` (exit2). Docker build itself passed.
- Expected: UID10001 must read staged runtime code/model and run the independent CPU check.
- Execution: Node build script writes temporary context under host umask0077 → Docker COPY preserves source modes → image switches to USER10001 → Python cannot read root-owned0600 smoke.py. Root-only inspection also found0700 service source directories,0600 Python script/model; these would prevent later reads too.
- Root cause confirmed by `docker run --rm --network none --user0:0 --entrypoint /bin/sh …`: exact file/directory modes above; host umask0077. Leading hypothesis is restrictive copied modes, not model/library failure. Alternatives: read-only/tmpfs prevents file creation (contradicted: existing smoke file cannot be read before execution), unsupported Python/model (not reached), host Docker permissions (contradicted: actual build/run succeeded).
- Previous fixes: none; first genuine container execution. Unknown: actual CPU import/inference after correcting image modes. No storage/entrypoint behavior tested.
- Minimal reproduction: current built image + smoke.sh under default nonroot user always fails at Python opening smoke.py. Read the same file as container root to distinguish the mode failure; already confirmed.
- Recommended minimal fix: set public read/directory-traverse modes on copied application and /opt/aerobeat runtime assets inside Dockerfile before USER; no runtime root workaround or host permission change. Then rebuild cached layers and repeat the exact nonroot/read-only/offline smoke.
- Debugging record: Problem=container smoke inaccessible; symptom=Errno13 opening smoke.py; cause=host0077 copied root-owned0600/0700; evidence=actual in-image stat; failed approaches=none; action=explicit image runtime modes; verification=actual nonroot offline smoke; components=Dockerfile/context; uncertainty=imports/model execution not reached yet.

## Verified packaging result, 18:32 ET
Actual build and repeat smoke passed after the mode fix. Local image aerobeat-recording-worker:review-7vlh3 / sha256:dd81b73e6d079d63debc38fccf8136e54328e009cc1f4a081290419d6345db4f is1.56GB in Docker's local image listing, below5GiB (separate inspect Size field401,221,745bytes; budget uses the larger listing value). Actual built/tested platform linux/amd64; other architectures untested. Python3.12.16/Node22.23.5/MediaPipe0.10.32/OpenCV4.12.0/NumPy2.2.6/ffmpeg+ffprobe5.1.9. Actual ffprobe silent-MP4 check and actual CPU CLI+Node seam each decoded10/inferred5 frames, no truncation, insufficient_visibility/no_usable_pose_measurements, no observations/all null metrics. Loop0.071s/0.062s is not workout throughput. Four SDK modules also imported inside a nonroot/read-only/network-none disposable container; no AWS commands/credentials/network used. Three source-only staging regressions pass. No container remains running; all context temp directories removed by build finally.

Built service source was1e2fc9649ae4df2a4bdb30825227c48bd6c944a3 from .backend2-video-analysis while integration lacked the modules. Real application entrypoint and processor were absent; image reports applicationSourcesPresent:false. It is a smoke-capable portable runtime, not a completed recording job. Next parent step is supply entrypoint/processor and actual CLI/input-manifest/storage environment contract, rebuild from integrated roots and run one real storage-backed job. No paid choice, deployment, GPU, service or installed-product acceptance.

## References
Vendor README/package.json; service README/backend queue/form-recording approved design read in preceding module assignment. CPU worker/pins/model truth from source1e2fc9649ae4df2a4bdb30825227c48bd6c944a3; existing compiled model read-only from .form-recording-host/dist-integration/assets/mediapipe/pose_landmarker_lite.task, SHA25659929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a. Native acceptance rows image-build, cpu-container-smoke, entrypoint-contract; nonvisual, screenshots N/A.
