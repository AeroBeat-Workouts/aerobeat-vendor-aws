# Prevent erased accounts from returning through old sign-in tokens

Status: source checks PASS; narrow deployment approved; installed checks next.
Owner: Backend2/session-e5a42381-4b4d-4ec5-acb8-1ba73ec55cdb.
Coordinator: session-43415b9f-d800-4133-977e-393b093a76a8.
Beads: aerobeat-web-assembly-djok2 (integration/deployment), aerobeat-web-assembly-dq5rh (provider, complete).

## Decision and next check

Every verified Cognito ID token requires a live, uncached user lookup before resolving or creating an athlete. The user must be enabled and its subject must match the signed token. Deleted users get401. Provider errors stop the request without account writes. Normal first sign-in still works. No deletion marker or extra personal-data retention is added.

The lookup uses signed cognito:username when available, otherwise signed sub. This preserves Google/federated sign-in: AWS documents a provider username for those users. The returned sub must still match the signed sub, never the lookup username. Reference: https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_AdminGetUser.html .

Next: update only the API role permission and Lambda code, then verify original-token replay401/no recreated records, fresh live-user200 and existing-user200. Friends owner ce35fc1e owns three fresh controlled actors and records safe status/body plus exact record absence. Tokens stay in RAM.

Coordinator approved source work at16:03ET December4. At16:14ET he relayed Derrick's deployment approval from16:13ET. At16:16ET he specified the scope: verify old SHA, preserve its package, add only pool-scoped AdminGetUser and update API code. No broad deploy.sh, worker launch, paid benchmark, recording stack change or client activation.

## Source and completed checks

- COMPLETE: plan checkpoint3969b4a pushed before edits; isolated branches protect canonical worktrees and other owners' work.
- COMPLETE: provider branch review/under13-erasure-cognito at aa5f21c190624b4ea1712026a459337d45a6557b. Mandatory getUser(usernameOrSub); enabled/matching subject required; UserNotFoundException returns null; other errors propagate. JWKS cache preserved; no positive-user cache. Child and parent independently passed11/11 unit cases, including signed Google username lookup and subject mismatch rejection. Provider Bead closed; remote verified.
- COMPLETE: this vendor branch review/under13-erasure-vendor starts at installed88a7813. Changes: existing Lambda composition, existing IAM template in ops/deploy.sh, README and focused integration test. No new dependency, framework or service product change.
- COMPLETE: service unchanged at87ddd2b65948d28fefdfba4e8ec72ffc24388c6f from ../.ghosts-release-20261203/aerobeat-bsgen-service.
- COMPLETE: four real-module API integration cases use locally signed, unexpired RSA JWTs and fake SDK transports. Erase through the actual Friends age route; original JWT /me401 and adult-age PUT401; zero new athlete/identity/email writes and unchanged social file; deleted abs1 denied. Fresh/live existing users200 with uncached lookups. Disabled/mismatched users401. Provider failure500/no writes; recovery can bootstrap.
- COMPLETE: final full vendor suite111 passing/0 failing. Unavailable AWS-emulator cases explicitly SKIP. This is not installed Dynamo acceptance. Tests use existing runner and Node resolve hooks mapping sibling service/provider imports to the review pins, not a parallel test framework. No fix-removal experiment.
- COMPLETE: actual Node22 ESM Lambda builds/imports, OPTIONS204, syntax/shell checks and git diff --check pass. Inputs:40 pinned service/src files, one reviewed provider input,32 existing frozen external dependency inputs; no canonical service/src input. Final zip dist/lambda.zip SHA256/base64 cRTgyoTkOUl38sqXA6TysB5e1+7SFoGJ7hhdZMz/GQ4=.
- IN PROGRESS: commit/push source checkpoint, narrow deployment, installed checks, final handoff and close integration Bead.

UI screenshots: not applicable, nonvisual API. Source proof does not mean installed acceptance. Native tracker: session owner above, semantic prefix under13-jwt; historical completed delivery results are not new-build installed proof.

## Verified baseline and rollback

At16:16ET, actual API configuration was Active/Successful, SHA aJIrpcGdel84Uc8iweDiUvcKwJuu8p0sg0LisgNfC38=, revision00f06701-bdd7-42f8-bc65-f5412b30e737, lastModified2026-12-04T00:55:23Z. Runtime6364 independently confirmed. API is NOT CloudFormation-managed. The separate recording-analysis stack is unrelated.

Runtime captured exact installed rollback bytes at16:17:50: /home/derrick/.dsh/projects/aerobeat/aerobeat-vendor-aws/.tmp/api-rollback-87ddd2b-88a7813-20261204T1617.zip (884141bytes,mode600), SHA exactly aJIr…. No signed download URL was printed or retained. Keep this ZIP until the release owner retires the rollback point.

The original API inline policy is .tmp/api-role-policy-before.json; the candidate is .tmp/api-role-policy-after.json. Parsed comparison proves the ONLY change is AdminGetUser on arn:aws:cognito-idp:us-east-1:843645575621:userpool/us-east-1_5vfqfRKzQ. Existing role boundary aerobeat-agent-admin/v9 already permits region-us-east-1 actions and is NOT changed. These ignored local policy files are not committed.

## Exact narrow deployment

After checking the baseline SHA again and source push, run from this vendor worktree:

```sh
aws --profile aerobeat --region us-east-1 iam put-role-policy --role-name aerobeat-api --policy-name aerobeat-api --policy-document file://.tmp/api-role-policy-after.json
aws --profile aerobeat --region us-east-1 lambda update-function-code --function-name aerobeat-api --revision-id 00f06701-bdd7-42f8-bc65-f5412b30e737 --zip-file fileb://dist/lambda.zip
aws --profile aerobeat --region us-east-1 lambda wait function-updated-v2 --function-name aerobeat-api
```

Verify final candidate SHA and Active/Successful before Friends checks. Record only safe status/body and whitelisted configuration, never environment or bearer tokens. If installed checks fail, restore the captured original ZIP with the then-current revision, wait and verify aJIr…. Restore the original inline policy with put-role-policy. This rollback restores the known old-token bug: report a failed rollout plainly. Do not broaden scope or silently roll forward.

## Resume

All final local checks passed. Source checkpoint and narrow deployment are next; exact rollback ZIP and Friends acceptance ownership are ready. Do not claim recordings are installed: current API is service87ddd2b plus only this authentication fix.
