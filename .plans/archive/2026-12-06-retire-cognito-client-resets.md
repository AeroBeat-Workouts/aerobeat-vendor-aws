# Stop legacy tests from changing sign-in settings

Status: COMPLETE — source-only regression passed December 6 00:51 ET.
Owner: Backend2, explicitly assigned by C4.
Bead: aerobeat-web-assembly-zffk.3.69.14.11.
Checkpoint before code changes: bb831a2, clean and pushed.
Result: both actual legacy entrypoints removed (195 shell lines), README updated,
and the focused regression passed 2/2 after first failing 0/2 on the old files.
No AWS calls or live workflow. Integration retains genuine browser acceptance.
ui_fidelity: not_applicable — two operator scripts, no UI.

## Decision and approved scope
C4 explicitly authorized fixing OR retiring the two legacy live E2E scripts.
Retire them. This removes the production-settings mutation entirely instead of
adding another configuration-merging tool. These manual workflows also toggle the
public client's password flow and run paid/model operations; retaining their
large legacy setup merely to preserve two old commands is not necessary here.
Tradeoff: these two old live music/playlist test entrypoints are no longer supported.
Their old results remain historical; no replacement live coverage is claimed.
Do not weaken any product authentication, age, privacy or cleanup control.

## Diagnosis before edits
### Exact observed failure
The actual production client lacked link/review callbacks while integration's
source expected them. The approved additive live repair is separately complete.
### Expected behavior
Running a test must not erase other sign-in return URLs or client attributes.
### Execution path
Each script defines flows() as update-user-pool-client with hard-coded URL lists.
Startup calls flows(ALLOW_ADMIN_USER_PASSWORD_AUTH); cleanup calls flows("").
Both calls replace the full lists and many unrelated client settings.
### Root cause
ops/e2e-music.sh:14 and ops/e2e-playlists.sh:7 explicitly omit the registered
link/review URLs. Source shows the exact destructive replacement mechanism.
### Alternatives and previous fixes
Manual live repair restores the lists but cannot stop the next script reset.
A separate manual vendor edit is not needed to explain this source defect.
No previous source fix has been attempted in this slice.
### Unknowns
It is not proved which past invocation last changed the live lists. No live script
will be run to find out. The old workflows' current live functionality is untested.
### Minimal reproduction and verification
Both old files exist and contain flows() plus startup/cleanup calls. A filesystem
regression must fail before retirement and pass only when both actual entrypoints
are absent. It reads files only and cannot call AWS or start a live E2E.
### Recommended fix
Delete both old scripts and stop README from advertising their commands. Keep the
regression in the existing test runner. No new runner, AWS helper or runtime gate.

## Execution and documentation
- Add/run the two-case retirement regression against the old source.
- Remove both legacy scripts, update README's affected operator guidance.
- Run the focused regression and diff checks; do not rerun unrelated477/136/25.
- Parent review the exact diff, commit/push owned changes, close only this Bead,
  archive this completed plan and send C4/Integration the source-only result.
- No AWS call, credentials, actors, settings, deployment, model or recording run.

## Debugging record
Problem: Legacy live tests overwrite shared production sign-in configuration.
Observed symptom: Required callbacks absent; exact replacement code in both scripts.
Root cause: Hard-coded full-client updates at startup and cleanup.
Evidence: Source lines14/7, startup and cleanup flows() invocations; live read.
Failed approaches: Live URL restoration alone does not remove source recurrence.
Corrective action: Retire the two unsafe manual entrypoints and their README commands.
Verification test: Two filesystem checks in the existing Node runner; no network.
Related files: ops/e2e-music.sh, ops/e2e-playlists.sh, README, focused regression.
Remaining uncertainty: No claim about past invocations or unrun live workflows.
