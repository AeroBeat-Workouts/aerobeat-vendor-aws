// @ts-check
// Private SES metadata receiver and narrowly approved, transient Google setup relay.
// Never log an event, headers, body, attachment, SDK request or verification code.
import { createHash, randomUUID } from "node:crypto";
import { renderForwardingEmail } from "../../aerobeat-bsgen-service/src/domain/notify-email.js";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { SESv2Client, GetSuppressedDestinationCommand, SendEmailCommand } from "@aws-sdk/client-sesv2";

export const INBOUND_ADDRESS = "notices@dmca-inbound.aerobeat-workouts.com";
export const GOOGLE_SETUP_SENDER = "forwarding-noreply@google.com";
export const SETUP_RECIPIENT = "gambitgamesllc@gmail.com";
const FROM = "notifications@aerobeat-workouts.com";
const STOP = { disposition: "STOP_RULE_SET" };
const CONTINUE = { disposition: "CONTINUE" };
const exactInbox = (recipients) => Array.isArray(recipients) && recipients.length === 1 && recipients[0] === INBOUND_ADDRESS;

/** Only SES-assigned opaque ID and receive time survive this projection. @param {any} ses */
export function incomingMetadata(ses) {
  const id = ses?.mail?.messageId;
  const at = ses?.mail?.timestamp;
  if (typeof id !== "string" || !/^[A-Za-z0-9-]{1,200}$/.test(id) ||
      typeof at !== "string" || !Number.isFinite(Date.parse(at)) ||
      !Array.isArray(ses?.receipt?.recipients) || !ses.receipt.recipients.includes(INBOUND_ADDRESS)) return null;
  return { incomingId: createHash("sha256").update(id).digest("hex"), receivedAt: new Date(at).toISOString() };
}

/** Authentication gates apply ONLY to the setup-body exception, never legal classification.
 * @param {any} ses */
export function isGoogleSetup(ses) {
  return ses?.mail?.source === GOOGLE_SETUP_SENDER && exactInbox(ses?.mail?.destination) &&
    exactInbox(ses?.receipt?.recipients) &&
    ["spfVerdict", "dkimVerdict", "spamVerdict", "virusVerdict"].every((key) => ses?.receipt?.[key]?.status === "PASS");
}

/** Same existing SES identity/configuration-set and suppression boundary, but raw MIME is
 * necessary to attach the original verification message without parsing/extracting its code.
 * This factory has no general recipient, subject, sender or marketing-delivery capability.
 * @param {{client?: Pick<SESv2Client,"send">}} [options] */
export function createGoogleSetupRelay({ client = new SESv2Client({}) } = {}) {
  return async ({ content, to = SETUP_RECIPIENT }) => {
    if (to !== SETUP_RECIPIENT || typeof content !== "string") throw new Error("Setup relay rejected");
    const base64 = content.replace(/[\r\n]/g, "");
    if (!base64 || base64.length > 204800 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64) || base64.length % 4 !== 0) throw new Error("Setup relay rejected");
    const raw = Buffer.from(base64, "base64");
    if (raw.length > 150 * 1024 || raw.toString("base64") !== base64) throw new Error("Setup relay rejected");
    // Look up only the fixed owned recipient. Any provider error is redacted at the handler.
    let suppression;
    try { suppression = await client.send(new GetSuppressedDestinationCommand({ EmailAddress: SETUP_RECIPIENT })); }
    catch (error) { if (error?.name !== "NotFoundException") throw new Error("Setup relay unavailable"); }
    if (["BOUNCE", "COMPLAINT"].includes(suppression?.SuppressedDestination?.Reason)) throw new Error("Setup relay unavailable");
    const boundary = `aerobeat-setup-${randomUUID()}`;
    const alternative = `aerobeat-body-${randomUUID()}`;
    const html = Buffer.from(renderForwardingEmail(), "utf8").toString("base64");
    const message = [
      `From: ${FROM}`, `To: ${SETUP_RECIPIENT}`, "Subject: AeroBeat Google forwarding setup", "MIME-Version: 1.0",
      `Content-Type: multipart/mixed; boundary="${boundary}"`, "", `--${boundary}`,
      `Content-Type: multipart/alternative; boundary="${alternative}"`, "", `--${alternative}`,
      'Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: 7bit", "",
      "Derrick: open the attached original Google message to review the forwarding request. Confirm it manually only if you requested this setup.",
      "", `--${alternative}`, 'Content-Type: text/html; charset="UTF-8"', "Content-Transfer-Encoding: base64", "",
      html.match(/.{1,76}/g).join("\r\n"), `--${alternative}--`,
      `--${boundary}`, 'Content-Type: application/octet-stream; name="original.eml"',
      'Content-Disposition: attachment; filename="original.eml"', "Content-Transfer-Encoding: base64", "",
      base64.match(/.{1,76}/g).join("\r\n"), `--${boundary}--`, "",
    ].join("\r\n");
    try {
      const result = await client.send(new SendEmailCommand({
        FromEmailAddress: FROM, ConfigurationSetName: "aerobeat-notifications",
        Destination: { ToAddresses: [SETUP_RECIPIENT] }, Content: { Raw: { Data: Buffer.from(message) } },
      }));
      if (!result.MessageId) throw new Error("Setup relay unavailable");
    } catch { throw new Error("Setup relay unavailable"); }
    // No body or provider error details leave this in-memory operation.
  };
}

/** Factory for representative SES/SNS tests; lazy clients never initialize on rejected events.
 * @param {{save?: (metadata:{incomingId:string,receivedAt:string})=>Promise<void>,
 * relay?: (message:{content:string,to:string})=>Promise<void>,
 * setupEnabled?: ()=>boolean, topicArn?: ()=>string, documentClient?: Pick<DynamoDBDocumentClient,"send">}} [options] */
export function createDmcaInbound({ save, relay, documentClient, setupEnabled = () => process.env.DMCA_INBOUND_SETUP_RELAY === "on", topicArn = () => process.env.DMCA_INBOUND_SETUP_TOPIC_ARN ?? "" } = {}) {
  let doc = documentClient;
  const persist = save ?? (async (metadata) => {
    doc ??= DynamoDBDocumentClient.from(new DynamoDBClient({}));
    await doc.send(new PutCommand({ TableName: `${process.env.TABLE_PREFIX ?? "aerobeat-"}social`,
      Item: { pk: "dmca-inbound", sk: `${metadata.receivedAt}#${metadata.incomingId}`, d: { incomingId: metadata.incomingId, receivedAt: metadata.receivedAt } },
    }));
  });
  let send;
  const forward = relay ?? (async (message) => { send ??= createGoogleSetupRelay(); await send(message); });
  return async (event) => {
    try {
      const records = event?.Records;
      // SES invokes one metadata event synchronously. Fail closed on mixed/batched input.
      if (!Array.isArray(records) || records.length !== 1) return STOP;
      const record = records[0];
      if (record?.eventSource === "aws:ses") {
        const metadata = incomingMetadata(record.ses);
        if (!metadata) return STOP;
        await persist(metadata);
        return setupEnabled() && isGoogleSetup(record.ses) ? CONTINUE : STOP;
      }
      // A queued setup SNS delivery is rechecked after the operator disables the flag.
      if (record?.EventSource !== "aws:sns" || !setupEnabled() || !topicArn() ||
          record.Sns?.TopicArn !== topicArn() || record.Sns?.Type !== "Notification") return STOP;
      let received;
      try { received = JSON.parse(record.Sns.Message); } catch { return STOP; }
      if (received?.notificationType !== "Received" || !incomingMetadata(received) || !isGoogleSetup(received)) return STOP;
      await forward({ content: received.content, to: SETUP_RECIPIENT });
      return STOP;
    } catch {
      // Lambda service retries failures; no SDK/input content enters errors or logs.
      throw new Error("Inbound operation failed");
    }
  };
}

export const handler = createDmcaInbound();
