# Stop stale Cognito tokens from recreating erased accounts

Status: approved source implementation; deployment NOT approved.
Owner: Backend2 session-e5a42381-4b4d-4ec5-acb8-1ba73ec55cdb.
Coordinator: session-43415b9f-d800-4133-977e-393b093a76a8.
Beads: aerobeat-web-assembly-djok2 (integration), aerobeat-web-assembly-dq5rh (provider).

## Current decision and next check

Add one uncached live Cognito user lookup after JWT verification and before account resolution. Require Enabled and an exact subject match. Deleted users resolve as unauthenticated; other lookup failures stop the request before account writes. Keep ordinary first-login account creation. No erased-user tombstones or new retained personal data.

Next check: the same signed, unexpired token must get 401 after an under-13 age save deletes its provider user and athlete. It must not recreate any athlete, identity link or social profile. An adult-age retry must also get 401.

Approval: Coordinator43415 explicitly approved source implementation, IAM template changes and synthetic local checks at 16:03 ET December4. STOP before deployment while Coordinator obtains Derrick's approval. No AWS calls, production mutations, paid jobs or new UI.

## Scope and baselines

- Cognito provider worktree: ../.under13-erasure-cognito, branch review/under13-erasure-cognito, baseline1709821e9d6f1d7859868c8321a38cf13395094d.
- AWS adapter worktree: this repo, branch review/under13-erasure-vendor, installed baseline88a7813.
- Service remains unchanged at87ddd2b65948d28fefdfba4e8ec72ffc24388c6f, read from ../.ghosts-release-20261203/aerobeat-bsgen-service.
- Installed Lambda SHA: aJIrpcGdel84Uc8iweDiUvcKwJuu8p0sg0LisgNfC38=. Keep its package and pool IAM policy as rollback inputs before any later deployment.
- Existing canonical worktrees and unrelated dirty files are not edited.

## Diagnosis

The Cognito adapter currently checks signature, issuer, audience and expiry only. Account resolution then unconditionally calls findOrCreateByIdentity. Under-13 removal deletes the provider user, athlete and identity links. An unexpired old token therefore creates a NEW athlete ID. It does not restore erased data, but violates the no-account/guest contract. The observed installed non-401 response did not retain its exact status; this source diagnosis does not invent an installed200 result.

## Tasks

1. IN PROGRESS — plan, claim Beads and checkpoint source branches.
2. PENDING — provider child implements mandatory injected getUser(sub), taking the raw AdminGetUser response. Enabled must be true; UserAttributes must contain the same sub. UserNotFoundException returns null; operational failures propagate. Update provider unit tests and README. Bead dq5rh.
3. PENDING — parent wires AdminGetUser using the existing Cognito SDK client and adds only a pool-scoped read permission in the stack template. No production operation. Bead djok2.
4. PENDING — run real module/API composition with synthetic provider records and signed tokens, using the existing test runner: deleted JWT /me401/no writes; adult-age401; brand-new live user200; existing200; removed abs1 denied; provider failure no bootstrap. Run relevant vendor/provider suites and a build-only Lambda check.
5. PENDING — document changes, exact test results and staged deployment/rollback. Commit/push explicit files, verify remotes, report ready to Coordinator and stop before deployment.

## Gate review and evidence

This is an observed account-erasure failure, not speculative hardening. Keep all existing token signature, claim, tier and age checks. Add only the approved current-user lookup. Public-key caching remains; positive user-existence caching is prohibited. UI fidelity/screenshots: not applicable to this nonvisual API change. Synthetic local proof is not installed acceptance. Acceptance rows belong to this session's native tracker under semantic prefix under13-jwt; preserve the historical nine delivery rows and their evidence.

The provider child owns only its isolated provider tree. Parent owns Lambda/IAM and integration tests. One focused parent review and actual local build are sufficient; no separate audit chain.

## Deployment plan (awaiting Derrick approval)

1. Build a Node22 ESM Lambda bundle from service87ddd2b, the reviewed AWS adapter commit and reviewed Cognito commit. Preserve the deployed package and CloudFormation template first, verify their reported SHA and pin them in the release handoff.
2. Apply only the pool-scoped AdminGetUser permission through the owning stack's normal update workflow; wait for completion.
3. Upload the pinned bundle through the normal API deploy owner, verify Lambda's code SHA, then exercise an owned synthetic account: normal sign-in, under-13 removal, original JWT /me401 and adult-age401, and absence of recreated records.
4. On failure restore the captured prior Lambda package and original template via the normal deploy owner. This restores the known vulnerable behavior; keep the release blocked and avoid claiming erased sessions are protected. Do not silently roll forward or spend on other jobs.

## Results and resume

Implementation and tests pending. Timer rearmed; no deployment permitted. Native goal remains under Coordinator control; request reopening for this bounded follow-up rather than pretending the previous completed assignment is still active.
