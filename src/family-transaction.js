import { TransactGetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { canonicalMapId } from "../../aerobeat-bsgen-service/src/domain/identity.js";

const text = value => typeof value === "string" && value.trim().length > 0;
const pin = row => text(row?.chartKey) && text(row.packageSha256);
const pointer = row => pin(row) && text(row.packageBlobKey);

// Catalog rows are JSON metadata, not packages. Preflight UTF-8 sizes; DynamoDB
// still enforces exact stored sizes (including documents read by conditions).
const bytes = value => Buffer.byteLength(JSON.stringify(value));

/** Supply a dedicated document client with maxAttempts: 1 and removeUndefinedValues: true. */
export function createFamilyPublisher({ doc, catalogTable, takedownTable }) {
  if (!text(catalogTable) || !text(takedownTable) || catalogTable === takedownTable) {
    throw new Error("Invalid family tables");
  }
  return async function publishFamily({ records, basePin, previous }) {
    const cpu = basePin != null;
    if (!Array.isArray(records) || records.length !== (cpu ? 18 : 19) || (cpu && !pin(basePin)) ||
        !Array.isArray(previous) || previous.length !== records.length) {
      throw new Error("Invalid family shape");
    }
    const { provider, mapId } = records[0] ?? {};
    if (provider !== "beatsaver" || !text(mapId) || !/^[0-9a-f]+$/i.test(mapId)) throw new Error("Invalid family map");
    const id = canonicalMapId(provider, mapId);
    const spellings = new Set([id, id.toUpperCase()]);
    const keys = new Set(cpu ? [basePin.chartKey] : []);
    const writes = [], reads = [];
    const expected = [];
    function checkMap(row) {
      if (row.provider !== provider || !text(row.mapId) || canonicalMapId(provider, row.mapId) !== id) {
        throw new Error("Mismatched family map");
      }
      spellings.add(row.mapId);
    }
    for (const [i, record] of records.entries()) {
      if (!pointer(record) || keys.has(record.chartKey)) throw new Error("Invalid or duplicate family pointer");
      checkMap(record);
      const { chartKey, packageSha256, packageBlobKey } = record;
      keys.add(chartKey);
      const old = previous[i];
      if (old !== null) {
        if (!pointer(old) || old.chartKey !== chartKey) throw new Error("Invalid previous family pointer");
        checkMap(old);
      }
      const Item = { ...record, mapRef: `${provider}#${id}` };
      if (bytes(Item) > 400 * 1024) throw new Error("Family item too large");
      writes.push({ Put: { TableName: catalogTable, Item, ...(old === null ? {
        ConditionExpression: "attribute_not_exists(chartKey)",
      } : {
        ConditionExpression: "packageSha256 = :sha AND packageBlobKey = :blob",
        ExpressionAttributeValues: { ":sha": old.packageSha256, ":blob": old.packageBlobKey },
      }) } });
      reads.push({ Get: { TableName: catalogTable, Key: { chartKey } } });
      expected.push({ chartKey, packageSha256, packageBlobKey,
        ...(cpu && record.variantHeuristicVersion ? { variantHeuristicVersion: record.variantHeuristicVersion } : {}) });
    }
    if (cpu) {
      const { chartKey, packageSha256 } = basePin;
      const Get = { TableName: catalogTable, Key: { chartKey } };
      const fields = { packageSha256 };
      const values = { ':sha': packageSha256 };
      let condition = 'packageSha256 = :sha';
      if (basePin.sourceVersionHash != null) {
        if (!text(basePin.sourceVersionHash) || !pointer(basePin)) throw new Error('Invalid source pin');
        fields.sourceVersionHash = values[':source'] = basePin.sourceVersionHash;
        fields.packageBlobKey = values[':blob'] = basePin.packageBlobKey;
        condition += ' AND sourceVersionHash = :source AND packageBlobKey = :blob';
      }
      writes.push({ ConditionCheck: { ...Get, ConditionExpression: condition, ExpressionAttributeValues: values } });
      reads.push({ Get });
      expected.push({ chartKey, ...fields });
    }
    for (const spelling of spellings) {
      const Get = { TableName: takedownTable, Key: { mapRef: `${provider}#${spelling}`, sk: "tombstone" } };
      writes.push({ ConditionCheck: { ...Get, ConditionExpression: "attribute_not_exists(mapRef)" } });
      reads.push({ Get });
      expected.push(null);
    }
    if (writes.length > 100 || bytes(writes) > 4 * 1024 * 1024) throw new Error("Family transaction too large");
    const attempts = doc.config?.maxAttempts;
    if (attempts != null && (typeof attempts === "function" ? await attempts() : attempts) !== 1) {
      throw new Error("Family publisher requires maxAttempts: 1");
    }
    try {
      await doc.send(new TransactWriteCommand({ TransactItems: writes }));
    } catch (error) {
      if (error.name === "TransactionCanceledException" || error.name === "ConditionalCheckFailedException" ||
          error.$metadata?.httpStatusCode === 400) throw error;
      // Never retry an uncertain commit. A transactional read, unlike separate
      // consistent Gets, cannot combine pointers from different family versions.
      const { Responses } = await doc.send(new TransactGetCommand({ TransactItems: reads }));
      if (Responses?.length !== expected.length || !expected.every((target, i) => {
        const response = Responses[i];
        if (!response) return false;
        if (!target) return response.Item === undefined;
        return Object.entries(target).every(([key, value]) => response.Item?.[key] === value);
      })) throw error;
    }
  };
}
