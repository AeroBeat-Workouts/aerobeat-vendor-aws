// Operator helper for .plans/2026-12-03-dmca-deployment.md; Bead hrpd / parent hhbh.
// PRECONDITION: the parent has verified the deployed private SES event receiver.
// This is Pico matching-source dispatcher/real SES + DEPLOYED private collector,
// NOT a main Lambda sender invocation. Importing this module performs no AWS calls.
// The caller supplies only IDs produced by its real installed notice/counter APIs.
// Postal settings and rendered mail stay in memory. Never print caught SDK errors.
import { setTimeout as delay } from "node:timers/promises";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { SESv2Client } from "@aws-sdk/client-sesv2";
import { createDynamoSocialStore, createDynamoAthleteStore, createDynamoMetaStores } from "../../src/index.js";
import { createSesEmail } from "../../src/ses-email.js";
import { createNotify } from "../../../aerobeat-bsgen-service/src/domain/notify.js";

const boundary = "Pico matching-source dispatcher/real SES + DEPLOYED private collector; NOT main Lambda sender invocation";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const simulator = /^success(?:\+[A-Za-z0-9._-]+)?@simulator\.amazonses\.com$/i;
const check = (condition, message) => { if (!condition) throw new Error(`DMCA email proof: ${message}`); };

function ownedItems(items) {
  check(Array.isArray(items) && items.length > 0, "owned items required");
  const registry = new Map();
  for (const item of items) {
    check(item && uuid.test(item.notificationId), "invalid notification ID");
    check(typeof item.noticeId === "string" && item.noticeId.length > 0 && item.noticeId.length <= 200 && /^[A-Za-z0-9_-]+$/.test(item.noticeId), "invalid notice ID");
    check(["notice", "counter_notice"].includes(item.kind), "invalid copyright kind");
    check(!registry.has(item.notificationId), "duplicate notification ID");
    registry.set(item.notificationId, { notificationId: item.notificationId, noticeId: item.noticeId, kind: item.kind });
  }
  return registry;
}
function copyright(row, item) {
  check(row?.notificationId === item.notificationId && row?.copyright?.noticeId === item.noticeId && row?.copyright?.kind === item.kind, "copyright scope mismatch");
}
function flagsOff(settings) {
  check(settings["notify.email.enabled"] === false && settings["notify.sms.enabled"] === false, "generic email and SMS must remain OFF");
}
function stores() {
  // Explicit SDK profile selection keeps credentials on Pico's existing aerobeat profile.
  const client = new DynamoDBClient({ region: "us-east-1", profile: "aerobeat", maxAttempts: 2 });
  const doc = DynamoDBDocumentClient.from(client);
  return {
    client,
    social: createDynamoSocialStore({ table: "aerobeat-social", doc }),
    athletes: createDynamoAthleteStore({ table: "aerobeat-athletes", doc }),
    settings: createDynamoMetaStores({ table: "aerobeat-meta", doc }).settings,
  };
}
function validateEvents(rows, item) {
  for (const row of rows) {
    check(row.notificationId === item.notificationId && typeof row.sk === "string" && row.sk.startsWith(`${item.notificationId}#`), "receipt event scope mismatch");
    check(["accepted", "Delivery", "Bounce", "Complaint", "suppressed", "no_recipient"].includes(row.type), "unknown receipt event");
    const suffix = row.messageId ? `${row.type}#${row.messageId}` : row.type;
    check(row.sk === `${item.notificationId}#${suffix}` && Number.isFinite(Date.parse(row.at)), "invalid receipt event");
  }
}
// All thrown errors are safe for the operator to print; SDK errors can contain mail.
function redacted(error) {
  return error instanceof Error && error.message.startsWith("DMCA email proof:")
    ? new Error(error.message) : new Error("DMCA email proof: AWS/provider operation failed (details withheld)");
}

/**
 * Send only registered owned copyright queue rows and await actual SES Delivery.
 * settings.all is read-only; only the scoped dispatcher sees DMCA readiness ON.
 * Returns IDs and timestamps, never recipients, postal footer, bodies or URLs.
 * @param {{items: Array<{notificationId: string, noticeId: string, kind: "notice" | "counter_notice"}>, timeoutMs?: number}} options
 */
export async function deliverCopyrightAndAwait({ items, timeoutMs = 180000 }) {
  const registry = ownedItems(items);
  check(Number.isFinite(timeoutMs) && timeoutMs > 0 && timeoutMs <= 2147483647, "invalid timeout");
  const { client, social: real, athletes, settings } = stores();
  const ses = new SESv2Client({ region: "us-east-1", profile: "aerobeat", maxAttempts: 2 });
  const accepted = new Map(), recipients = new Map(), athleteIds = new Set();
  try {
    const live = await settings.all();
    flagsOff(live);
    check(typeof live["notify.postalAddress"] === "string" && live["notify.postalAddress"].trim().length > 0, "live postal setting required");
    async function queue(item, required = true) {
      const row = await real.get("notifyq", `email#${item.notificationId}`);
      if (!row) { check(!required, "owned queue row missing"); return null; }
      copyright(row, item);
      check(row.channel === "email" && row.event === "transactional", "owned row is not copyright email");
      const to = row.to ?? (row.athleteId ? (await athletes.get(row.athleteId))?.email : null);
      check(typeof to === "string" && simulator.test(to), "recipient is not SES success simulator");
      if (recipients.has(item.notificationId)) check(recipients.get(item.notificationId) === to, "recipient changed");
      recipients.set(item.notificationId, to);
      if (row.athleteId) athleteIds.add(row.athleteId);
      return { ...row, sk: `email#${item.notificationId}` };
    }
    // Preflight the entire batch before any send; no partition-wide queue queries.
    for (const item of registry.values()) {
      copyright(await real.get("notifydelivery", item.notificationId), item);
      await queue(item);
    }
    const scoped = {
      async get(pk, sk) {
        const item = registry.get(sk);
        check(pk === "notifydelivery" && item, "unowned receipt read");
        const row = await real.get(pk, sk); copyright(row, item); return row;
      },
      async query(pk, prefix) {
        if (pk === "notifyq") {
          check(prefix === "" || prefix === undefined, "unexpected queue prefix");
          const rows = [];
          for (const item of registry.values()) { const row = await queue(item, false); if (row) rows.push(row); }
          return rows;
        }
        const item = typeof prefix === "string" ? registry.get(prefix.slice(0, -1)) : null;
        check(pk === "notifydelivery" && item && prefix === `${item.notificationId}#`, "unowned receipt query");
        copyright(await real.get(pk, item.notificationId), item);
        const rows = await real.query(pk, prefix); validateEvents(rows, item); return rows;
      },
      async put(pk, sk, data, exp) {
        const item = registry.get(data?.notificationId);
        // Only createNotify's genuine SES acceptance may be written here. Delivery
        // rows are written exclusively by the deployed private collector, never us.
        check(pk === "notifydelivery" && item && data.type === "accepted" && accepted.get(item.notificationId)?.messageId === data.messageId && sk === `${item.notificationId}#accepted#${data.messageId}`, "unowned or non-acceptance write");
        copyright(await real.get(pk, item.notificationId), item);
        return real.put(pk, sk, data, exp);
      },
      async del(pk, sk) {
        const item = typeof sk === "string" ? registry.get(sk.slice(6)) : null;
        check(pk === "notifyq" && item && sk === `email#${item.notificationId}`, "unowned queue deletion");
        await queue(item); return real.del(pk, sk);
      },
      async getProfile(id) {
        if (!id) return null;
        check(athleteIds.has(id), "unowned athlete profile read"); return real.getProfile(id);
      },
    };
    const sender = createSesEmail({ client: ses });
    const notify = createNotify({
      social: scoped,
      athletes: { async get(id) { check(athleteIds.has(id), "unowned athlete read"); return athletes.get(id); } },
      settings: { async all() {
        const current = await settings.all(); flagsOff(current);
        return { ...current, "notify.dmca.email.enabled": true, "notify.dmca.email.deliveryEventsReady": true };
      } },
      email: { async send(to, subject, text, unsub, html, tracking) {
        const item = registry.get(tracking?.notificationId);
        check(item && simulator.test(to) && recipients.get(item.notificationId) === to, "unowned sender recipient");
        flagsOff(await settings.all());
        const result = await sender.send(to, subject, text, unsub, html, tracking);
        accepted.set(item.notificationId, { messageId: result.messageId, at: new Date().toISOString() });
        return result;
      } },
    });
    await notify.deliver();
    const deadline = performance.now() + timeoutMs;
    while (true) {
      const summary = [];
      for (const item of registry.values()) {
        const receipt = await notify.emailDelivery(item.notificationId);
        copyright(receipt, item);
        const accepts = receipt.events.filter((e) => e.type === "accepted");
        // A previous real acceptance permits retrying the poll without resending.
        check(accepts.length === 1 && typeof accepts[0].messageId === "string" && accepts[0].messageId.length > 0, "exactly one persisted SES acceptance required");
        const acceptance = accepted.get(item.notificationId) ?? accepts[0];
        check(accepts[0].messageId === acceptance.messageId, "SES acceptance mismatch");
        check(!receipt.events.some((e) => ["Bounce", "Complaint", "suppressed", "no_recipient"].includes(e.type)), "provider reported failed delivery");
        const delivery = receipt.events.find((e) => e.type === "Delivery" && e.messageId === acceptance.messageId);
        if (delivery) summary.push({ ...item, messageId: acceptance.messageId, queuedAt: receipt.at, acceptedAt: accepts[0].at, deliveredAt: delivery.at });
      }
      flagsOff(await settings.all());
      if (summary.length === registry.size) return { boundary, items: summary };
      check(performance.now() < deadline, "timed out awaiting matching SES Delivery events");
      await delay(Math.min(1000, Math.max(1, deadline - performance.now())));
    }
  } catch (error) { throw redacted(error); }
  finally { client.destroy(); ses.destroy(); }
}

/** Delete only registered owned notifydelivery rows after matching their base scope.
 * The caller owns queue/account/notice/content cleanup. Do not run while sending or
 * while collector events are still in flight. This never deletes a notifyq row.
 * @param {{items: Array<{notificationId: string, noticeId: string, kind: "notice" | "counter_notice"}>}} options
 */
export async function cleanupCopyrightReceipts({ items }) {
  const registry = ownedItems(items);
  const { client, social } = stores();
  try {
    const batches = [];
    for (const item of registry.values()) {
      const base = await social.get("notifydelivery", item.notificationId);
      if (!base) {
        check((await social.query("notifydelivery", `${item.notificationId}#`)).length === 0, "orphan receipt events require matched base scope");
        continue;
      }
      copyright(base, item);
      const events = await social.query("notifydelivery", `${item.notificationId}#`);
      validateEvents(events, item);
      batches.push({ item, keys: events.map((e) => e.sk) });
    }
    let deleted = 0;
    for (const { item, keys } of batches) {
      copyright(await social.get("notifydelivery", item.notificationId), item);
      for (const sk of keys) { await social.del("notifydelivery", sk); deleted++; }
      await social.del("notifydelivery", item.notificationId); deleted++;
      check(!(await social.get("notifydelivery", item.notificationId)) && (await social.query("notifydelivery", `${item.notificationId}#`)).length === 0, "receipt cleanup incomplete");
    }
    return { notificationIds: [...registry.keys()], deleted };
  } catch (error) { throw redacted(error); }
  finally { client.destroy(); }
}
