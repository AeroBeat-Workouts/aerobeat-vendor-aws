# Stop old sign-in tokens from recreating erased accounts

Status: COMPLETE — source, narrow deployment and installed checks passed December4,2026.
Owner: Backend2/session-e5a42381-4b4d-4ec5-acb8-1ba73ec55cdb. Coordinator43415.
Bead: aerobeat-web-assembly-djok2. Provider child dq5rh also complete.

## Result

An under-13 user's old, unexpired Cognito token now gets401 instead of creating another athlete. New and existing live users still get200. Each verified token requires a current, enabled Cognito user with the same signed subject. There is no positive-user cache or deletion marker. A provider error stops account writes. Signed cognito:username preserves Google sign-in; signed sub is the local fallback. The response subject must match sub, never the lookup username.

This fixes token replay, not every existing retention rule. The installed check separately found two rows left by the old erasure flow: a music-rights timestamp and an age-band audit. They were identical before and after both denied replays. Follow-up daks5 is approved SOURCE ONLY; keep this JWT fix live and HOLD that follow-up's deployment for Derrick tonight.

## Exact source and validation

- Service unchanged:87ddd2b65948d28fefdfba4e8ec72ffc24388c6f, from the frozen Ghost release worktree.
- Vendor functional code:c9d8d690781e757b95362b1b8ccd3d836df5c498, review/under13-erasure-vendor. Provider:aa5f21c190624b4ea1712026a459337d45a6557b, review/under13-erasure-cognito. Both pushed and remote-verified before deployment. Later documentation/ignore edits do not change that bundle.
- Parent independently passed provider11/11, vendor111/111 including four real-domain signed-JWT API regression cases. Unavailable AWS-emulator cases explicitly SKIP. Local cases cover both erased-token401 routes/no NEW writes, fresh/existing200, disabled/mismatched401, removed abs1 denial and provider failure500/no bootstrap. Fake SDK transport is local proof, not installed acceptance.
- Actual Node22 ESM Lambda built/imported and returned OPTIONS204; syntax, shell syntax and diff checks passed. Inputs:40 pinned service/src files, one reviewed provider input and32 existing frozen external package inputs. Canonical source trees were not substituted or modified.

## Approval and actual deployment

Coordinator approved source16:03ET and relayed Derrick's16:13ET deployment approval at16:14ET. At16:16ET he required exact old-SHA check, exact rollback package and only API code plus the pool read permission. API is managed by ops/deploy.sh, not CloudFormation; the broad script was NOT run. No worker, recording stack, paid job or client release changed.

Before mutation the live SHA was aJIrpcGdel84Uc8iweDiUvcKwJuu8p0sg0LisgNfC38=, revision00f06701-bdd7-42f8-bc65-f5412b30e737. Runtime6364 captured exact884141-byte rollback ZIP and independently verified that SHA. Parent rechecked both ZIP hashes and the old live SHA immediately before updating.

Applied with profile aerobeat, region us-east-1:

```sh
aws --profile aerobeat --region us-east-1 iam put-role-policy --role-name aerobeat-api --policy-name aerobeat-api --policy-document file://.tmp/api-role-policy-after.json
aws --profile aerobeat --region us-east-1 lambda update-function-code --function-name aerobeat-api --revision-id 00f06701-bdd7-42f8-bc65-f5412b30e737 --zip-file fileb://dist/lambda.zip
aws --profile aerobeat --region us-east-1 lambda wait function-updated-v2 --function-name aerobeat-api
```

Actual final configuration: SHA cRTgyoTkOUl38sqXA6TysB5e1+7SFoGJ7hhdZMz/GQ4=; Active/Successful; lastModified2026-12-04T21:27:55Z; revision d08d13ae-6718-4762-a97a-4e8068f6d485. Job bash-148 exited0 and was collected. Parsed policy comparison proved the ONLY change was AdminGetUser beside AdminDeleteUser on arn:aws:cognito-idp:us-east-1:843645575621:userpool/us-east-1_5vfqfRKzQ. Live readback matched. Boundary aerobeat-agent-admin/v9 was not changed.

## Actual installed acceptance

Friendsce35 ran three fresh, controlled Cognito actors at16:41:57–16:42:26ET. Job169 exited0. Parent read and independently validated the complete result JSON:14 expected HTTP results,12×200 plus2×401. Fresh bootstrap and existing-account GET returned200 with stable athlete IDs. Under-13 erasure returned200 with {"band":"under13","removed":true}; Cognito was then absent. The ORIGINAL token returned401 for GET /v1/me and PUT /v1/me/age with this exact body on both:

```json
{"code":"unauthenticated","message":"not signed in","retryable":false}
```

Original athlete, identity and email links were absent before and after each replay. Activity rows stayed0. Full sorted social PK/SK/payload snapshots were deeply equal: no added, changed or deleted rows. The two preexisting rights/audit rows are daks5, not replay writes. The first16:32 runner stopped after GET401 because it incorrectly required absolute-zero social rows without a baseline; it did NOT test the adult PUT. The16:42 rerun supplied the proper before/after proof and both actual401s.

Exact status/body and cleanup record: /home/derrick/.dsh/projects/aerobeat/aerobeat-web-assembly-friends-ui/.tmp/friends-under13-auth-20261204-1642/result.json (controller.log alongside). No token was stored. All three owned Cognito identities and20 exact rows/partitions were cleaned and read absent. Email/SMS flags stayedOFF, cleanup errors[]. No customer/shared actors or browser were used.

## Retained rollback and handoff

Original installed ZIP: /home/derrick/.dsh/projects/aerobeat/aerobeat-vendor-aws/.tmp/api-rollback-87ddd2b-88a7813-20261204T1617.zip, mode600, SHA aJIr…. Original/after role policies remain in this worktree's ignored .tmp; exact current cRTg package is dist/lambda.zip. Do not delete those release rollback points casually. Rollback would restore the old ZIP using the then-current revision, wait/verify aJIr…, then restore api-role-policy-before.json. That restores the known token bug, so report any rollback plainly. No rollback was required.

Native matrix owner is this session; keys under13-jwt-local-regression and under13-jwt-installed-erasure. Screenshots are not applicable to a nonvisual API. Original nine Backend2 delivery proofs are historical in ../.backend2-integration/.plans/archive/2026-12-03-backend-queue.md, not reverified on this Lambda. New bounded follow-ups replace that completed tracker scope without retracting its archived results.

Continue only daks5 source cleanup in ../.under13-retention-service. Deployment of that follow-up remains held. Future recording API deployment must carry this mandatory provider callback and Lambda wiring; it must not silently replace the live authentication fix with an older adapter. No further auth verification or cloud run is needed for djok2.
