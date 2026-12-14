# Create: private uploads on Sparks

Backend2 • w2mbw • Proposal for Derrick, December 13. Design only. No upload, storage, sharing or notification change is live. The public Spark worker must never claim uploads.

**Decision proposed:** Keep My Music as the owner of access and the existing queue as the owner of work. Store private originals in the current private library. Give an authorized Spark a temporary working copy, not a permanent second library. This uses cloud storage but lets an athlete play a finished song while the Spark is offline.

## One account queue, no waiting screen

1. Keep the signed, size-limited upload and completion checks in `music.js`: authenticated owner, tier, quota, rights, copyright restrictions, byte count and SHA-256. A transfer is not yet a conversion. Accept a verified file into the account library and return without waiting for a worker. Reopening Create on another device shows the same list.
2. Project each owner's `music#` entry onto the existing conversion job. Reuse `upload:<sha>` and the requested recipe for compatible chart reuse. Never infer ownership from the hash. A second authorized owner can follow an existing conversion without seeing who started it. A playable cache hit can go straight to Ready.
3. **Queued** means waiting for a lease or a scheduled retry. **Converting** means a valid lease is active. An expired lease returns to eligibility, not permanent failure. **Ready** means the authorized track and requested charts are playable. Open that track in My Music with Add to playlist. **Failed** gives a safe explanation: retry a recoverable error, replace invalid audio, or follow the existing rights process for removals. No retry of a tombstone. Other tracks and browsing stay usable throughout.

## Where audio goes

- Add a separate private-upload worker role, never a fallback of the public pool. It claims only approved upload jobs through the current conditional claim. Keep relay jobs separate. Today generic EC2 workers can take uploads immediately. When private routing starts, use the same pool eligibility rule for the launch count and conditional claim, even at zero wait. Zero wait removes the delay, not the exclusion of uploads from generic workers. Give the private Spark first chance; only an authorized private AWS worker may take still-unclaimed work after the agreed grace period. Reuse the launcher recheck and lease expiry. Do not expand access for the catalog workers.
- Resolve an active owner copy at claim time. Supply time-limited access to that object, not library-list access. Keep private URLs out of queue records, logs and notices. Download into a restricted per-lease scratch directory, verify size and hash, then rename the completed file into the working location. Keep derivatives private. Never place raw audio in a public chart package.
- To move work between Sparks, let the old lease end and have the new claimant read the authorized original again. No direct machine-to-machine copy. Recheck current lease, owner rights and tombstone before publishing. A stale worker cannot publish or notify. Delete scratch on success, failure, cancellation and expiry; remove abandoned directories before accepting work on restart.
- Owner deletion revokes that copy immediately. Cancel its pending access and erase scratch; retire its library object subject to existing legal retention. If another owner has a verified copy, resolve that copy separately. If none remains, stop the job. Never treat a retained object as available audio.

## Completion and recovery

Record the terminal transition with the accepted job result. Deliver from that durable result even when the app is closed; do not depend on opening the library to refresh it. Use the same delivery path when an owner's entry becomes Ready through a cache hit, late follow or re-add after deletion, even without a new job event. Resolve still-authorized followers. Identify each notice by account, library entry lifetime, logical conversion, terminal state and channel. A cache hit and worker completion for the same conversion share this identity. A lease change or automatic retry never changes it. Retry failed delivery separately from conversion. Deleting and re-adding a track starts a new entry lifetime.

- Ready: in-app and email, linking to the authenticated playable track.
- Failed: in-app with the recovery action. Email only when retries are exhausted. Link to the account queue, not the file. Suppress intermediate retry alerts and notices for deleted entries. Keep copyright notices in the existing DMCA process.

## Paid uploads in other athletes' playlists

Today a friend can play a shared playlist but `checkSongs` restricts adding uploads. Propose allowing a recipient of a paid owner's explicit share to add a reference to their own playlist. Keep the originating owner and share attached to the reference. Do not give the recipient ownership or onward sharing rights. Check the original grant, friendship, restrictions, active owner entry and tombstone when adding, displaying and requesting playback. An unshare or loss of eligibility disables the reference. Never authorize playback from a playlist entry or hash alone.

Apply the existing DMCA tombstone across owners, charts, pending jobs and borrowed references. Stop issuing playback links and cancel active access; previously issued signed links can persist until expiry. Include borrowed references in affected-playlist lookup. Preserve evidence under the existing retention rules. Restore only through the existing review process and recheck grants before playback.

**Policy for Derrick:** Is explicit sharing sufficient or should paid uploads be discoverable more broadly? This proposal keeps them private by default. Confirm whether a paid owner's downgrade ends existing borrowed access; proposed default is to suspend borrowed access, not delete the song.

## Future checks, not implementation approval

Verify two accounts can leave and return, duplicate files do not leak access, an offline Spark hands off once, and a late completion loses. Test deletion mid-transfer, restart cleanup, delivery retries without duplicate notices, revoked friendship, borrowed-playlist playback and takedown during conversion. Race a cache hit or late follow against completion and a lease retry: expect one Ready notice per channel. Delete and re-add: expect one new notice per channel. Verify generic launch and claim both exclude uploads at zero wait and during grace. Document retention and sharing terms before launch.

References: paired service `src/domain/music.js`, `src/domain/dmca.js`, `src/pipeline/generate.js`; AWS `src/index.js`, `src/worker-options.js`, `src/launcher.js`. The proposed private worker, borrowed references and completion delivery are new work, not current behavior.
