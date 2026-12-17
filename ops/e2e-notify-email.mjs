// Explicitly authorized one-inbox test. Never enables global email or drains other mail.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand, DeleteCommand } from "@aws-sdk/lib-dynamodb";
import { SecretsManagerClient, GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";
import { SESv2Client, SendEmailCommand, GetEmailIdentityCommand, GetAccountCommand } from "@aws-sdk/client-sesv2";
import { createDynamoSocialStore, createDynamoAthleteStore, createDynamoMetaStores } from "../src/index.js";
import { createSesEmail } from "../src/ses-email.js";
import { createNotify } from "../../aerobeat-bsgen-service/src/domain/notify.js";

if (!process.argv.includes("--send")) {
  console.error("Requires --send: sends one owned test notification to the authorized test inbox; global delivery stays OFF.");
  process.exit(2);
}
const region = "us-east-1", inbox = "aerobeat.workouts@gmail.com";
const aid = `e2e-notify-${randomUUID()}`, keys = new Set(), accepted = [];
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region }));
const social = createDynamoSocialStore({ table: "aerobeat-social", doc });
const athletes = createDynamoAthleteStore({ table: "aerobeat-athletes", doc });
const { settings } = createDynamoMetaStores({ table: "aerobeat-meta", doc });
const ses = new SESv2Client({ region });
const assertOff = (c) => {
  assert.equal(c["notify.email.enabled"], false, "global email must remain OFF");
  assert.equal(c["notify.sms.enabled"], false, "global SMS must remain OFF");
};
// Read only exact queue keys written by this run. Never query another athlete's pending mail.
const ownedSocial = { ...social,
  async put(pk, sk, data, exp) {
    assert.equal(pk, "notifyq"); assert.equal(data.athleteId, aid);
    keys.add(sk); return social.put(pk, sk, data, exp);
  },
  async query(pk) {
    assert.equal(pk, "notifyq");
    const rows = await Promise.all([...keys].map(async (sk) => { const d = await social.get(pk, sk); return d ? { sk, ...d } : null; }));
    return rows.filter(Boolean);
  },
  async del(pk, sk) { assert.equal(pk, "notifyq"); assert.ok(keys.has(sk)); return social.del(pk, sk); },
};
try {
  const identity = await ses.send(new GetEmailIdentityCommand({ EmailIdentity: "aerobeat-workouts.com" }));
  assert.equal(identity.VerifiedForSendingStatus, true);
  const account = await ses.send(new GetAccountCommand({}));
  assert.equal(account.ProductionAccessEnabled, true);
  assert.equal(account.SendingEnabled, true);
  assert.ok(["BOUNCE", "COMPLAINT"].every((r) => account.SuppressionAttributes?.SuppressedReasons?.includes(r)));
  assert.equal((await ses.send(new GetEmailIdentityCommand({ EmailIdentity: inbox }))).VerifiedForSendingStatus, true);
  const live = await settings.all(); assertOff(live);
  assert.ok(String(live["notify.postalAddress"] ?? "").trim(), "live postal setting is required; do not log its value");
  const secret = (await new SecretsManagerClient({ region }).send(new GetSecretValueCommand({ SecretId: "aerobeat-session-key" }))).SecretString;
  assert.ok(secret, "production unsubscribe signing secret required");
  const sender = createSesEmail({ client: { async send(command) {
    if (command instanceof SendEmailCommand) {
      assert.deepEqual(command.input.Destination.ToAddresses, [inbox]);
      const body = command.input.Content.Simple.Body;
      // Assert booleans only: failure output must never contain rendered private postal details.
      assert.ok(typeof body.Text?.Data === "string" && typeof body.Html?.Data === "string", "both alternative parts required");
      assert.ok(body.Html.Data.includes(">Open AeroBeat</a>") && body.Html.Data.includes(">Unsubscribe</a>"), "labelled email links required");
      const html = body.Html.Data;
      assert.ok(!/https?:\/\//.test(html.split('<body')[1].replace(/<[^>]*>/g, "")), "no visible raw URLs in HTML");
      const assets = [...html.matchAll(/(?:src="|url\(')([^'"]+)/g)].map(m => m[1]);
      assert.ok(!/<script|<iframe|@import/i.test(html) && assets.length === 4 && ['michroma.ttf','exo2.ttf','barlow.ttf','trace.png'].every(name => assets.includes(`https://www.aerobeat-workouts.com/email/v1/${name}`)), "only fixed brand assets");
      assert.ok(html.includes("font-size:14px;color:#41657B"), "readable mailing footer required");
      assert.ok((html.match(/>AEROBEAT<\/span>/g) ?? []).length === 1, "single live wordmark required");
      const footer = body.Html.Data.split('<div style="max-width:520px')[1]?.split("</body>")[0] ?? "";
      const lines = [...footer.matchAll(/<div(?: style="[^"]*")?>([^<]*)<\/div>/g)].map((m) => m[1]);
      assert.ok(lines.length === 2 && lines[0] === "AeroBeat by Gambit Games LLC" && !!lines[1]?.trim(), "two nonempty address-content lines required");
      assert.ok((footer.match(/Gambit Games LLC/g) ?? []).length === 1 && !/<br| · /.test(footer), "company once; no repeated summary required");
    }
    const result = await ses.send(command);
    if (command instanceof SendEmailCommand) { assert.ok(result.MessageId); accepted.push(result.MessageId); }
    return result;
  } } });
  // A synthetic primary row only: never create or overwrite the real inbox's email/identity index.
  await doc.send(new PutCommand({ TableName: "aerobeat-athletes", Item: { athleteId: aid, kind: "athlete", tier: "free", email: inbox, identities: [] }, ConditionExpression: "attribute_not_exists(athleteId)" }));
  await social.putProfile(aid, { ageBand: "adult", enabled: true });
  const options = { social: ownedSocial, athletes, settings, email: sender, unsubscribeSecret: secret };
  const held = createNotify(options);
  assert.deepEqual((await held.notify(aid, "friend_request")).queued, ["email"]);
  assert.deepEqual(await held.deliver(), { emailed: 0, texted: 0, held: 1, dropped: 0 });
  assert.equal(accepted.length, 0);
  const noPostal = createNotify({ ...options, settings: { all: async () => ({ ...live, "notify.email.enabled": true, "notify.postalAddress": "" }) } });
  assert.equal((await noPostal.deliver()).held, 1); assert.equal(accepted.length, 0);
  // Instance-only override, restricted by ownedSocial to this run's one synthetic queue row.
  // No live setting is changed. The actual private footer is neither printed nor saved.
  const test = createNotify({ ...options, settings: { all: async () => ({ ...live, "notify.email.enabled": true }) } });
  const result = await test.deliver();
  assert.deepEqual(result, { emailed: 1, texted: 0, held: 0, dropped: 0 });
  assert.equal(accepted.length, 1);
  assert.equal((await ownedSocial.query("notifyq")).length, 0);
  const unsub = await fetch(test.unsubscribeUrl(aid), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click" });
  assert.equal(unsub.status, 200, "deployed one-click POST unsubscribe must accept the signed link");
  assert.ok(Object.values((await social.getProfile(aid)).notify.email).every((v) => v === false));
  assert.deepEqual((await test.notify(aid, "friend_request")).queued, []);
  assertOff(await settings.all());
  console.log(JSON.stringify({ oracle: "PASS", boundary: "real DynamoDB queue + source dispatcher + SES acceptance + deployed unsubscribe", accepted: 1, format: "HTML + plain text", messageId: accepted[0], globalEmail: "OFF", globalSms: "OFF", otherQueueRowsRead: 0, mailboxArrival: "requires inbox confirmation" }));
} catch (error) {
  // Do not print SDK request inputs, notification bodies, live settings, signing keys or private footer.
  console.error(JSON.stringify({ oracle: "FAIL", error: error.name, code: error.code ?? null, httpStatus: error.$metadata?.httpStatusCode ?? null }));
  process.exitCode = 1;
} finally {
  for (const sk of keys) await social.del("notifyq", sk);
  await social.deleteProfile(aid);
  await doc.send(new DeleteCommand({ TableName: "aerobeat-athletes", Key: { athleteId: aid } }));
  doc.destroy(); ses.destroy();
}
