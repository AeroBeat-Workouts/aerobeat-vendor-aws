# Main API pre-deploy checks · aerobeat-web-ui-bfbg.26

Dec 26 · a647 for bb75 · isolated source only. Never run deploy.sh or touch the cloud. Production requires Derrick’s explicit approval.

1. Verify queue restart/reset behavior with synthetic DynamoDB Local. Passed 5/5 in isolated containers against identical reviewed source, including concurrent presses, stale reads and 24-hour expiry.
2. Repair the index-only ZIP on AWS c5a7af7 paired with service e12b891. Require explicit local year metadata, validate it and include it beside index.mjs. Check a real offline ZIP and missing/invalid inputs. Keep daily guard before packaging and cloud mutations.
3. Compare packaged main with static installed 0c899c38 and the reviewed paired bundle. Document differences, run fresh independent QA, then request bb75 GO before merging. This is not deployment approval.

## Dec 26 · 1:30 PM ET — year packaging passes, release parity incomplete

Local ZIP SHA-256 32d36dafa812ab9045ae154c13ff820b4e5cad503bb69e33659dd31ef838ce61 contains index.mjs and radio-years.json at root. Node offline ZIP test passed 1/1 including invalid input and previous archive preservation. Daily guard tests passed 19/19. Independent reviewer 7f6718a1 confirmed both CRCs, metadata, bundle comparison and guard order. GO for this fix only.

Static comparison with the exact installed archive 0c899c387f1a52ce9d87fa37bc15b70c4dacb70974a19c466726f920a8d1256e:

- Year data matches byte for byte (4e789ebada54309060cfb0630b0407f99621879d5850f724e3d803a9595cf1e4). All 2,315 rows have artist, title and integer years from 1950 through 2026.
- Installed index 6d4af2c1 imports radio.mjs. Local index f1887d9d bundles stationYears directly and retains the sibling data lookup. The raw index diff is 46,000 insertions and 45,049 deletions. After removing only worktree path differences for AWS dependencies and vendor siblings, local index matches reviewed bfbg.25 bundle 9dc0388e exactly. See service plan 2026-12-26-api-parity.md for checked routes, account and recording rights, selected flags and Radio. No Search addition. Both indexes gate restart on existing jobs and exempt backfill. AWS and service src/test at the main bases match af5545b and f943eaa respectively.
- **Unresolved:** installed also contains bin/ffprobe, bin/ffmpeg, licenses/audio-codecs.txt and licenses/GPL-3.0.txt. None are in the local ZIP. Both entry points invoke ffprobe by name. Do not assume media duration works without it. Per bb75, keep this change year-only. Separate blocker aerobeat-web-ui-bfbg.27 must resolve codec inputs and runtime lookup before release. No installed test, deployment or cloud action.

## bfbg.27 · approved by bb75 after year-only 8344917 reached main

1. Use only the two ARM64 tools and two license files from the verified local 0c899c38 ZIP as external inputs. Pin their hashes, preserve permissions, never commit binaries or old JavaScript.
2. Test the offline ZIP, reject missing or changed inputs, and verify tool lookup on import of the packaged entry point. Document the local build command and limits.
3. Get fresh independent review and bb75 GO before merging. No cloud or deployment.

Offline ZIP 4c75bced07589f6eef4d6f61caf1407684f61ad92ddc77bff2868344dfd37a2c is 50,300,646 bytes. All five non-JavaScript files match 0c899c38 byte for byte. Both ARM64 tools have mode 0755. Compared with the year-only build, the only JavaScript difference puts the package bin directory first on PATH. Node 22 packaging tests passed 2/2, including import of the unpacked Lambda, resolving both commands without inherited Lambda paths, and missing/changed rejection for each of four files. Daily guard passed 19/19. Pico is x86-64; this verifies lookup, not ARM execution or an installed deployment.
