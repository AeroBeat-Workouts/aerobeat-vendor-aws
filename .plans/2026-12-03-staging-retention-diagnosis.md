# CANCELLED — staging retention inspection for dropped shared store

Derrick adopted Safe Harbor at11:16 ET on2026-12-03. The shared store and this follow-up are dropped. No product edit, lifecycle change, test execution, deployment or AWS state change occurred. The uncommitted proposed test was removed. Retain the following diagnosis only as historical context; do not resume or implement it.

## Exact observed failure

The held music code writes browser uploads to library-staging/<athlete>/<hash>/<random>. ops/deploy.sh configures expiration only for transient-audio/, relay-audio/ and captures/, plus incomplete multipart cleanup. It has no library-staging/ expiration. This is a source configuration gap; no production orphan was claimed or measured.

## Expected behavior and execution path

Unfinished temporary uploads should expire without expiring completed private/shared originals. beginUpload may replace an uploading entry with a new random staging key. If an earlier PUT completed but the workflow was abandoned/retried, that previous key is no longer referenced. completeUpload/remove clean the current key, not that superseded key. The new prefix also applies when shared audio is OFF.

## Most likely cause and alternatives

The handoff added a temporary prefix without adding it to the existing S3 lifecycle policy. Incomplete multipart cleanup does not expire completed PUT objects. No source sweeper for superseded keys was found. An out-of-band bucket policy is unknown and would be replaced by the checked-in deploy configuration anyway.

## Previous fixes and unknowns

No previous fix was attempted. The earlier YouTube correction fixed a different transient prefix. Actual S3 retention is not being exercised during this source-only scope.

## Minimal reproduction and proposed verification

Parse the actual lifecycle JSON in ops/deploy.sh and require an enabled one-day rule for library-staging/. The focused test should fail before the change. Preserve the existing final library-audio/ and song-audio/ data with no new expiration. Run the vendor tests and bash syntax check after the correction.

## Recommended fix

Add one prefix-specific one-day lifecycle rule to the existing policy, not a new sweeper, table or cleanup framework. This affects only a later authorized deployment; it neither enables shared audio nor changes the live backend.

```text
Problem: temporary upload prefix has no source-defined expiry.
Observed symptom: library-staging/ absent from the configured lifecycle rules.
Root cause: new random staging keys were added without the matching temporary-object rule.
Evidence: held music.beginUpload/completeUpload/remove and ops/deploy.sh line44.
Failed approaches: none.
Corrective action: one existing-policy prefix rule.
Verification test: focused staging-retention test, vendor suite, bash -n.
Related files/components: music staging and S3 lifecycle configuration.
Remaining uncertainty: source/local verification is not an installed S3 cleanup claim.
```
