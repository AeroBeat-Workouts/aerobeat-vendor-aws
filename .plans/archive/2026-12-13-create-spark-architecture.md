# Create: audio, video and playlists

Backend2 • ydfpo (revises w2mbw) • December 13 • Design approved by Derrick at 10:00 PM ET after reviews by 7941 and C19. No implementation or change to live uploads.

## What athletes can do

1. Upload audio with cover art and metadata. Only the bsgen automapper makes charts today. Keep the chart source separate so athlete-uploaded maps can sit alongside generated charts later.
2. Upload video with metadata. We convert and optimize every video on our service, Spark first. Never play YouTube directly.
3. Build playlists from service audio, videos and themes. Each song can have an optional video. In playlist Preview, **Use Videos** works like **Use Theme**: off and locked for Free, on by default for Pro. Turning it off leaves the song playable.

Create also lets athletes edit and delete their items, read takedown notices and fix affected playlists. Future chart and theme editors belong here too.

**Downgrade never unpublishes work.** Everything the athlete made stays playable for everyone who had access, including in shared playlists. Free blocks new uploads and creation until payment resumes. Athletes can still manage their work and repair a playlist after a takedown by removing an item or substituting one they already have permission to use. The viewer's tier controls video playback, not the creator's subscription.

## Access and takedowns

Keep private originals private. An explicit share lets a recipient reference an item where creation is allowed, not own or reshare it. Check the original grant, friendship, active owner entry and rights on add, display and playback. Revocation or deletion ends that access. A hash or playlist entry never grants access.

Apply the same DMCA block record (tombstone) to music, charts, themes and videos across owners, jobs and borrowed references. Stop new links and cancel access; signed links already issued may last until expiry. Show affected playlists and let owners remove or replace blocked items. Skip unavailable songs; omit blocked optional media. Keep evidence under existing retention rules. Only reviewed restoration can clear a block; recheck access afterward.

## Conversion and recovery

- Reuse the authenticated account library and existing queue. Check tier, quota and rights at upload start and again when verifying the uploaded size and SHA-256. Accept the job only after verification and return immediately. A later downgrade does not cancel conversion or prevent publication. Keep the rights and takedown checks below. Show **Queued** (including retries), **Converting** (active lease), **Ready** (play or add) or **Failed** (retry, replace or review notice) across devices. Never retry a takedown. Reuse compatible results by `upload:<sha>` and recipe, not ownership.
- When private routing starts, exclude uploads from public and generic workers in both launch counts and claims, even at zero wait. Keep relay separate. A private Spark goes first; only a private AWS worker can claim after grace. On lease expiry, reclaim from an authorized original, never another Spark's scratch files.
- Give temporary access to one verified owner copy. Keep URLs out of logs, jobs and notices. Verify bytes in private scratch. Recheck lease, rights and blocks before publishing private results. Erase scratch on completion, failure, cancellation, expiry and restart. Deletion revokes that copy immediately; retire it subject to retention. Stop unless another authorized copy exists.
- Save the result before notifying, even with the app closed. Send Ready in-app and by email; send Failed in-app and email only on retry exhaustion. Link to the signed-in item or recovery list. Retry delivery independently. Notify each authorized account once per entry lifetime, logical conversion, terminal state and channel, including cache hits and late followers. Retries keep that identity; deletion suppresses notices and re-adding starts a new lifetime.

## Before launch

Downgrade the creator after acceptance but before publication. Verify the job finishes, a shared Pro viewer can play video and a Free viewer can play audio only. Test Free takedown repair without new uploads, renewal and revoked sharing. Test video defaults, duplicate uploads, deletion during transfer, offline handoff, stale completion, restart cleanup, zero-wait exclusion and notice retries racing cache hits. Document sharing and retention. References: service `music.js`, `dmca.js`, `generate.js`; AWS `index.js`, `worker-options.js`, `launcher.js`.
