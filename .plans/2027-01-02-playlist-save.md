# Bound playlist save work — #2728

Owner: session-a6479cff-da53-4f1a-9b6c-ea32ca4227c1, aerobeat-web-assembly-jaj5l. Local only. Goal cap: Maximum safe integer.

**Decision:** use the existing byMap index instead of reading every chart. Next check: verify legacy key behavior and prove a four-song cold save never scans. No retry of the original save, live reads, deployment, or gateway changes.

## Goal and scope

Keep admission based on stored public songs. Preserve maturity, availability, library, takedown and package checks. Keep catalog enumeration for offline and nightly jobs. Do not fetch, generate, charge or pick songs. Keep logs free of identifiers.

## Diagnosis

Problem: one Free private playlist save returned HTTP 503 around 9:34 AM ET Jan 2. The gateway hit 30 seconds; a Lambda invocation ended normally after 33.83 seconds. Without route logs we cannot associate that invocation conclusively or exclude a slow metadata read or write. Save outcome unknown.

Execution: createPlaylist calls checkSongs before savePlaylist. The first unpicked public song invokes isKnownPublicSong, which awaits all catalogMaps Scan pages on an empty or expired one-hour cache. This explains unbounded work, not necessarily that specific timeout. No product fix attempted yet.

Reproduction: local service music-save-http loopback fixture with the installed Lambda callback and synthetic DynamoDB pages. Four unpicked references, two repeated. Cold HTTP 201 consumed all four pages despite hits on page one. Warm HTTP 201 consumed zero. The normal fixture substitutes a Set and cannot expose this problem.

## Tasks and references

1. Done: trace the cold path against AWS 2d082a6 (src matches installed package) and service ce24a14. See #2728 and the Jan 2 incident above.
2. Pending: src/index.js and src/lambda.js, focused tests. Query only the requested map with a bounded result. Check lower and upper legacy keys and document mixed-case limits. Maintain shared public package eligibility.
3. Pending: record only method, route template, status and elapsed milliseconds for playlist saves. Exercise success and failure with synthetic identifiers and confirm no input values escape.
4. Pending: update README, run the actual offline package against synthetic stores and obtain fresh review. Tracker keys jaj5l-save and jaj5l-log under the owner; nonvisual API, screenshots not applicable. Report to bb75 for separate release direction. No new product gates.
