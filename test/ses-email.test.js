// @ts-check
// Injected clients only: these tests never contact AWS or send email.
import assert from "node:assert/strict";
import { GetSuppressedDestinationCommand, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { suite, test } from "../scripts/run-tests.js";
import { createSesEmail } from "../src/ses-email.js";

const to = "athlete@example.test";
const subject = "AeroBeat update — ready";
const text = "Your workout is ready. 🎵";
const unsubscribeUrl = "https://example.test/unsubscribe?token=synthetic";

function fixture(lookup = async () => ({}), from = undefined) {
  const commands = [];
  const client = {
    async send(command) {
      commands.push(command);
      if (command instanceof GetSuppressedDestinationCommand) return lookup();
      assert.ok(command instanceof SendEmailCommand);
      return { MessageId: "synthetic-message" };
    },
  };
  return { email: createSesEmail({ client, from }), commands };
}

suite("SES email");

test("checks suppression before sending default-from UTF-8 text", async () => {
  const { email, commands } = fixture();
  assert.deepEqual(await email.send(to, subject, text), { messageId: "synthetic-message" });
  assert.equal(commands.length, 2);
  assert.ok(commands[0] instanceof GetSuppressedDestinationCommand);
  assert.deepEqual(commands[0].input, { EmailAddress: to });
  assert.ok(commands[1] instanceof SendEmailCommand);
  assert.deepEqual(commands[1].input, {
    FromEmailAddress: "notifications@aerobeat-workouts.com",
    ConfigurationSetName: "aerobeat-notifications",
    Destination: { ToAddresses: [to] },
    Content: { Simple: {
      Subject: { Data: subject, Charset: "UTF-8" },
      Body: { Text: { Data: text, Charset: "UTF-8" } },
    } },
  });
});

test("adds optional UTF-8 HTML alongside unchanged text and project configuration", async () => {
  const { email, commands } = fixture();
  const html = "<html><body><p>Hello, AeroBeat 🎵</p></body></html>";
  await email.send(to, subject, text, unsubscribeUrl, html);
  assert.equal(commands[1].input.ConfigurationSetName, "aerobeat-notifications");
  assert.deepEqual(commands[1].input.Content.Simple.Body, {
    Text: { Data: text, Charset: "UTF-8" },
    Html: { Data: html, Charset: "UTF-8" },
  });
  assert.equal(commands[1].input.Content.Simple.Headers.length, 2);
});

test("empty HTML keeps the text-only sender compatible", async () => {
  const { email, commands } = fixture();
  await email.send(to, subject, text, "", "");
  assert.deepEqual(commands[1].input.Content.Simple.Body, { Text: { Data: text, Charset: "UTF-8" } });
});

test("suppression prevents sending HTML as well as text", async () => {
  const { email, commands } = fixture(async () => ({ SuppressedDestination: { Reason: "COMPLAINT" } }));
  await assert.rejects(() => email.send(to, subject, text, unsubscribeUrl, "<p>Not sent</p>"), { code: "email_suppressed" });
  assert.equal(commands.length, 1);
});

test("adds both one-click unsubscribe headers and honors custom sender", async () => {
  const { email, commands } = fixture(undefined, "sender@example.test");
  await email.send(to, subject, text, unsubscribeUrl);
  assert.equal(commands[1].input.FromEmailAddress, "sender@example.test");
  assert.deepEqual(commands[1].input.Content.Simple.Headers, [
    { Name: "List-Unsubscribe", Value: `<${unsubscribeUrl}>` },
    { Name: "List-Unsubscribe-Post", Value: "List-Unsubscribe=One-Click" },
  ]);
});

test("omits unsubscribe headers for an empty transactional unsubscribe URL", async () => {
  const { email, commands } = fixture();
  await email.send(to, subject, text, "");
  assert.equal(Object.hasOwn(commands[1].input.Content.Simple, "Headers"), false);
});

for (const Reason of ["BOUNCE", "COMPLAINT"]) {
  test(`${Reason} suppression throws a stable private error without sending`, async () => {
    const { email, commands } = fixture(async () => ({ SuppressedDestination: { EmailAddress: to, Reason } }));
    await assert.rejects(() => email.send(to, subject, text, unsubscribeUrl), (error) => {
      assert.equal(error.code, "email_suppressed");
      assert.equal(error.message, "Email delivery is suppressed");
      assert.equal(error.stack.includes(to), false);
      assert.equal(JSON.stringify(error).includes(to), false);
      return true;
    });
    assert.equal(commands.length, 1);
    assert.ok(commands[0] instanceof GetSuppressedDestinationCommand);
  });
}

test("a missing suppression destination permits sending", async () => {
  const { email, commands } = fixture(async () => {
    throw Object.assign(new Error("No suppression entry"), { name: "NotFoundException" });
  });
  await email.send(to, subject, text, "");
  assert.equal(commands.length, 2);
  assert.ok(commands[1] instanceof SendEmailCommand);
});

for (const name of ["TooManyRequestsException", "AccessDeniedException", "ServiceUnavailableException"]) {
  test(`${name} suppression lookup fails closed without sending`, async () => {
    const failure = Object.assign(new Error("Suppression lookup failed"), { name });
    const { email, commands } = fixture(async () => { throw failure; });
    await assert.rejects(() => email.send(to, subject, text, unsubscribeUrl), (error) => error === failure);
    assert.equal(commands.length, 1);
    assert.ok(commands[0] instanceof GetSuppressedDestinationCommand);
  });
}

test("tracking tags correlate acceptance without changing unsubscribe headers or HTML", async () => {
  const { email, commands } = fixture();
  const result = await email.send(to, subject, text, unsubscribeUrl, "<p>Update</p>", { notificationId: "synthetic-notification" });
  assert.deepEqual(result, { messageId: "synthetic-message" });
  assert.deepEqual(commands[1].input.EmailTags, [{ Name: "notificationId", Value: "synthetic-notification" }]);
  assert.equal(commands[1].input.Content.Simple.Headers.length, 2);
  assert.equal(commands[1].input.Content.Simple.Body.Html.Data, "<p>Update</p>");
});

test("missing SES acceptance ID cannot be reported as accepted", async () => {
  const email = createSesEmail({ client: { async send() { return {}; } } });
  await assert.rejects(() => email.send(to, subject, text), /SES acceptance missing message ID/);
});

test("send failures propagate to leave retry handling to the caller", async () => {
  const failure = new Error("Send failed");
  const commands = [];
  const email = createSesEmail({ client: { async send(command) {
    commands.push(command);
    if (command instanceof SendEmailCommand) throw failure;
    return {};
  } } });
  await assert.rejects(() => email.send(to, subject, text), (error) => error === failure);
  assert.equal(commands.length, 2);
});
