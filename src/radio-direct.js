import * as radioS3 from '@aws-sdk/client-s3';
import * as radioDDB from '@aws-sdk/client-dynamodb';
import * as radioDoc from '@aws-sdk/lib-dynamodb';
import { createS3BlobStore, PROJECT_TAG } from './index.js';
import { runRadioRecovery } from './radio-recovery.js';
import { runRadioNightly } from './recs-job.js';
import { createRadioStorage } from './radio-storage.js';
import { readRadio } from '../../aerobeat-bsgen-service/src/domain/radio-read.js';
import { normalizeRecipe } from '../../aerobeat-bsgen-service/src/domain/identity.js';

// Direct invocation only, before API initialization. No application secrets or other jobs.
export async function directRadio(event, context) {
  if ('requestContext' in event || 'httpMethod' in event || !context?.getRemainingTimeInMillis) {
    throw new Error('Expected direct Lambda invocation');
  }
  const { BUCKET: Bucket, TABLE_PREFIX: prefix = 'aerobeat-', STABLE_VERSION: bsgenVersion,
    STABLE_WEIGHTS: weightsHash, CONVERTER_VERSION: converterVersion, CONVERTER_PROFILE: profileHash = 'default' } = process.env;
  if (!Bucket || prefix !== 'aerobeat-' || !bsgenVersion || !weightsHash || !converterVersion) throw new Error('Missing Radio configuration');
  const s3 = new radioS3.S3Client({ maxAttempts: 1 });
  const ddb = new radioDDB.DynamoDBClient({ maxAttempts: 1 });
  try {
    const doc = radioDoc.DynamoDBDocumentClient.from(ddb, { marshallOptions: { removeUndefinedValues: true } });
    const { get } = createS3BlobStore({ bucket: Bucket, client: s3 });
    const blobs = {
      get,
      async absent(Key) {
        try { await s3.send(new radioS3.HeadObjectCommand({ Bucket, Key })); }
        catch (error) {
          if (error.name === 'NotFound' && error.$metadata?.httpStatusCode === 404) return true;
          throw error;
        }
        return false;
      },
      // Unlike the normal immutable store, even an identical existing object must stop recovery.
      async put(Key, Body, options) {
        if (event.mode !== 'recover' || !/^stations\/2026-12-2[56]\.json$/.test(Key) || options?.ifAbsent !== true) {
          throw new Error('Unsafe Radio recovery write');
        }
        await s3.send(new radioS3.PutObjectCommand({ Bucket, Key, Body, IfNoneMatch: '*',
          Tagging: `${PROJECT_TAG.Key}=${PROJECT_TAG.Value}`, ChecksumAlgorithm: 'SHA256', ContentType: 'application/json' }));
        console.log(JSON.stringify({ radioCreated: Key, bytes: Body.length }));
      },
    };
    return await runRadioRecovery(event, { doc, prefix, blobs, recipe: normalizeRecipe({ bsgenVersion, weightsHash }),
      converter: { converterVersion, profileHash }, yearFile: new URL('./radio-years.json', import.meta.url),
      remaining: () => context.getRemainingTimeInMillis(), runRadioNightly, createRadioStorage, readRadio });
  } finally {
    s3.destroy();
    ddb.destroy();
  }
}
