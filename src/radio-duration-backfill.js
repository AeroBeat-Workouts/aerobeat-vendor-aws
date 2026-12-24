import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { radioDuration } from '../../aerobeat-bsgen-service/src/domain/radio-ready.js';

// Separate from nightly. Supply eligible base rows from radioFamilies and a
// writer only for an approved migration. A fresh scan skips completed rows.
export async function backfillRadioDurations({ families, blobs, table, writer }) {
  const result = { measured: 0, unusable: 0, skipped: 0, updated: 0 };
  for (const row of families.values()) {
    const { chartKey, packageBlobKey, packageSha256, sourceVersionHash } = row;
    if (row.provider !== 'beatsaver' || row.recipe?.musicalVariants ||
        row.radioDurationSeconds !== undefined || !packageSha256) {
      result.skipped++;
      continue;
    }
    const bytes = await blobs.get(packageBlobKey);
    if (!bytes || createHash('sha256').update(bytes).digest('hex') !== packageSha256) {
      result.skipped++;
      continue;
    }
    const seconds = radioDuration(JSON.parse(gunzipSync(bytes).toString('utf8')));
    if (seconds === null) result.unusable++;
    else result.measured++;
    if (!writer) continue;
    await writer.send(new UpdateCommand({
      TableName: table, Key: { chartKey },
      UpdateExpression: 'SET radioDurationSeconds = :seconds',
      ConditionExpression: 'attribute_not_exists(radioDurationSeconds) AND packageBlobKey = :blob AND packageSha256 = :sha AND sourceVersionHash = :version',
      ExpressionAttributeValues: { ':seconds': seconds, ':blob': packageBlobKey, ':sha': packageSha256, ':version': sourceVersionHash },
    }));
    result.updated++;
  }
  return result;
}
