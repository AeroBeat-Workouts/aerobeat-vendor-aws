# Canonical playlist NPS metadata

Status: complete, awaiting parent integration. Owner: isolated NPS coder. Bead: aerobeat-web-assembly-0nli (parent claimed).

## Decision
Approved corrected curation rule 4 uses each source Standard Expert chart's notes per second (NPS), falling back to Hard only if Expert is absent. This vendor slice exposes the real metric to the service's existing playlist-check handler. No storage, presigning, sender, configuration, AWS, deployment, main or public-data change is authorized. Push only review/api-013-nps.

## Tasks and results
1. [complete] Read READMEs and trace Lambda's song-info metadata path. BeatSaver latest versions[0].diffs directly exposes characteristic, difficulty and numeric nps. The old Lambda response omitted it.
2. [complete] Extract the existing lookup into src/song-info.js and import that exact function in Lambda. Add only selected NPS metadata; preserve network/audio probes and all old metadata.
3. [complete] Add three focused tests for Expert preference, Hard fallback and missing metric/provider/version handling. Run npm ci --ignore-scripts then full npm test: 30 passing, 0 failing. Existing runner skipped AWS emulator cases because the local emulators are unavailable. No AWS credentials or live writes used.
4. [complete] Update README and curation tool-table wording. Canonical rule 4 lines 63–66 remains unchanged.
5. [complete] Read-only real provider probe returned 4b4 Expert 4.057, 80b Hard 4.087, 2eece Expert 0.893 NPS; all audio probes available. Current upstream BPM 228/169/132 differs from the reported 170/169/132 and does not affect NPS ordering.

## Contract and limits
Internal DTO adds nps:number|null and npsDifficulty:Expert|Hard|null. Invalid Expert NPS never falls back to an otherwise valid Hard. ExpertPlus, other modes, older versions and BPM are never substituted. Non-BeatSaver lookup still returns null. Existing converted bundles do not declare source Standard NPS, so absent metrics fail explicitly in the service; no fake attestation or derived gameplay-target substitute was added.

The companion service plan is .plans/2026-12-03-nps-workout-curve.md in the assigned service worktree. Service domain and actual handler tests cover the curve and report persistence/submission gating. Parent owns integration, local HTTP and deployed acceptance. Nonvisual slice: screenshots N/A. Local unit/provider evidence is not installed acceptance.
