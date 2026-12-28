import assert from "node:assert/strict";
import { suite, test } from "../scripts/run-tests.js";
import { createDynamoAthleteStore } from "../src/index.js";

suite("Minimized athlete removal AWS SDK boundary (offline)");
const account = () => ({ athleteId: "a", kind: "athlete", identities: ["cognito:synthetic-a"], email: "a@example.test", prefs: { bodyMetrics: { height: 175 } }, roles: ["dev"], billingRef: "synthetic-customer", tier: "paid", createdAt: "2026-01-01", updatedAt: "2026-01-01" });
const conditional = () => Object.assign(new Error("synthetic conditional rejection"), { name: "ConditionalCheckFailedException" });

test("prepare atomically minimizes the athlete and conditionally deletes only its owned email alias, retaining identity aliases", async () => {
  const calls = []; let tx;
  const store = createDynamoAthleteStore({ table: "synthetic-athletes", now: () => Date.UTC(2026, 11, 5), doc: { send: async c => {
    calls.push(c); const x = c.input;
    if (c.constructor.name === "GetCommand") return { Item: x.Key.athleteId === "a" ? account() : { athleteId: x.Key.athleteId, kind: "email", target: "a" } };
    tx = x; return {};
  } } });
  const marker = await store.prepareRemoval("a");
  assert.equal(marker.deleting, true); assert.equal(marker.tier, "free");
  assert.deepEqual(Object.keys(marker).sort(), ["athleteId", "deleting", "deletionRequestedAt", "identities", "tier", "updatedAt"]);
  assert.equal(calls.at(-1).constructor.name, "TransactWriteCommand");
  assert.equal(tx.TransactItems.length, 2);
  const put = tx.TransactItems[0].Put, del = tx.TransactItems[1].Delete;
  assert.equal(put.Item.kind, "athlete"); assert.match(put.ConditionExpression, /identities = :ids/); assert.match(put.ConditionExpression, /deleting/);
  for (const key of ["email", "prefs", "roles", "billingRef", "createdAt"]) assert.equal(put.Item[key], undefined);
  assert.deepEqual(del.Key, { athleteId: "email#a@example.test" });
  assert.equal(del.ConditionExpression, "#target = :id"); assert.equal(del.ExpressionAttributeValues[":id"], "a");
  assert.ok(!calls.some(c => c.input.Key?.athleteId?.startsWith("ident#")), "provider identity links survive preparation");
});

test("foreign email aliases are not deleted; transaction races fail before committing a marker", async () => {
  let tx, fail = false;
  const store = createDynamoAthleteStore({ table: "synthetic-athletes", doc: { send: async c => {
    if (c.constructor.name === "GetCommand") return { Item: c.input.Key.athleteId === "a" ? account() : { target: fail ? "a" : "b" } };
    tx = c.input;
    if (fail) throw Object.assign(new Error("synthetic email-alias race; transaction unchanged"), { name: "TransactionCanceledException" });
    return {};
  } } });
  await store.prepareRemoval("a"); assert.equal(tx.TransactItems.length, 1, "B alias excluded");
  fail = true;
  await assert.rejects(() => store.prepareRemoval("a"), /transaction unchanged/);
  assert.equal(tx.TransactItems.length, 2); assert.match(tx.TransactItems[1].Delete.ConditionExpression, /target/);
});

test("pending removal scans paginate the existing athlete table and return IDs only", async () => {
  const calls = [];
  const store = createDynamoAthleteStore({ table: "synthetic-athletes", doc: { send: async c => {
    calls.push(c); return calls.length === 1 ? { Items: [{ athleteId: "a" }], LastEvaluatedKey: { athleteId: "page-one" } } : { Items: [{ athleteId: "c" }] };
  } } });
  assert.deepEqual(await store.pendingRemovals(), ["a", "c"]);
  assert.equal(calls[1].input.ExclusiveStartKey.athleteId, "page-one");
  assert.ok(calls.every(c => c.constructor.name === "ScanCommand" && c.input.ConsistentRead && c.input.ProjectionExpression === "athleteId" && c.input.ExpressionAttributeValues[":kind"] === "athlete" && c.input.ExpressionAttributeValues[":yes"] === true));
});

test("alias deletion is target-conditional, foreign aliases survive, and row-delete failures propagate for retry", async () => {
  const rows = new Map([
    ["a", { athleteId: "a", kind: "athlete", identities: ["cognito:synthetic-a"], tier: "free", deleting: true, deletionRequestedAt: "now", updatedAt: "now" }],
    ["ident#cognito:synthetic-a", { athleteId: "ident#cognito:synthetic-a", kind: "identity", target: "b" }],
    ["b", { athleteId: "b", kind: "athlete", identities: ["cognito:synthetic-b"], tier: "free" }],
  ]);
  let rowFailure = true; const calls = [];
  const store = createDynamoAthleteStore({ table: "synthetic-athletes", doc: { send: async c => {
    calls.push(c); const x = c.input, id = x.Key?.athleteId;
    if (c.constructor.name === "GetCommand") return { Item: structuredClone(rows.get(id)) };
    assert.equal(c.constructor.name, "DeleteCommand");
    if (id.startsWith("ident#") || id.startsWith("email#")) {
      assert.equal(x.ExpressionAttributeNames["#target"], "target"); assert.equal(x.ExpressionAttributeValues[":id"], "a");
      if (rows.get(id) && rows.get(id).target !== "a") throw conditional();
    } else if (rowFailure) { rowFailure = false; throw new Error("synthetic row-delete failure after provider deletion"); }
    rows.delete(id); return {};
  } } });
  await assert.rejects(() => store.remove("a"), /row-delete failure/);
  assert.equal(rows.get("a").deleting, true);
  await store.remove("a"); assert.equal(rows.has("a"), false);
  assert.equal(rows.get("ident#cognito:synthetic-a").target, "b"); assert.ok(rows.has("b"));
  await store.remove("absent");
});

test("ordinary removal also preserves a reassigned email alias", async () => {
  const calls = [];
  const store = createDynamoAthleteStore({ table: "synthetic-athletes", doc: { send: async c => {
    calls.push(c); if (c.constructor.name === "GetCommand") return { Item: account() };
    if (c.input.Key.athleteId.startsWith("email#")) throw conditional();
    return {};
  } } });
  await store.remove("a");
  const alias = calls.find(c => c.input.Key?.athleteId === "email#a@example.test");
  assert.equal(alias.input.ExpressionAttributeValues[":id"], "a");
  assert.equal(calls.at(-1).input.Key.athleteId, "a");
});

test("stale authorized prefs and every other athlete update carry atomic deletion guards", async () => {
  const calls = [];
  const store = createDynamoAthleteStore({ table: "synthetic-athletes", doc: { send: async c => {
    calls.push(c);
    if (c.constructor.name === "GetCommand") return { Item: account() }; // read before marker wins
    assert.equal(c.constructor.name, "UpdateCommand");
    assert.match(c.input.ConditionExpression, /attribute_not_exists\(deleting\).*deleting = :notDeleting/);
    assert.equal(c.input.ExpressionAttributeValues[":notDeleting"], false);
    throw conditional(); // row was minimized before this write reached Dynamo
  } } });
  for (const operation of [() => store.setPrefs("a", { bodyMetrics: { height: 999 } }), () => store.setTier("a", "paid"), () => store.setRoles("a", ["admin"]), () => store.setBillingRef("a", "new"), () => store.setSubscription("a", { subscriptionId: "sub_new", eventAt: 1 })]) await assert.rejects(operation, e => e.code === "provider_not_found");
});

test("identity linking is atomically blocked after marking and saves the complete retry identity list when active", async () => {
  let deleting = true; const calls = [];
  const store = createDynamoAthleteStore({ table: "synthetic-athletes", doc: { send: async c => {
    calls.push(c); if (c.constructor.name === "GetCommand") return { Item: { ...account(), ...(deleting ? { deleting: true } : {}) } };
    return {};
  } } });
  await assert.rejects(() => store.linkIdentity("a", "cognito:linked"), e => e.code === "provider_not_found");
  assert.equal(calls.length, 1);
  deleting = false; await store.linkIdentity("a", "cognito:linked");
  const tx = calls.at(-1).input.TransactItems;
  assert.deepEqual(tx[0].Update.ExpressionAttributeValues[":ids"], ["cognito:synthetic-a", "cognito:linked"]);
  assert.match(tx[0].Update.ConditionExpression, /deleting/);
  assert.match(tx[1].Put.ConditionExpression, /#target = :id/);
});
