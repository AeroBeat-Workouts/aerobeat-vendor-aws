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
