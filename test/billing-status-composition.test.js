// @ts-check
// Signed Stripe webhook bytes -> vendor-stripe interpret -> service accounts/API ->
// Dynamo athlete row (offline document-client fake) -> GET /v1/billing/status.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { suite, test } from "../scripts/run-tests.js";
import { createDynamoAthleteStore } from "../src/index.js";
import { createStripeBillingProvider } from "../../aerobeat-vendor-stripe/src/index.js";
import { createAccounts } from "../../aerobeat-bsgen-service/src/domain/accounts.js";
import { createApi } from "../../aerobeat-bsgen-service/src/api/handler.js";

suite("billing status through the Lambda composition pieces (offline)");

const SECRET = "whsec_synthetic";
const rows = new Map([["a", { athleteId: "a", kind: "athlete", tier: "free", identities: ["test:a"], billingRef: "cus_synthetic", createdAt: "2026-01-01", updatedAt: "2026-01-01" }],
  ["ident#test:a", { athleteId: "ident#test:a", kind: "identity", target: "a" }]]);
const updates = [];
const doc = { send: async (/** @type {any} */ c) => {
  const x = c.input, name = c.constructor.name;
  if (name === "GetCommand") return { Item: rows.get(x.Key.athleteId) };
  if (name === "UpdateCommand") {
    updates.push(x);
    const row = rows.get(x.Key.athleteId);
    if (!row || row.deleting) throw Object.assign(new Error("conditional"), { name: "ConditionalCheckFailedException" });
    // Minimal SET evaluation for "a = :v, #n = :w, updatedAt = :u".
    for (const part of x.UpdateExpression.replace(/^SET /, "").split(", ")) {
      const [lhs, rhs] = part.split(" = ");
      row[x.ExpressionAttributeNames?.[lhs] ?? lhs] = x.ExpressionAttributeValues[rhs];
    }
    return {};
  }
  throw new Error(`unexpected ${name}`);
} };
const athletes = createDynamoAthleteStore({ table: "synthetic-athletes", doc: /** @type {any} */ (doc) });
const billingProvider = createStripeBillingProvider({ secretKey: "sk_synthetic", webhookSecret: SECRET, priceId: "price_aerobeat", fetch: /** @type {any} */ (async () => { throw new Error("offline"); }) });
const accounts = createAccounts({ identity: async (/** @type {any} */ t) => (t === "id:a" ? { identity: "test:a", emailVerified: true } : null), athletes, billing: billingProvider });
const api = createApi({ pipeline: /** @type {any} */ ({}), ...accounts });
const post = (/** @type {object} */ ev) => {
  const raw = JSON.stringify(ev), t = Math.floor(Date.now() / 1000);
  return api.handle({ method: "POST", path: "/v1/billing/webhook", headers: { "stripe-signature": `t=${t},v1=${createHmac("sha256", SECRET).update(`${t}.${raw}`).digest("hex")}` }, body: Buffer.from(raw) });
};
const sub = (/** @type {Record<string, unknown>} */ o = {}) => ({ id: "sub_1", customer: "cus_synthetic", status: "active", cancel_at_period_end: false, metadata: { athlete: "a" },
  items: { data: [{ current_period_end: 1_801_000_000, price: { id: "price_aerobeat" } }] }, ...o });

test("created, checkout, updated (portal cancel) and deleted events store facts; status shows only the athlete view", async () => {
  assert.equal((await post({ type: "customer.subscription.created", created: 10, data: { object: sub({ status: "incomplete" }) } })).status, 200);
  assert.equal(rows.get("a").tier, "free");
  assert.equal((await post({ type: "checkout.session.completed", created: 11, data: { object: { mode: "subscription", client_reference_id: "a", subscription: "sub_1" } } })).status, 200);
  assert.equal(rows.get("a").tier, "paid");
  await post({ type: "customer.subscription.updated", created: 12, data: { object: sub({ cancel_at: 1_801_000_000 }) } });
  const update = updates.at(-1);
  assert.equal(update.UpdateExpression, "SET #sub = :s, updatedAt = :u");
  assert.match(update.ConditionExpression, /deleting/);
  assert.deepEqual(rows.get("a").subscription, { subscriptionId: "sub_1", status: "active", currentPeriodEnd: "2027-01-26T21:46:40.000Z", cancelAtPeriodEnd: true, priceId: "price_aerobeat", eventAt: 12 });
  const status = await api.handle({ method: "GET", path: "/v1/billing/status", headers: { authorization: "Bearer id:a" } });
  assert.deepEqual(status.body, { status: "active", currentPeriodEnd: "2027-01-26T21:46:40.000Z", cancelAtPeriodEnd: true });
  await post({ type: "customer.subscription.deleted", created: 13, data: { object: sub({ status: "canceled" }) } });
  assert.equal(rows.get("a").tier, "free");
  assert.deepEqual((await api.handle({ method: "GET", path: "/v1/billing/status", headers: { authorization: "Bearer id:a" } })).body, { status: "canceled", currentPeriodEnd: "2027-01-26T21:46:40.000Z", cancelAtPeriodEnd: false });
});
