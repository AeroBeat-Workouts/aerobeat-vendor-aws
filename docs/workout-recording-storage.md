# Workout recording S3 adapters — source only

This module supplies storage building blocks. It is **not deployed**, not wired to Lambda, and not a running media or pose worker. The parent owns deferred finalization, account/control authorization, production caps, real video pose analysis and runtime/cost approval (6364 + Coordinator). There is no CPU consumer yet. Do not route this work to the GPU queue or claim queued/ready analysis.

Import the file directly from `src/workout-recording-storage.js`. Package index, exports, dependencies and deployment are deliberately unchanged.

## Athlete snapshots

`createS3WorkoutRecordingStore({bucket,client,prefix='workout-recording-state/',maxAttempts=5,maxSnapshotBytes=16777216})` returns:

- `read(athleteId) -> {sessions,slots,requests,cleanup}`.
- `transact(athleteId,async state => result) -> result` from the successful commit.

The S3 key is `prefix + sha256(athleteId) + '.json'`; a raw subject never appears in the key. A missing key starts an empty snapshot. Missing buckets, access errors, corrupt JSON/shape, missing ETag and oversized snapshots fail closed. The16MiB default bounds metadata buffering, not video capacity. It allows4096 chunk records beyond Dynamo's400KiB item limit; it is not a promise that account history can grow forever.

New writes use `IfNoneMatch:'*'`. Updates preserve the quoted S3 ETag exactly in `IfMatch`. A409/412 conflict re-reads the newest snapshot and reruns the callback on a fresh copy, up to maxAttempts (1–100). Unrelated errors propagate immediately. Exhaustion throws `RecordingSnapshotConflictError`, `code:'input_stale'`, `retryable:true`; no unconditional fallback is attempted. S3 strong current-object reads and conditional writes are required.

**Callbacks may run more than once.** They must be deterministic state transformations. Capture request IDs, UUIDs and event times before calling transact. Do not assemble, upload, revoke/delete media, send messages or dispatch work inside the callback. The adapter cannot make an external side effect transactional. The existing local-domain call sites are not automatically CAS-safe: parent integration must move irreversible work outside the callback, commit durable intents, then reconcile completion. Conflicting partial work is preserved, not replaced with the losing writer's stale snapshot. Request-level idempotency belongs in the snapshot's requests map; CAS does not imply exactly-once external effects or resolve an ambiguous provider response by itself.

## Private media interface

`createS3WorkoutRecordingMedia({bucket,client=new S3Client({}),signer,now=Date.now,scratchRoot=tmpdir(),ffprobe='ffprobe',ffprobeTimeoutMs=120000,ffprobeMaxOutputBytes=67108864})` supplies:

- `presignPut(key,byteSize,mimeType) -> {uploadUrl,expiresAt}`. Numbered chunk keys only. Signs exact ContentLength/ContentType for300seconds. No final-video PUT capability is issued.
- `presignGet(key,mimeType) -> {url,expiresAt}`. Owned final `/video` key only. Expires300seconds after now. No `versionId` is signed, so deletion of the current object removes future URL access.
- `async revoke(key)` and `async delete(key)` perform actual S3 object deletion. Both must be awaited. A synchronous local capability map would not revoke a real S3 URL. Provider deletion failures propagate and must not be represented as immediate revocation success.
- `assemble({keys,key,mimeType,maxBytes,maxDurationMs}) -> {byteSize,durationMs}`. **Worker-side only**, never request-time HTTP/Lambda inline assembly. Keys are in manifest order, representing fragments of ONE continuous container, not standalone videos. Explicit byte and duration bounds are required.
- `withLocalVideo(key,{maxBytes},async path => result) -> result`. Downloads an owned final video into this invocation's private scratch for a real analyzer callback, then removes it on success/failure. The path must not escape the callback lifetime.

The client and signer are injectable. Tests use fake SDK operations/signers and do not load AWS credentials or contact AWS. The production SDK/signature/bucket behavior still needs approved cloud validation.

### Streaming and capacity

The media adapter streams private chunks in manifest order into its own scratch file with byte bounds enforced while reading. Real ffprobe checks that it is video, silent, and within duration bounds. Final publication streams that file into S3; no whole video is accumulated in RAM. Scratch is removed in a finally block, including probe, size, download, upload and callback failures. ffprobe output/execution are bounded. Missing ffprobe, bad containers or audio fail the operation rather than fabricating media/analysis.

Production must explicitly select playable caps. The previous128MiB service default was **LOCAL TEST ONLY** and cannot serve a typical30-minute two-camera playlist (Feature Lead estimate0.9–1.8GB combined). This adapter accepts explicit2GB+ streaming bounds; small synthetic test files prove streaming behavior, not a measured multi-GB runtime acceptance. The runtime must have enough scratch, time and CPU; single-object PUT has S3's5GB API limit. Larger per-view objects need a separately approved multipart implementation. No new multipart dependency, worker process, cloud launch or infrastructure is included.

### Deletion and late uploads

A final-video key must never receive a client PUT URL or be republished by a stale worker. Successful awaited DeleteObject makes existing unversioned final GET URLs stop retrieving the current object. This does not recall bytes already delivered or certify erasure of retained versions/backups. Bucket policy, version retention and lifecycle decisions remain production-owned.

Chunk PUT URLs cannot be recalled by deleting a key: a client can upload again until its300second URL expires. Delete current chunks immediately as useful, then schedule another orphan cleanup **after the last issued PUT expires**, with a clock/race margin. Parent must retain enough cleanup intent to do this. Do not promise synchronous private-chunk revocation or silently drop that cleanup after the first successful delete.

## Validation and next integration step

The normal vendor test runner discovers the new test files automatically. Tests exercise real adapter functions with fake SDK command boundaries, conflict races, failed writes and4096-row snapshots, plus actual local synthetic video streams/ffprobe. This is source/local-runtime evidence only, not AWS/emulator/deployed acceptance. Screenshots are N/A for these nonvisual adapters.

Next: parent composes pure CAS-safe domain transactions, durable deferred-finalization ownership/intents and the approved on-demand CPU consumer. Supply final ownership before withLocalVideo and prevent late final publication after deletion. No analysis result is produced by this storage module.
