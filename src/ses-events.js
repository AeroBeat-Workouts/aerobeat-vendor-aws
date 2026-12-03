// @ts-check
// Private EventBridge target. Never expose this handler through API Gateway.
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { createDynamoMetaStores, createDynamoSocialStore, createDynamoAthleteStore } from "./index.js";
import { createNotify } from "../../aerobeat-bsgen-service/src/domain/notify.js";

const DETAIL_TYPES = {
  Delivery: "Email Delivered",
  Bounce: "Email Bounced",
  Complaint: "Email Complaint Received",
};
const singleTag = (tags, name, value) => Array.isArray(tags?.[name]) && tags[name].length === 1 && tags[name][0] === value;

/** Extract only receipt identifiers and event time, never message bodies or contacts.
 * @param {any} event
 */
export function parseSesEvent(event) {
  const detail = event?.detail;
  const type = detail?.eventType;
  if (event?.source !== "aws.ses" || !Object.hasOwn(DETAIL_TYPES, type) || event["detail-type"] !== DETAIL_TYPES[type]) return null;
  const tags = detail.mail?.tags;
  if (!singleTag(tags, "ses:configuration-set", "aerobeat-notifications") ||
      !singleTag(tags, "ses:from-address", "notifications@aerobeat-workouts.com")) return null;
  const notificationId = tags?.notificationId;
  const messageId = detail.mail?.messageId;
  if (!Array.isArray(notificationId) || notificationId.length !== 1 ||
      typeof notificationId[0] !== "string" || !notificationId[0].trim() ||
      typeof messageId !== "string" || !messageId.trim()) return null;
  // Prefer the SES event timestamp, not mail.timestamp (which is send time).
  const at = detail[type.toLowerCase()]?.timestamp ?? event.time;
  if (typeof at !== "string" || !Number.isFinite(Date.parse(at))) return null;
  return { notificationId: notificationId[0], messageId, type, at: new Date(at).toISOString() };
}

async function init() {
  const prefix = process.env.TABLE_PREFIX ?? "aerobeat-";
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
  const { settings } = createDynamoMetaStores({ table: `${prefix}meta`, doc });
  return createNotify({
    social: createDynamoSocialStore({ table: `${prefix}social`, doc }),
    athletes: createDynamoAthleteStore({ table: `${prefix}athletes`, doc }),
    settings,
  });
}

/** @param {{getNotify?: () => Promise<ReturnType<typeof createNotify>>}} [options] */
export function createSesEventHandler({ getNotify = init } = {}) {
  let ready;
  return async (event) => {
    const receipt = parseSesEvent(event);
    if (!receipt) return { ignored: true };
    ready ??= getNotify().catch((error) => { ready = undefined; throw error; });
    const notify = await ready;
    // Service ignores unknown receipts. Storage failures
    // propagate so Lambda/EventBridge can retry; never log raw SES events.
    return notify.recordEmailEvent(receipt);
  };
}

export const handler = createSesEventHandler();
