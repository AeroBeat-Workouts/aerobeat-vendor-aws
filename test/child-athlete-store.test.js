import assert from "node:assert/strict";
import { suite, test } from "../scripts/run-tests.js";
import { createDynamoAthleteStore } from "../src/index.js";

suite("Private-child Dynamo athlete bootstrap (offline SDK commands)");
const binding = { enrollmentId: "synthetic-enrollment", parentAthleteId: "synthetic-parent" };
const conflict = () => Object.assign(new Error("synthetic transaction conflict"), { name: "TransactionCanceledException" });
function harness(seed = []) {
  const rows = new Map(seed), calls = [];
  let race;
  const doc = { async send(c) {
    calls.push(c); const x = c.input;
    if (c.constructor.name === "GetCommand") return { Item: structuredClone(rows.get(x.Key.athleteId)) };
    assert.equal(c.constructor.name, "TransactWriteCommand", "child creation may not issue sequential standalone writes");
    if (race) { const fn = race; race = undefined; fn(x); throw conflict(); }
    for (const t of x.TransactItems) { assert.ok(t.Put); assert.equal(t.Put.ConditionExpression, "attribute_not_exists(athleteId)"); if (rows.has(t.Put.Item.athleteId)) throw conflict(); }
    for (const t of x.TransactItems) rows.set(t.Put.Item.athleteId, structuredClone(t.Put.Item));
    return {};
  } };
  const athletes = createDynamoAthleteStore({ table: "synthetic-athletes", doc });
  return { athletes, rows, calls, race: fn => { race = fn; } };
}
const alias = (identity, target) => [`ident#${identity}`, { athleteId: `ident#${identity}`, kind: "identity", target }];
const child = (id = "child") => ({ athleteId: id, kind: "athlete", tier: "free", identities: ["cognito:synthetic-child"], prefs: { childEnrollmentId: binding.enrollmentId, managingParentId: binding.parentAthleteId, captureOptOut: true } });

test("child row and identity alias are one conditional transaction; no email row or intermediate unmarked account", async () => {
  const h = harness([["synthetic-parent", { athleteId: "synthetic-parent", kind: "athlete", identities: ["cognito:parent"], tier: "paid", email: "parent@example.test" }], ["email#parent@example.test", { athleteId: "email#parent@example.test", kind: "email", target: "synthetic-parent" }]]);
  const before = structuredClone(h.rows.get("synthetic-parent"));
  const a = await h.athletes.createChildByIdentity("cognito:synthetic-child", { ...binding, email: "must-not-store@example.test" });
  assert.equal(a.tier, "free"); assert.equal(a.email, undefined);
  assert.deepEqual(a.prefs, { childEnrollmentId: binding.enrollmentId, managingParentId: binding.parentAthleteId, captureOptOut: true });
  const txs = h.calls.filter(c => c.constructor.name === "TransactWriteCommand"); assert.equal(txs.length, 1);
  const tx = txs[0].input.TransactItems; assert.equal(tx.length, 2);
  assert.equal(tx[0].Put.Item.kind, "athlete"); assert.deepEqual(tx[0].Put.Item.prefs, a.prefs);
  assert.deepEqual(tx[1].Put.Item, { athleteId: "ident#cognito:synthetic-child", kind: "identity", target: a.athleteId });
  assert.equal(h.rows.size, 4); assert.deepEqual(h.rows.get("synthetic-parent"), before);
  assert.equal(h.rows.get("email#parent@example.test").target, "synthetic-parent");
  assert.ok(!JSON.stringify([...h.rows]).includes("must-not-store@example.test"));
  assert.ok(!h.calls.some(c => c.input.Key?.athleteId?.startsWith("email#")), "no email lookup/merge");
  const writes = h.calls.filter(c => c.constructor.name === "TransactWriteCommand").length;
  assert.deepEqual(await h.athletes.createChildByIdentity("cognito:synthetic-child", binding), a);
  assert.deepEqual(await h.athletes.findOrCreateByIdentity("cognito:synthetic-child", "ignored-provider@example.test"), a);
  assert.equal(h.calls.filter(c => c.constructor.name === "TransactWriteCommand").length, writes);
  assert.equal(h.rows.has("email#ignored-provider@example.test"), false);
});

test("concurrent same-binding winner is read consistently and reused without another write", async () => {
  const h = harness();
  h.race(() => { h.rows.set("winner", child("winner")); h.rows.set(...alias("cognito:synthetic-child", "winner")); });
  const a = await h.athletes.createChildByIdentity("cognito:synthetic-child", binding);
  assert.equal(a.athleteId, "winner"); assert.equal(a.prefs.captureOptOut, true);
  assert.equal(h.rows.size, 2); assert.equal(h.calls.filter(c => c.constructor.name === "TransactWriteCommand").length, 1);
  assert.ok(h.calls.filter(c => c.constructor.name === "GetCommand").every(c => c.input.ConsistentRead === true));
});

test("existing ordinary identity and a racing ordinary winner cannot be converted", async () => {
  for (const racing of [false, true]) {
    const ordinary = { athleteId: "ordinary", kind: "athlete", tier: "free", identities: ["cognito:synthetic-child"], email: "ordinary@example.test", prefs: { bodyMetrics: { height: 175 } } };
    const h = harness(racing ? [] : [["ordinary", ordinary], alias("cognito:synthetic-child", "ordinary")]);
    if (racing) h.race(() => { h.rows.set("ordinary", structuredClone(ordinary)); h.rows.set(...alias("cognito:synthetic-child", "ordinary")); });
    await assert.rejects(() => h.athletes.createChildByIdentity("cognito:synthetic-child", binding), e => e.code === "input_stale");
    assert.deepEqual(h.rows.get("ordinary"), ordinary); assert.equal(h.rows.size, 2);
  }
});

test("different parent/enrollment rejects instead of reusing or changing a child", async () => {
  const stored = child(); const h = harness([["child", stored], alias("cognito:synthetic-child", "child")]);
  for (const changed of [{ ...binding, parentAthleteId: "other-parent" }, { ...binding, enrollmentId: "other-enrollment" }]) await assert.rejects(() => h.athletes.createChildByIdentity("cognito:synthetic-child", changed), e => e.code === "input_stale");
  assert.deepEqual(h.rows.get("child"), stored); assert.ok(h.calls.every(c => c.constructor.name === "GetCommand"));
});

test("deleting rows and dangling removed targets are not recreated", async () => {
  for (const stored of [{ ...child(), prefs: undefined, deleting: true }, undefined]) {
    const h = harness([alias("cognito:synthetic-child", "child"), ...(stored ? [["child", stored]] : [])]);
    await assert.rejects(() => h.athletes.createChildByIdentity("cognito:synthetic-child", binding), e => e.code === "unauthenticated");
    assert.deepEqual(h.rows.get("child"), stored); assert.ok(h.calls.every(c => c.constructor.name === "GetCommand"));
  }
});

test("transaction/transport failure propagates with no sequential fallback or fake successful child", async () => {
  const h = harness(); h.race(() => {});
  await assert.rejects(() => h.athletes.createChildByIdentity("cognito:synthetic-child", binding), e => e.name === "TransactionCanceledException");
  assert.equal(h.rows.size, 0); assert.equal(h.calls.filter(c => c.constructor.name === "TransactWriteCommand").length, 1);
  const offline = createDynamoAthleteStore({ table: "synthetic-athletes", doc: { send: async () => { throw new Error("synthetic offline"); } } });
  await assert.rejects(() => offline.createChildByIdentity("cognito:synthetic-child", binding), /synthetic offline/);
});

test("invalid binding does not touch AWS", async () => {
  const h = harness();
  await assert.rejects(() => h.athletes.createChildByIdentity("cognito:synthetic-child", {}), e => e.code === "invalid_request");
  assert.equal(h.calls.length, 0);
});

test("managedChildren scans all pages including empty filtered pages and returns only genuine child bindings", async () => {
  const good = child("orphan-before-consent-link");
  const second = { ...child("other-child"), prefs: { childEnrollmentId: "other-enrollment", managingParentId: "other-parent" } };
  const invalid = [
    { ...child("identity-alias"), kind: "identity" }, { ...child("email-alias"), kind: "email" },
    { ...child("ordinary"), prefs: {} }, { ...child("deleting"), deleting: true, prefs: undefined },
    { ...child("deleting-with-prefs"), deleting: true }, { ...child("bad-identities"), identities: [] },
    { ...child("bad-identity-value"), identities: [null] },
    { ...child("bad-parent"), prefs: { childEnrollmentId: binding.enrollmentId, managingParentId: 9 } },
    { ...child("bad-enrollment"), prefs: { childEnrollmentId: " ", managingParentId: binding.parentAthleteId } },
    { ...child(""), email: "not-returned@example.test" },
  ];
  const pages = [
    { Items: [good, ...invalid], LastEvaluatedKey: { athleteId: "page-one" } },
    { Items: [], LastEvaluatedKey: { athleteId: "page-two" } },
    { Items: [second] },
  ], before = structuredClone(pages), calls = [];
  const athletes = createDynamoAthleteStore({ table: "synthetic-athletes", doc: { send: async c => {
    calls.push(c); assert.equal(c.constructor.name, "ScanCommand", "read-only native table scans only");
    return pages[calls.length - 1];
  } } });
  assert.deepEqual(await athletes.managedChildren(), [
    { athleteId: good.athleteId, enrollmentId: binding.enrollmentId, parentAthleteId: binding.parentAthleteId },
    { athleteId: second.athleteId, enrollmentId: "other-enrollment", parentAthleteId: "other-parent" },
  ]);
  assert.equal(calls.length, 3); assert.equal(calls[0].input.ExclusiveStartKey, undefined);
  assert.deepEqual(calls[1].input.ExclusiveStartKey, { athleteId: "page-one" });
  assert.deepEqual(calls[2].input.ExclusiveStartKey, { athleteId: "page-two" });
  for (const c of calls) {
    const x = c.input;
    assert.equal(x.TableName, "synthetic-athletes"); assert.equal(x.ConsistentRead, true);
    assert.equal(x.ExpressionAttributeNames["#kind"], "kind"); assert.equal(x.ExpressionAttributeValues[":kind"], "athlete");
    assert.match(x.FilterExpression, /prefs.childEnrollmentId/); assert.match(x.FilterExpression, /prefs.managingParentId/); assert.match(x.FilterExpression, /deleting/);
    assert.equal(x.ExpressionAttributeValues[":no"], false);
    assert.ok(!/email|billingRef|roles/.test(x.ProjectionExpression));
  }
  assert.deepEqual(pages, before, "scan results are never mutated");
});

test("managedChildren returns empty for no matches and propagates later-page failures instead of claiming a complete inventory", async () => {
  const empty = createDynamoAthleteStore({ table: "synthetic-athletes", doc: { send: async c => { assert.equal(c.constructor.name, "ScanCommand"); return {}; } } });
  assert.deepEqual(await empty.managedChildren(), []);
  let calls = 0;
  const failing = createDynamoAthleteStore({ table: "synthetic-athletes", doc: { send: async c => {
    assert.equal(c.constructor.name, "ScanCommand");
    if (++calls === 1) return { Items: [child()], LastEvaluatedKey: { athleteId: "next" } };
    throw new Error("synthetic scan unavailable");
  } } });
  await assert.rejects(() => failing.managedChildren(), /synthetic scan unavailable/); assert.equal(calls, 2);
});
