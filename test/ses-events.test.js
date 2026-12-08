// @ts-check
// Synthetic SES envelopes and injected stores only; never send mail or call AWS.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { suite, test } from "../scripts/run-tests.js";
import { createSesEventHandler, parseSesEvent } from "../src/ses-events.js";
import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { createDynamoSocialStore } from "../src/index.js";
import { createNotify } from "../../aerobeat-bsgen-service/src/domain/notify.js";

const at = "2026-12-03T19:30:00.000Z";
const detailTypes = { Delivery: "Email Delivered", Bounce: "Email Bounced", Complaint: "Email Complaint Received" };
// Representative documented shape with synthetic values, not captured provider evidence:
// https://docs.aws.amazon.com/ses/latest/dg/monitoring-eventbridge.html
// https://docs.aws.amazon.com/ses/latest/dg/monitor-using-event-publishing.html
function envelope(type = "Delivery") {
  return {
    source: "aws.ses", "detail-type": detailTypes[type], time: at,
    detail: { eventType: type, [type.toLowerCase()]: { timestamp: at }, mail: {
      messageId: "synthetic-message", timestamp: "2026-12-03T19:29:00.000Z",
      source: "notifications@aerobeat-workouts.com", destination: ["recipient@example.test"],
      tags: { "ses:configuration-set": ["aerobeat-notifications"], "ses:from-domain": ["aerobeat-workouts.com"], notificationId: ["synthetic-notification"] },
    } },
  };
}

suite("Private SES events");
for (const type of Object.keys(detailTypes)) {
  test(`${type} forwards only the agreed receipt, not email contacts/body`, async () => {
    const calls = [];
    const handler = createSesEventHandler({ getNotify: async () => ({ recordEmailEvent: async (receipt) => { calls.push(receipt); return { recorded: true }; } }) });
    const event = envelope(type);
    assert.equal(event.detail.mail.tags["ses:from-address"], undefined, "undocumented tag is absent from the representative envelope");
    assert.deepEqual(await handler(event), { recorded: true });
    assert.deepEqual(calls, [{ notificationId: "synthetic-notification", messageId: "synthetic-message", type, at }]);
  });
}

test("deployment rule uses documented mail.source and configuration-set, not guessed sender tag", async () => {
  const deploy = await readFile(new URL("../ops/deploy-ses-events.sh", import.meta.url), "utf8");
  // First-install SES responses can omit EventDestinations; coalesce before filtering.
  assert.ok(deploy.includes("length((EventDestinations || \\`[]\\`)[?Name=='$DESTINATION'])"));
  const pattern = JSON.parse(deploy.match(/^PATTERN='([^']+)'$/m)[1]);
  assert.deepEqual(pattern, {
    source: ["aws.ses"], "detail-type": Object.values(detailTypes),
    detail: { mail: { source: ["notifications@aerobeat-workouts.com"], tags: { "ses:configuration-set": ["aerobeat-notifications"] } } },
  });
});

const invalid = {
  "wrong source": (e) => { e.source = "custom.app"; },
  "wrong detail type": (e) => { e["detail-type"] = "Email Sent"; },
  "mismatched supported detail type": (e) => { e["detail-type"] = "Email Bounced"; },
  "unsupported event": (e) => { e.detail.eventType = "Send"; },
  "missing configuration set": (e) => { delete e.detail.mail.tags["ses:configuration-set"]; },
  "wrong configuration set": (e) => { e.detail.mail.tags["ses:configuration-set"] = ["unrelated"]; },
  "wrong mail source even with matching undocumented sender tag": (e) => { e.detail.mail.source = "other@example.test"; e.detail.mail.tags["ses:from-address"] = ["notifications@aerobeat-workouts.com"]; },
  "missing mail source": (e) => { delete e.detail.mail.source; },
  "ambiguous configuration tag": (e) => { e.detail.mail.tags["ses:configuration-set"].push("unrelated"); },
  "missing notification ID": (e) => { delete e.detail.mail.tags.notificationId; },
  "scalar notification ID": (e) => { e.detail.mail.tags.notificationId = "synthetic-notification"; },
  "multiple notification IDs": (e) => { e.detail.mail.tags.notificationId.push("other"); },
  "empty notification ID": (e) => { e.detail.mail.tags.notificationId = [" "]; },
  "missing message ID": (e) => { delete e.detail.mail.messageId; },
  "empty message ID": (e) => { e.detail.mail.messageId = ""; },
  "invalid event time": (e) => { e.detail.delivery.timestamp = "not-a-date"; },
  "missing times": (e) => { delete e.detail.delivery.timestamp; delete e.time; },
};
for (const [name, change] of Object.entries(invalid)) {
  test(`${name} is ignored before store initialization`, async () => {
    let initializations = 0;
    const handler = createSesEventHandler({ getNotify: async () => { initializations++; throw new Error("must not initialize"); } });
    const event = envelope(); change(event);
    assert.deepEqual(await handler(event), { ignored: true });
    assert.equal(initializations, 0);
  });
}

test("missing envelopes and mail are safely ignored", async () => {
  for (const value of [null, undefined, {}, { source: "aws.ses" }, { source: "aws.ses", "detail-type": "Email Delivered", detail: { eventType: "Delivery" } }]) {
    assert.equal(parseSesEvent(value), null);
  }
});

test("uses envelope time only when the SES occurrence timestamp is absent", async () => {
  const event = envelope();
  event.time = "2026-12-03T19:31:00Z";
  assert.equal(parseSesEvent(event).at, at);
  delete event.detail.delivery.timestamp;
  assert.equal(parseSesEvent(event).at, "2026-12-03T19:31:00.000Z");
});

test("receipt persistence errors propagate for retry", async () => {
  const failure = new Error("store unavailable");
  const handler = createSesEventHandler({ getNotify: async () => ({ recordEmailEvent: async () => { throw failure; } }) });
  await assert.rejects(() => handler(envelope()), (e) => e === failure);
});

for (const marker of [{ copyright: { noticeId: "synthetic-notice", kind: "notice" } }, { tag: "ops-nightly" }]) {
test(`real notify and Dynamo social adapter record ${marker.tag ?? "copyright"} receipt using only GetItem/PutItem`, async () => {
  const commands = [];
  const doc = { async send(command) {
    commands.push(command);
    if (command instanceof GetCommand) return { Item: { d: { notificationId: "synthetic-notification", ...marker, status: "queued" } } };
    assert.ok(command instanceof PutCommand);
    return {};
  } };
  const social = createDynamoSocialStore({ table: "aerobeat-social", doc });
  const notify = createNotify({ social, athletes: { get: async () => { throw new Error("must not read athletes"); } }, settings: { all: async () => { throw new Error("must not read settings"); } } });
  const handler = createSesEventHandler({ getNotify: async () => notify });
  assert.deepEqual(await handler(envelope()), { recorded: true });
  assert.deepEqual(commands[0].input, { TableName: "aerobeat-social", Key: { pk: "notifydelivery", sk: "synthetic-notification" }, ConsistentRead: true });
  assert.deepEqual(commands[1].input, { TableName: "aerobeat-social", Item: {
    pk: "notifydelivery", sk: "synthetic-notification#Delivery#synthetic-message",
    d: { notificationId: "synthetic-notification", messageId: "synthetic-message", type: "Delivery", at },
  } });
});

}

test("real notify ignores unknown notification receipts without creating data", async () => {
  const commands = [];
  const doc = { async send(command) { commands.push(command); assert.ok(command instanceof GetCommand); return {}; } };
  const notify = createNotify({ social: createDynamoSocialStore({ table: "aerobeat-social", doc }), athletes: { get: async () => null } });
  const handler = createSesEventHandler({ getNotify: async () => notify });
  assert.deepEqual(await handler(envelope()), { recorded: false });
  assert.equal(commands.length, 1);
});

test("failed initialization can retry, successful initialization is reused", async () => {
  let attempts = 0;
  const handler = createSesEventHandler({ getNotify: async () => {
    attempts++;
    if (attempts === 1) throw new Error("init failure");
    return { recordEmailEvent: async () => ({ recorded: true }) };
  } });
  await assert.rejects(() => handler(envelope()), /init failure/);
  assert.deepEqual(await handler(envelope()), { recorded: true });
  assert.deepEqual(await handler(envelope("Bounce")), { recorded: true });
  assert.equal(attempts, 2);
});
