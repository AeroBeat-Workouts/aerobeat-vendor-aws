import { ScanCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { canonicalMapId } from "../../aerobeat-bsgen-service/src/domain/identity.js";

/**
 * Metadata-only, operator-invoked catalog migration. No client/credentials are
 * constructed here and importing this module performs no work. Dry by default.
 *
 * Cursor is DynamoDB's raw LastEvaluatedKey ({chartKey}); persist it only after a
 * successful call. An interrupted/failed call may have updated part of a page:
 * replay from the previous cursor is safe (canonical rows are skipped). Conflicts
 * are counted, not retried; a later fresh scan is needed to revisit them. A Scan
 * is not a table-wide snapshot or proof that the eventually consistent GSI is ready.
 * Only mapRef is SET: stored identity, recipe, chart keys and blob bytes stay intact.
 *
 * @param {{table: string, doc: {send: Function}, dryRun?: boolean,
 * maxPages?: number, pageSize?: number, cursor?: {chartKey: string}|null}} options
 */
export async function backfillCanonicalMapRef({ table, doc, dryRun = true, maxPages = 1, pageSize = 100, cursor = null }) {
  if (typeof table !== "string" || !table.trim()) throw new TypeError("table is required");
  if (!doc || typeof doc.send !== "function") throw new TypeError("injected doc.send is required");
  if (typeof dryRun !== "boolean") throw new TypeError("dryRun must be boolean");
  for (const [name, value] of Object.entries({ maxPages, pageSize })) {
    if (!Number.isInteger(value) || value < 1 || value > 1000) throw new RangeError(`${name} must be an integer from 1 to 1000`);
  }
  if (cursor !== null && (typeof cursor !== "object" || Array.isArray(cursor) ||
      Object.keys(cursor).length !== 1 || typeof cursor.chartKey !== "string" || !cursor.chartKey)) {
    throw new TypeError("cursor must be null or {chartKey: nonempty string}");
  }
  const counts = { pages: 0, scanned: 0, candidates: 0, alreadyCanonical: 0, skipped: 0, updated: 0, conflicts: 0 };
  let nextCursor = cursor;
  do {
    const page = await doc.send(new ScanCommand({
      TableName: table, Limit: pageSize, ConsistentRead: true,
      ...(nextCursor ? { ExclusiveStartKey: nextCursor } : {}),
      ProjectionExpression: "#key, #provider, #id, #digest, #ref",
      ExpressionAttributeNames: { "#key": "chartKey", "#provider": "provider", "#id": "mapId", "#digest": "inputDigest", "#ref": "mapRef" },
    }));
    counts.pages += 1;
    for (const record of page.Items ?? []) {
      counts.scanned += 1;
      if (![record.chartKey, record.provider, record.mapId].every((value) => typeof value === "string" && value.length > 0)) {
        counts.skipped += 1;
        continue;
      }
      const canonicalRef = `${record.provider}#${canonicalMapId(record.provider, record.mapId)}`;
      if (record.mapRef === canonicalRef) {
        counts.alreadyCanonical += 1;
        continue;
      }
      counts.candidates += 1;
      if (dryRun) continue;
      const names = { "#key": "chartKey", "#provider": "provider", "#id": "mapId", "#digest": "inputDigest", "#ref": "mapRef" };
      const values = { ":canonical": canonicalRef, ":provider": record.provider, ":id": record.mapId };
      const conditions = ["attribute_exists(#key)", "#provider = :provider", "#id = :id"];
      for (const [field, alias, valueAlias] of [["inputDigest", "#digest", ":digest"], ["mapRef", "#ref", ":previousRef"]]) {
        if (record[field] === undefined) conditions.push(`attribute_not_exists(${alias})`);
        else {
          conditions.push(`${alias} = ${valueAlias}`);
          values[valueAlias] = record[field];
        }
      }
      try {
        await doc.send(new UpdateCommand({
          TableName: table, Key: { chartKey: record.chartKey },
          UpdateExpression: "SET #ref = :canonical",
          ConditionExpression: conditions.join(" AND "),
          ExpressionAttributeNames: names, ExpressionAttributeValues: values,
        }));
        counts.updated += 1;
      } catch (error) {
        if (error?.name !== "ConditionalCheckFailedException") throw error;
        counts.conflicts += 1;
      }
    }
    nextCursor = page.LastEvaluatedKey && Object.keys(page.LastEvaluatedKey).length ? page.LastEvaluatedKey : null;
  } while (nextCursor && counts.pages < maxPages);
  return { dryRun, counts, nextCursor };
}
