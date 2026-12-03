// @ts-check
// SES implementation of the notification service's email sender.
import { SESv2Client, GetSuppressedDestinationCommand, SendEmailCommand } from "@aws-sdk/client-sesv2";

/**
 * @param {{client?: Pick<SESv2Client, "send">, from?: string}} [options]
 */
export function createSesEmail({ client = new SESv2Client({}), from = "notifications@aerobeat-workouts.com" } = {}) {
  return {
    /** @param {string} to @param {string} subject @param {string} text @param {string} [unsubscribeUrl] @param {string} [html] @param {{notificationId: string}} [tracking] */
    async send(to, subject, text, unsubscribeUrl = "", html, tracking) {
      let suppression;
      try {
        suppression = await client.send(new GetSuppressedDestinationCommand({ EmailAddress: to }));
      } catch (error) {
        // A missing entry is expected. All other lookup failures leave mail queued.
        if (/** @type {Error} */ (error)?.name !== "NotFoundException") throw error;
      }
      if (["BOUNCE", "COMPLAINT"].includes(suppression?.SuppressedDestination?.Reason)) {
        throw Object.assign(new Error("Email delivery is suppressed"), { code: "email_suppressed" });
      }
      const result = await client.send(new SendEmailCommand({
        FromEmailAddress: from,
        // Do not inherit a console-wizard default outside the project's SES authorization scope.
        ConfigurationSetName: "aerobeat-notifications",
        ...(tracking ? { EmailTags: [{ Name: "notificationId", Value: tracking.notificationId }] } : {}),
        Destination: { ToAddresses: [to] },
        Content: {
          Simple: {
            Subject: { Data: subject, Charset: "UTF-8" },
            Body: {
              Text: { Data: text, Charset: "UTF-8" },
              ...(html ? { Html: { Data: html, Charset: "UTF-8" } } : {}),
            },
            ...(unsubscribeUrl ? { Headers: [
              { Name: "List-Unsubscribe", Value: `<${unsubscribeUrl}>` },
              { Name: "List-Unsubscribe-Post", Value: "List-Unsubscribe=One-Click" },
            ] } : {}),
          },
        },
      }));
      if (!result.MessageId) throw new Error("SES acceptance missing message ID");
      return { messageId: result.MessageId };
    },
  };
}
