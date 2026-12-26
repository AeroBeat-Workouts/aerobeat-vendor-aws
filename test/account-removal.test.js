import assert from "node:assert/strict";
import { suite, test } from "../scripts/run-tests.js";
import { createStripeBillingProvider } from "../../aerobeat-vendor-stripe/src/index.js";
import { createAwsAccountRemoval } from "../src/account-removal.js";
import { runNightly } from "../src/nightly-backfill.js";

suite("Account deletion composition (offline Stripe and Cognito transports)");

test("billing failure preserves the account; identity retry never repeats cancellation or runs in dry mode", async () => {
  let row = { athleteId: "a", billingRef: "cus_a", identities: ["cognito:subject"] };
  const calls = [];
  const athletes = {
    async get() { return row; },
    async prepareRemoval() {
      if (!row.deleting) {
        calls.push("mark");
        row = { athleteId: "a", identities: row.identities, deleting: true };
      }
      return row;
    },
    async pendingRemovals() { calls.push("scan"); return row?.deleting ? ["a"] : []; },
    async remove() { calls.push("remove"); row = null; },
  };
  let outage = true;
  const billingProvider = createStripeBillingProvider({ secretKey: "offline", webhookSecret: "offline", priceId: "price_a",
    async fetch(url, { method }) {
      const request = new URL(url);
      calls.push(method);
      if (method === "GET") {
        assert.equal(request.searchParams.get("customer"), "cus_a");
        return Response.json({ has_more: false, data: [{ id: "sub_a", customer: "cus_a", status: "active",
          metadata: { athlete: "a" }, items: { has_more: false, data: [{ price: { id: "price_a" } }] } }] });
      }
      assert.equal(request.pathname, "/v1/subscriptions/sub_a");
      return outage ? Response.json({ error: { message: "unavailable" } }, { status: 503 }) : Response.json({ id: "sub_a", status: "canceled" });
    },
  });
  const cognito = { async send(command) {
    assert.equal(command.constructor.name, "AdminDeleteUserCommand");
    assert.deepEqual(command.input, { UserPoolId: "pool", Username: "subject" });
    calls.push("identity");
    if (calls.includes("scan")) throw Object.assign(new Error(), { name: "UserNotFoundException" });
    throw new Error("response lost");
  } };
  const accountRemoval = createAwsAccountRemoval({ athletes, billingProvider, cognito, userPoolId: "pool" });
  await assert.rejects(accountRemoval.finish("a"), { code: "internal" });
  assert.deepEqual(calls, ["GET", "DELETE"]);
  assert.equal(row.billingRef, "cus_a");
  outage = false;
  await assert.rejects(accountRemoval.finish("a"), { code: "internal" });
  const nightly = { accountRemoval, reconcile: async () => ({}) };
  await runNightly(nightly, { dryRun: true });
  assert.deepEqual(calls, ["GET", "DELETE", "GET", "DELETE", "mark", "identity"]);
  assert.deepEqual((await runNightly(nightly)).accountRemovals, { completed: 1, failed: 0 });
  assert.deepEqual(calls.slice(6), ["scan", "identity", "remove"]);
  assert.equal(row, null);
});
