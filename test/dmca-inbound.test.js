// @ts-check
// Documented SES Lambda/SNS shapes with ONLY synthetic metadata and body markers.
import assert from "node:assert/strict";
import { suite, test } from "../scripts/run-tests.js";
import { GetSuppressedDestinationCommand, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { createDmcaInboundQuery, createDmcaWatchQuery } from "../ops/query-dmca-inbound.mjs";
import { readFile } from "node:fs/promises";
import { createDmcaInbound, createGoogleSetupRelay, incomingMetadata, INBOUND_ADDRESS, GOOGLE_SETUP_SENDER, SETUP_RECIPIENT } from "../src/dmca-inbound.js";
const at = "2026-12-03T20:00:00.000Z";
const topic = "arn:aws:sns:us-east-1:123456789012:aerobeat-dmca-inbound-setup";
const original = "From: forwarding-noreply@google.com\r\nTo: owned@example.test\r\nSubject: Synthetic forwarding setup\r\n\r\nSYNTHETIC VERIFICATION BODY ONLY";
// https://docs.aws.amazon.com/ses/latest/dg/receiving-email-action-lambda-event.html
function ses(sender = "synthetic-claimant@example.test") {
  return { mail: { messageId: "synthetic-ses-assigned-id", timestamp: at, source: sender,
    destination: [INBOUND_ADDRESS], headers: [{ name: "Subject", value: "PRIVATE_SYNTHETIC_HEADER" }] },
    receipt: { timestamp: at, recipients: [INBOUND_ADDRESS], action: { type: "Lambda", invocationType: "RequestResponse" },
      spfVerdict: { status: "PASS" }, dkimVerdict: { status: "PASS" }, spamVerdict: { status: "PASS" }, virusVerdict: { status: "PASS" } } };
}
const direct = (value = ses()) => ({ Records: [{ eventSource: "aws:ses", eventVersion: "1.0", ses: value }] });
// https://docs.aws.amazon.com/ses/latest/dg/receiving-email-notifications-contents.html
function sns(value = ses(GOOGLE_SETUP_SENDER)) {
  return { Records: [{ EventSource: "aws:sns", Sns: { Type: "Notification", TopicArn: topic,
    Message: JSON.stringify({ notificationType: "Received", ...value,
      receipt: { ...value.receipt, action: { type: "SNS", topicArn: topic } }, content: Buffer.from(original).toString("base64") }) } }] };
}
function harness(enabled = false) {
  const saved = [], relayed = [];
  const handler = createDmcaInbound({ save: async (m) => { saved.push(m); }, relay: async (m) => { relayed.push(m); }, setupEnabled: () => enabled, topicArn: () => topic });
  return { saved, relayed, handler };
}

suite("DMCA private inbox");
test("ordinary mail stores only opaque incomingId and receivedAt, then stops all body actions", async () => {
  const h = harness(true);
  const message = ses();
  // SNS limits must not control normal/large mail. Body/attachment are ignored even if present.
  message.content = "SYNTHETIC_PRIVATE_BODY".repeat(100000);
  message.attachments = ["SYNTHETIC_PRIVATE_ATTACHMENT"];
  assert.deepEqual(await h.handler(direct(message)), { disposition: "STOP_RULE_SET" });
  assert.deepEqual(Object.keys(h.saved[0]).sort(), ["incomingId", "receivedAt"]);
  assert.match(h.saved[0].incomingId, /^[a-f0-9]{64}$/);
  assert.equal(h.saved[0].receivedAt, at);
  assert.doesNotMatch(JSON.stringify(h.saved), /claimant|HEADER|BODY|ATTACHMENT|@|synthetic-ses-assigned-id/);
  assert.equal(h.relayed.length, 0);
});

test("real Dynamo composition writes exactly the protected two-field metadata row", async () => {
  const commands = [];
  const handler = createDmcaInbound({ documentClient: { async send(command) { commands.push(command); return {}; } } });
  await handler(direct());
  assert.equal(commands.length, 1); assert.ok(commands[0] instanceof PutCommand);
  const m = incomingMetadata(ses());
  assert.deepEqual(commands[0].input, { TableName: "aerobeat-social", Item: { pk: "dmca-inbound", sk: `${at}#${m.incomingId}`, d: m } });
});

test("Google metadata continues ONLY with explicit flag, without reading or storing a body", async () => {
  for (const enabled of [false, true]) {
    const h = harness(enabled);
    assert.deepEqual(await h.handler(direct(ses(GOOGLE_SETUP_SENDER))), { disposition: enabled ? "CONTINUE" : "STOP_RULE_SET" });
    assert.equal(h.saved.length, 1); assert.equal(h.relayed.length, 0);
  }
});

for (const [name, change] of Object.entries({
  "wrong sender": (m) => { m.mail.source = "forwarding-noreply@attacker.example.test"; },
  "wrong envelope recipient": (m) => { m.mail.destination = ["other@example.test"]; },
  "extra envelope recipient": (m) => { m.mail.destination.push("other@example.test"); },
  "extra receiving recipient": (m) => { m.receipt.recipients.push("other@example.test"); },
  "failed SPF": (m) => { m.receipt.spfVerdict.status = "FAIL"; },
  "missing DKIM verdict": (m) => { delete m.receipt.dkimVerdict; },
  "spam verdict": (m) => { m.receipt.spamVerdict.status = "FAIL"; },
  "virus verdict": (m) => { m.receipt.virusVerdict.status = "FAIL"; },
})) {
  test(`${name}: metadata stops normally and SNS cannot relay setup body`, async () => {
    const h = harness(true), m = ses(GOOGLE_SETUP_SENDER); change(m);
    assert.deepEqual(await h.handler(direct(m)), { disposition: "STOP_RULE_SET" });
    assert.deepEqual(await h.handler(sns(m)), { disposition: "STOP_RULE_SET" });
    assert.equal(h.relayed.length, 0);
  });
}

test("SNS rechecks flag and topic; accepted setup relays transiently with no extra stored data", async () => {
  for (const enabled of [false, true]) {
    const h = harness(enabled);
    assert.deepEqual(await h.handler(sns()), { disposition: "STOP_RULE_SET" });
    assert.equal(h.saved.length, 0);
    assert.deepEqual(h.relayed, enabled ? [{ to: SETUP_RECIPIENT, content: Buffer.from(original).toString("base64") }] : []);
  }
  const h = harness(true), wrong = sns(); wrong.Records[0].Sns.TopicArn = `${topic}-other`;
  await h.handler(wrong); assert.equal(h.relayed.length, 0);
});

test("bad/mixed metadata events, foreign recipient and malformed SNS cannot write or relay", async () => {
  const h = harness(true), foreign = ses(); foreign.receipt.recipients = ["other@example.test"];
  const invalidId = ses(); invalidId.mail.messageId = "header\r\nPRIVATE";
  const invalidTime = ses(); invalidTime.mail.timestamp = "not-a-time";
  const malformed = sns(); malformed.Records[0].Sns.Message = "not-json";
  for (const event of [null, {}, { Records: [] }, { Records: [...direct().Records, ...sns().Records] }, direct(foreign), direct(invalidId), direct(invalidTime), malformed]) {
    assert.deepEqual(await h.handler(event), { disposition: "STOP_RULE_SET" });
  }
  assert.equal(h.saved.length, 0); assert.equal(h.relayed.length, 0);
});

test("raw setup relay uses only owned sender/recipient/config and attaches original bytes, no parsing", async () => {
  const commands = [];
  const relay = createGoogleSetupRelay({ client: { async send(command) {
    commands.push(command);
    if (command instanceof GetSuppressedDestinationCommand) return {};
    assert.ok(command instanceof SendEmailCommand); return { MessageId: "synthetic-acceptance-only" };
  } } });
  const content = Buffer.from(original).toString("base64");
  await relay({ content });
  assert.equal(commands[0].input.EmailAddress, SETUP_RECIPIENT);
  const send = commands[1].input;
  assert.equal(send.FromEmailAddress, "notifications@aerobeat-workouts.com");
  assert.equal(send.ConfigurationSetName, "aerobeat-notifications");
  assert.deepEqual(send.Destination, { ToAddresses: [SETUP_RECIPIENT] });
  const mime = Buffer.from(send.Content.Raw.Data).toString();
  const mixed = mime.match(/multipart\/mixed; boundary="([^"]+)"/)[1];
  const [, body, attachment] = mime.split(`\r\n--${mixed}`);
  const alternative = body.match(/multipart\/alternative; boundary="([^"]+)"/)[1];
  const [, plain, html, end] = body.split(`\r\n--${alternative}`);
  assert.match(plain, /text\/plain[\s\S]*Confirm it manually/);
  assert.equal(end, "--");
  assert.match(html, /text\/html; charset="UTF-8"\r\nContent-Transfer-Encoding: base64/);
  const encodedHtml = html.split("\r\n\r\n")[1];
  assert.ok(encodedHtml.split("\r\n").every(line => line.length <= 76));
  assert.match(Buffer.from(encodedHtml, "base64").toString(), /AeroBeat/i);
  assert.match(attachment, /filename="original\.eml"\r\nContent-Transfer-Encoding: base64/);
  assert.equal(attachment.split("\r\n\r\n")[1].replaceAll("\r\n", ""), content);
  assert.doesNotMatch(mime, /SYNTHETIC VERIFICATION BODY ONLY/, "no plaintext original in outer message");
  await assert.rejects(relay({ content, to: "other@example.test" }), /Setup relay rejected/);
  assert.equal(commands.length, 2, "wrong recipient rejected before any provider call");
});

test("setup sender suppression and failures fail closed without revealing original content", async () => {
  const content = Buffer.from(original).toString("base64");
  for (const result of [{ SuppressedDestination: { Reason: "BOUNCE" } }, { SuppressedDestination: { Reason: "COMPLAINT" } }]) {
    let sends = 0;
    const relay = createGoogleSetupRelay({ client: { async send() { sends++; return result; } } });
    await assert.rejects(relay({ content }), /Setup relay unavailable/); assert.equal(sends, 1);
  }
  let commands = 0;
  const relay = createGoogleSetupRelay({ client: { async send() { commands++; throw new Error(original); } } });
  await assert.rejects(relay({ content }), { message: "Setup relay unavailable" });
  for (const invalid of ["", "not-base64", Buffer.alloc(151 * 1024).toString("base64")]) await assert.rejects(relay({ content: invalid }), /Setup relay rejected/);
  assert.equal(commands, 1);
});

test("watchdog query is bounded Query-only with a safe projection and opaque pagination", async () => {
  const metadata = incomingMetadata(ses()), commands = [];
  const key = { pk: "dmca-inbound", sk: `${at}#${metadata.incomingId}` };
  const query = createDmcaInboundQuery({ doc: { async send(command) {
    commands.push(command); assert.ok(command instanceof QueryCommand);
    return { Items: [{ d: { ...metadata, privateBody: original, contact: "synthetic@example.test" } }], LastEvaluatedKey: key };
  } } });
  const result = await query({ since: at, limit: 1 });
  assert.deepEqual(result.items, [metadata]);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|VERIFICATION|contact|@/);
  assert.equal(commands[0].input.TableName, "aerobeat-social");
  assert.equal(commands[0].input.ExpressionAttributeValues[":pk"], "dmca-inbound");
  assert.equal(commands[0].input.ProjectionExpression, "#d");
  assert.equal(commands[0].input.Limit, 1);
  await query({ cursor: result.nextCursor, limit: 1 });
  assert.deepEqual(commands[1].input.ExclusiveStartKey, key);
  for (const invalid of [{ limit: 101 }, { limit: 0 }, { since: "2026-12-03" }, { cursor: Buffer.from(JSON.stringify({ pk: "other", sk: key.sk })).toString("base64url") }]) {
    await assert.rejects(query(invalid));
  }
  assert.equal(commands.length, 2, "invalid requests cannot reach any store");
});

test("unified watch queries only received web-notice metadata and inbound ID/time", async () => {
  const commands = [], metadata = incomingMetadata(ses());
  const webKey = { pk: "dmca", sk: "notice#n-synthetic" };
  const query = createDmcaWatchQuery({ doc: { async send(command) {
    commands.push(command); assert.ok(command instanceof QueryCommand);
    if (command.input.ExpressionAttributeValues[":pk"] === "dmca-inbound") return { Items: [{ d: metadata }] };
    return { Items: [
      { d: { id: "n-synthetic", status: "received", receivedAt: at, claimant: { contact: "PRIVATE_SYNTHETIC_CONTACT" }, work: original } },
      { d: { id: "n-reviewed", status: "restored", receivedAt: at } },
    ], LastEvaluatedKey: webKey };
  } } });
  const result = await query({ limit: 2 });
  assert.deepEqual(result.inbound, { items: [metadata], nextCursor: null });
  assert.deepEqual(result.webQueue.items, [{ id: "n-synthetic", status: "received", receivedAt: at }]);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|claimant|VERIFICATION|work/);
  const web = commands[1].input;
  assert.equal(web.TableName, "aerobeat-social");
  assert.equal(web.KeyConditionExpression, "#pk = :pk AND begins_with(#sk, :prefix)");
  assert.equal(web.FilterExpression, "#d.#status = :received");
  assert.deepEqual(web.ExpressionAttributeValues, { ":pk": "dmca", ":prefix": "notice#", ":received": "received" });
  assert.equal(web.ProjectionExpression, "#d.#id, #d.#status, #d.#at", "provider receives only metadata projection");
  await query({ webCursor: result.webQueue.nextCursor, limit: 2 });
  assert.deepEqual(commands[3].input.ExclusiveStartKey, webKey);
  await assert.rejects(query({ webCursor: Buffer.from(JSON.stringify({ pk: "dmca", sk: "swap#2026-12-03" })).toString("base64url") }));
  assert.equal(commands.length, 4, "foreign key rejected before either query");
});

test("filtered empty web page preserves pagination; unfiltered statuses are never output", async () => {
  const key = { pk: "dmca", sk: "notice#n-filtered" };
  const query = createDmcaWatchQuery({ doc: { async send(command) {
    return command.input.ExpressionAttributeValues[":pk"] === "dmca" ? { Items: [], LastEvaluatedKey: key } : {};
  } } });
  const result = await query();
  assert.deepEqual(result.inbound, { items: [], nextCursor: null });
  assert.deepEqual(result.webQueue.items, []);
  assert.ok(result.webQueue.nextCursor, "Dynamo filter applies after evaluated page limit; empty is not end");
});

test("deployment keeps root MX untouched and metadata Lambda before setup-only SNS body action", async () => {
  const deploy = await readFile(new URL("../ops/deploy-dmca-inbound.sh", import.meta.url), "utf8");
  assert.match(deploy, /DOMAIN=dmca-inbound\.aerobeat-workouts\.com/);
  assert.match(deploy, /SETUP="\$\{DMCA_INBOUND_SETUP_RELAY:-off\}"/);
  const rule = deploy.match(/^RULE="(.*)"$/m)[1];
  assert.ok(rule.indexOf("LambdaAction") < rule.indexOf("SNSAction"));
  assert.match(rule, /RequestResponse/); assert.match(rule, /Base64/); assert.match(rule, /StopAction/);
  assert.doesNotMatch(rule, /S3Action/);
  assert.match(deploy, /dynamodb:LeadingKeys/);
  assert.match(deploy, /ses:Recipients/);
  assert.match(deploy, /get-email-identity --email-identity aerobeat-workouts\.com/);
  assert.match(deploy, /identity\/aerobeat-workouts\.com/);
  assert.doesNotMatch(deploy, /identity\/notifications@/);
  const source = await readFile(new URL("../src/dmca-inbound.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /console\.(?:log|error|warn|info)/, "no raw mail logger");
});

test("handler failures expose only generic errors, never provider/input bodies", async () => {
  const badStore = createDmcaInbound({ save: async () => { throw new Error(original); } });
  await assert.rejects(badStore(direct()), { message: "Inbound operation failed" });
  const badRelay = createDmcaInbound({ setupEnabled: () => true, topicArn: () => topic, relay: async () => { throw new Error(original); } });
  await assert.rejects(badRelay(sns()), { message: "Inbound operation failed" });
});
