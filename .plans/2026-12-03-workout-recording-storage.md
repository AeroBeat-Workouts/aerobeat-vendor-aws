# Source-only workout recording S3 adapters

Status: source/local-runtime complete; parent integration pending. Delivery branch: review/backend2-recordings-storage. Bead: aerobeat-web-assembly-z3ofc (assembly ledger). Owner: this bounded storage Lead; parent owns composition, deferred domain finalization and real pose/runtime approval (6364 + Coordinator).

## Current decision and next check

Implement only new src/workout-recording-storage.js, tests and docs. Baseline vendor1a818750. No Lambda/index/package/deploy/IAM/credentials/AWS network/launch/GPU queue changes. Next check: normal vendor runner exercises fake SDK conditional writes and real synthetic streamed container/ffprobe. Screenshot N/A: nonvisual source/local-runtime adapters, no installed/cloud acceptance.

## Goal and references

S3 conditional JSON athlete snapshot avoids Dynamo's400KiB row limit for4096 chunk records. Store keys hash athlete IDs. Bounded retries rerun deterministic state transforms against the latest snapshot; callbacks must not revoke/delete/assemble external media. Parent must move irreversible side effects outside CAS callbacks.

Read vendor README and package/runner; no repo AGENTS.md exists (glob/entry listing). Control reference is ../.backend2-integration/docs/workout-recordings.md and src/domain/workout-recordings.js. New module is not exported from package index in this slice.

## Tasks

1. Parent: snapshot read/transact with IfNoneMatch/IfMatch, bounded409/412 retries, strict failure handling and tests.
2. Ordinary coder: media presignPut/Get300s, awaited actual delete revocation, worker-only bounded streaming assembly/real ffprobe and media tests. One shared module has disjoint STORE/MEDIA sections; separate test files. No whole-video buffering. Explicit maxBytes supports production2GB+ without asserting capacity acceptance.
3. Parent: integrate and run relevant focused checks plus normal vendor npm test; document exact adapter interface, pure callbacks, versioned-bucket delete semantics and late chunk cleanup after PUT expiry.
4. Parent: commit explicit owned files, push HEAD:review/backend2-recordings-storage, verify remote and report exact tests/gaps. Keep Bead open for parent integration unless told otherwise.

## Interface

createS3WorkoutRecordingStore({bucket,client,prefix='workout-recording-state/',maxAttempts=5,maxSnapshotBytes=16777216}) -> read(athleteId), transact(athleteId,callback).

createS3WorkoutRecordingMedia({bucket,client,signer,now=Date.now,scratchRoot,ffprobe='ffprobe',...}) -> presignPut(key,bytes,mimeType), presignGet(key,mimeType), assemble({keys,key,mimeType,maxBytes,maxDurationMs}), withLocalVideo(key,{maxBytes},callback), async revoke(key), async delete(key).

revoke MUST be awaited: real S3 deletion, not a fake synchronous revocation registry. Final /video keys never get PUT capabilities; numbered chunk PUTs expire300s and late writes may become orphans requiring deletion after expiry. Final GETs never pin a versionId, so deleting current final key removes future access even in a versioned bucket; retained versions/backup erasure remain a production policy concern. Bytes already delivered cannot be recalled. Worker retries must not republish deleted finalized keys; parent deferred-finalization ownership determines publication.

## Acceptance tracking

Native tracker rows for this slice: aws-snapshot, aws-media-stream, aws-private-urls. Evidence: source/local runtime only, synthetic SDK commands/streams and actual ffprobe. Historical local-control rows refer to earlier repo/build and are not this production-source acceptance.

## Delegation and results

Coder48d71451-93a0-407e-b4f8-1fddcc9efc23 launched and verified running direct child; owns MEDIA placeholder and new media test. Parent owns STORE placeholder/test/docs. Existing vendor node_modules reused through temporary symlink; ffmpeg/ffprobe available locally. Parent snapshot adapter and eight focused normal-runner tests pass: hashed keys, quoted ETags, first-write contention,409 partial preservation, bounded retries, callback/provider failure, corruption,4096 rows above400KiB and byte bounds. Media coder remains active; no duplicate QA child. Normal baseline vendor test:114pass/1fail before media tests landed. Diagnostic: actual failure is ENOENT in existing dmca-watchdog.test.js:46, mkdtemp('.tmp/dmca-watchdog-test-'). Expected: CLI acknowledgment works without AWS. Path: test->mkdtemp->missing parent .tmp; child process never starts. Root cause: fresh worktree lacks untracked scratch parent, confirmed source assumes it exists; not storage code or permissions (ENOENT, not EACCES). No earlier fixes. Unknown: full rerun after creating parent. Minimal reproduction: npm test in fresh checkout. Verification/fix: mkdir .tmp, run same normal suite after media lands; no unrelated product/test source changes. Creating .tmp fixed that baseline-only failure: focused watchdog4/4 passes without changing its source. Full normal vendor npm test now123/123 PASS, including8 snapshot and8 media cases; log /tmp/backend2-recordings-storage-final-test.log. AWS emulator half explicitly skipped because loopback emulators are unavailable. No AWS/cloud acceptance claimed. Media uses real generated WebM (header duration and live no-header duration), actual ffprobe, byte-identical final streaming PUT, audio/byte/duration rejection, cleanup on read/upload/probe/callback failure, signed length/type/300s and awaited real SDK DeleteObject calls through fake clients. Configured3GiB maxBytes on small synthetic input proves no128MiB assumption, NOT measured multi-GB runtime capacity. Coder completed and parent inspected source then independently ran full runner. Temporary dependency symlink and empty .tmp parent removed before handoff.

No runtime approval sought or implied. Existing paid on-demand CPU approval remains with6364 and Coordinator. There is no CPU consumer and no fake queued/ready analysis in this adapter.
