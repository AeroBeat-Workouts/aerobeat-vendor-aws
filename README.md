# aerobeat-vendor-aws

AWS implementations of the `aerobeat-bsgen-service` vendor seams. The service
itself never imports AWS; this package supplies the stores it runs on in production.

| Seam | AWS | Notes |
| :--- | :--- | :--- |
| BlobStore | S3 | Objects tagged `project=aerobeat`. CDN invalidation on delete is a TODO once CloudFront exists. |
| CatalogStore | DynamoDB | One table, GSIs `byMap` and `byIntermediate`. |
| QueueStore | DynamoDB | Lease and fence via conditional writes on `leaseId`. SQS cannot fence a stale worker, so it is not the authority. |
| Takedown store | DynamoDB | `tombstone` row per map plus `audit#…` rows. |

Tables are pay-per-request and tagged `project=aerobeat`. `ensureTables` creates
them; `ensureBucket` creates the bucket (for emulators or first setup).

Transient YouTube audio lives under `transient-audio/`. In production, add an S3
lifecycle rule that expires that prefix after 1 day, as a backstop to the service's
own sweeper.

## Tests

`npm test` runs the seam contract against both the service's local stores and these
AWS stores. The AWS half runs against local emulators, never a real account:

```sh
docker run -d --rm --name aerobeat-s3  -p 19090:9090 -e initialBuckets=aerobeat-test adobe/s3mock
docker run -d --rm --name aerobeat-ddb -p 18000:8000 amazon/dynamodb-local
npm install && npm test
```

If the emulators are not reachable, the AWS half is skipped with a printed notice.
`aerobeat-e2e-testing/test/e2e/aws-stores.test.js` runs the full pipeline and API on
these stores.

## Not yet

Compute (GPU workers on g6.xlarge), the API front door (API Gateway/Lambda),
CloudFront, and infrastructure code. Those need real AWS access.

## Deployed (2026-11-29)

`ops/deploy.sh` (rerun to update) deployed the API to **https://api.aerobeat-workouts.com**
in us-east-1. Everything is named `aerobeat-*` and tagged `project=aerobeat`:

| Resource | Purpose |
|---|---|
| S3 `aerobeat-charts-<account>` | Converted charts and raw bsgen charts; `transient-audio/` expires after 1 day; private |
| DynamoDB `aerobeat-{catalog,queue,takedowns,usage}` | Same stores as local, on-demand billing |
| Lambda `aerobeat-api` (arm64, 1 GB) | The service API; never generates, queues for GPU workers |
| HTTP API `aerobeat-api` + custom domain | `api.aerobeat-workouts.com`, CORS for the game site and localhost:5173, 20 req/s |
| Secrets Manager `aerobeat-admin-token` | Admin bearer token until an account system exists |
| IAM role `aerobeat-api` | Only these resources; capped by the agent policy boundary |

Live smoke test passed: cache miss 404, guest request 401, admin request 202 queued,
job status 200, takedown then 410, restore 200, CORS for aerobeat-workouts.com.
Cost at idle is near zero (pay-per-request everything); the GPU worker is the real
cost and waits on the quota request.

## License

The code is [MIT](LICENSE), Copyright (c) 2026 Gambit Games LLC.

Third-party files keep their own licenses:

- the AWS SDK for JavaScript (Apache 2.0).
- `esbuild` (MIT).

AeroBeat, the AeroBeat logo and AeroBeat art are trademarks of Gambit Games LLC. The open-source license covers the code only and grants no right to use the AeroBeat name or branding; forks must use a different name.
