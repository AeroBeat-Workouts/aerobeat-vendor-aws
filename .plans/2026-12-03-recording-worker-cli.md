# Integrated recording worker CLI

Status: source and actual local container integration complete; parent verification pending. Beads: aerobeat-web-assembly-ejzjm / aerobeat-web-assembly-z3ofc (assembly ledger). Parent owns service processor and expired-PUT cleanup semantics; this Lead owns vendor CLI/integrated local CPU image only.

## Decision and next check

Cherry-picked storage26ea662 ->47a2c40, image23686445 ->25b1673 and image-doc9b874ac ->0f29dc5 onto vendor1a818750 in isolated .backend2-vendor-integrated. Delivered actual src/recording-worker.js,9 focused tests, integrated image and real local negative/positive storage-backed CPU checks. Next: parent consumes review/backend2-vendor-integrated; choose/configure a real CPU consumer only after6364/Coordinator runtime approval. No further local verification needed.

No service/canonical overwrite, Lambda/root index/deploy/source API changes, AWS calls/credentials/IAM/new cost or runtime approval. No GPU queue/poller.6364/Coordinator retain production CPU runtime/cost approval. Local approved13.8s silent fixture from .backend2-pose-fixture/.tmp/approved-fixture-silent.mp4 may be mounted read-only into local CPU container for internal positive smoke only.

## References and contract

Read vendor README, inherited storage/image plans/docs and parent service src/domain/workout-recording-processor.js plus workout-video-analysis.js. Processor constructor createWorkoutRecordingProcessor({store,media,analyzer,withLocalVideo,now}); process({athleteId,sessionId,deviceId,kind:'finalize'|'cleanup'}). CLI wraps callback signature: withLocalVideo(key,use,{maxBytes}) => media.withLocalVideo(key,{maxBytes},use).

Input: --manifest /private/job.json OR stdin JSON {schemaVersion:1,athleteId,sessionId,deviceId}; cleanup accepts schemaVersion1,kind:'cleanup',athleteId only. BUCKET is existing required storage env; optional AEROBEAT_RECORDING_STATE_PREFIX, AWS_REGION, AWS_ENDPOINT_URL_S3 (owned loopback emulator only); analyzer uses AEROBEAT_RECORDING_PYTHON and AEROBEAT_RECORDING_MODEL_PATH from image. Reject arbitrary media keys/paths in job. stdout contains only processed/cleaned boolean result; generic sanitized failure and nonzero, no identity/media/secret logs.

## Milestones

1. Integrate approved source commits and exact runtime contract (complete).
2. Ordinary coder owns only new CLI and CLI tests; parent owns docs/image build and local storage integration smoke.
3. Parent run normal vendor checks plus staging check, actual integrated image build, negative/positive CPU smoke and real loopback storage-backed CLI if feasible.
4. Commit/push explicit owned CLI/tests/docs/plan and integration history to review/backend2-vendor-integrated; verify exact pin, report runtime/storage gaps. Beads remain open for parent integration.

## Gates and evidence

Nonvisual source/local container checks; screenshots N/A. Native row keys cli-contract, cpu-image, storage-cli. No claim of installed/cloud/runtime consumer readiness. Parent processor may change while this lane runs; record exact source PIN/dirty status used in image, do not alter it. Temporary local test containers/volumes/scratch are owned and removed; image intentionally retained for parent reuse.

## Results

COMPLETE source/local-container checks. Ordinary coder9392dd04 (verified running, settled/report collected) created only CLI and9 focused cases; parent inspected code and independently ran actual image/storage boundary. Full normal vendor runner132/132 PASS, AWS emulator half skipped; image staging3/3 PASS. Image build applicationSourcesPresent:true, local tag aerobeat-recording-worker:integrated-cli, IDsha256:4aebd5705134dfa93f839217732f9f9621270c8c83d447d5e0450024efd20989, listing1.56GB, inspect401248900bytes. Service HEAD at handofff5ff0e; build used explicit integrated service working-tree snapshot, no canonical overwrite.

Actual offline nonroot/read-only negative smoke PASS, real Python+Node no-pose/no measurements. Real positive storage-backed CLI PASS with approved13.8s silent fixture: partial analysis,4 finite metrics,414 decoded/69 sampled frames. Actual signed chunk PUT->S3 snapshot claim->container streaming assembly/ffprobe->real CPU pose->metadata publication->byte-identical final playback. Duplicate CLIprocessed:false; cleanupcleaned:true; old final GET404 after delete. CLIstdout onlyboolean result, stderr empty. Source tests also verify generic failures/no identity/media-path/provider logs.

MinIO public image pull denied (repository unavailable), no auth workaround. Cached project adobe/s3mock on owned127.0.0.1:19091 used instead; first verified real HTTP IfNoneMatch and wrongIfMatch412 with state preserved. Initial bucket setup missing from image env; explicit emulator-only CreateBucket resolved setup, not product code. Reproducible actual check is ops/recording-worker/test-storage-cli.mjs, not a new fake worker: dispatch invokes real one-shot container. No persistent consumer exists. CPU2/memory1GiB/scratch512MiB local run, synthetic credentials only. No AWS network/IAM/cloud/runtime/cost/deploy changes. No actual AWS signing/access-control or multi-GB/full-workout/accuracy acceptance.

Final refresh: rebuilt from settled service9f0eb5750b1a104a38db7fa2f92c0c38533830e1 (includes late-PUT cleanup hold and comparison context), image sha256:617fc5e1f82d98c41a4fdf306e641e7ca8e8af48d45f6fdef73ce0a5c955094f, inspect401249641bytes. Repeated actual offline negative and full loopback storage-backed positive CLI on refreshed image PASS with identical4finiteMetrics/414decoded/69sampled, duplicatefalse/cleanuptrue/oldGET404. Refreshed logs /tmp/backend2-recording-worker-settled-{build,negative,storage}.log. Emulator removed/dependency symlink removed, image retained, no source code changes. Earlier4aeb image results above remain historical only; latest local tag now617fc5.

Exact commands and results in ops/recording-worker/README.md. Logs /tmp/backend2-recording-worker-{integrated-build,negative-smoke,storage-cli,vendor-tests}.log. All jobs collected, no active child; owned emulator and .tmp/dependency symlink removed before handoff. Image retained for parent reuse. Parent retains processor/HTTP/expiredPUTcleanup;6364 retains production CPU runtime/cost approval. Beads ejzjm/z3ofc remain open for parent verification. Delivery branch review/backend2-vendor-integrated; native rows cli-contract,cpu-image,storage-cli reference this plan; source/local-container only, screenshots N/A nonvisual.
