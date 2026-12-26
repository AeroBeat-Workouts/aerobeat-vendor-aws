// @ts-check
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand, DeleteCommand } from "@aws-sdk/lib-dynamodb";

const pk = "worker-launch#aerobeat";

/**
 * One shared launch lease in the existing meta table. Times are supplied by the
 * caller in the same units; expiry is checked by the write, not DynamoDB TTL.
 * @param {{table: string, doc?: Pick<DynamoDBDocumentClient, "send">}} options
 */
export function createDynamoLaunchLease({ table, doc = DynamoDBDocumentClient.from(new DynamoDBClient({})) }) {
  return {
    /** @param {string} owner @param {number} expiresAt @param {number} now */
    async acquire(owner, expiresAt, now) {
      try {
        await doc.send(new PutCommand({
          TableName: table,
          Item: { pk, owner, expiresAt },
          ConditionExpression: "attribute_not_exists(pk) OR expiresAt <= :now",
          ExpressionAttributeValues: { ":now": now },
        }));
        return true;
      } catch (error) {
        if (/** @type {any} */ (error)?.name === "ConditionalCheckFailedException") return false;
        throw error;
      }
    },
    /** @param {string} owner */
    async release(owner) {
      try {
        await doc.send(new DeleteCommand({
          TableName: table,
          Key: { pk },
          ConditionExpression: "#owner = :owner",
          ExpressionAttributeNames: { "#owner": "owner" },
          ExpressionAttributeValues: { ":owner": owner },
        }));
        return true;
      } catch (error) {
        if (/** @type {any} */ (error)?.name === "ConditionalCheckFailedException") return false;
        throw error;
      }
    },
  };
}
