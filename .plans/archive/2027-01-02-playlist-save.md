# Bound playlist save work — #2728

Owner: session-a6479cff-da53-4f1a-9b6c-ea32ca4227c1, aerobeat-web-assembly-jaj5l. Completed Jan 2 at 10:32 AM ET. Server a185c06 installed. Save and logging proof is local-built only. Goal cap: Maximum safe integer.

Jan 2, 10:18 AM ET: bb75 confirmed cc406a6 including lower and upper keys only, no scan fallback, and template-only POST/PUT logging. Deployment conditional on standing approval, testing, independent review and Daily clearance. Coder f43243c1-7a4c-4246-93a0-29d301cde9bf verified running: implement hasMap and focused synthetic SDK tests only. Lead owns Lambda integration. Source logging test passed success, invalid JSON, thrown errors and unrelated routes.

**Decision:** use the existing byMap index instead of reading every chart. Guarded update under apr-3b9342e96e5b and bb75 GO passed Daily and installed public package checks. No retry of the original save, live playlist writes or gateway changes.

## Goal and scope

Keep admission based on stored public songs. Preserve maturity, availability, library, takedown and package checks. Keep catalog enumeration for offline and nightly jobs. Do not fetch, generate, charge or pick songs. Keep logs free of identifiers.

## Diagnosis

Problem: one Free private playlist save returned HTTP 503 around 9:34 AM ET Jan 2. The gateway hit 30 seconds; a Lambda invocation ended normally after 33.83 seconds. Without route logs we cannot associate that invocation conclusively or exclude a slow metadata read or write. Save outcome unknown.

Execution: createPlaylist calls checkSongs before savePlaylist. The first unpicked public song invokes isKnownPublicSong, which awaits all catalogMaps Scan pages on an empty or expired one-hour cache. This explains unbounded work, not necessarily that specific timeout. No product fix attempted yet.

Reproduction: local service music-save-http loopback fixture with the installed Lambda callback and synthetic DynamoDB pages. Four unpicked references, two repeated. Cold HTTP 201 consumed all four pages despite hits on page one. Warm HTTP 201 consumed zero. The normal fixture substitutes a Set and cannot expose this problem.

## Tasks and references

1. Done: trace the cold path against AWS 2d082a6 (src matches installed package) and service ce24a14. See #2728 and the Jan 2 incident above.
2. Done: coder finished the bounded lookup in src/index.js. Integrated in src/lambda.js for shared public eligibility. README documents legacy key limits. Focused catalog and logging tests passed 5/5.
3. Done: playlist POST/PUT logs contain only method, route template, status and elapsed milliseconds. Checked success, bad JSON, errors and unrelated routes with synthetic inputs.
4. Passed independent review: ZIP 7f3bf96d88a94fffbdae7024e980f043b013cff1bc442befc5829761c7a95cc9 with service ce24a14. Pico .review/jaj5l/check.mjs exercised the bundled handler, domain and lookup using local storage and synthetic DynamoDB. Four songs including an uppercase-only key: create 201 and update 200 each used five queries, no scan. Unavailable and mature 400; removed 410; no picks. Reviewer 21abb9d6-104c-4267-a0e0-5345c2141ac2 passed the ZIP, behavior, logs and release delta. All five non-handler entries matched rollback. No actionable feedback. Tracker keys jaj5l-save and jaj5l-log under the owner; nonvisual API, screenshots not applicable.
5. Done: Daily preflight passed at 10:29 AM ET. The previous ZIP f6d6f236 was verified for rollback. The server accepted a185c06 with the expected revision guard. Installed revision 21e9eb16-1dcd-473f-bbde-9ebbae358d69 is Active and Successful. The Daily stayed unchanged. Four public package reads returned 200, missing and invalid levels returned 404 and 400, readiness passed for three maps and 248/248 scheduled songs served. See Pico .review/jaj5l/deployment.log. No production saves, no retry and no claim about gateway timing or the original outcome. No further deployment authorized.
