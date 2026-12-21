// @ts-check
// Dynamo queue fields for the API's queue position and ETA (aerobeat-web-assembly-0h53s).
// Offline fake client only; no AWS calls.
import assert from "node:assert/strict";
import { suite, test } from "../scripts/run-tests.js";
import { createDynamoQueueStore } from "../src/index.js";

const { createQueueEstimator } = await import(new URL("../../aerobeat-bsgen-service/src/domain/queue-estimate.js", import.meta.url).href);

function fakeDoc(items) {
  const sent = [];
  return {
    sent,
    async send(cmd) {
      const name = cmd.constructor.name, input = cmd.input;
      sent.push({ name, input });
      if (name === "ScanCommand") return { Items: items.map((i) => ({ ...i })) };
      if (name === "GetCommand") return { Item: items.find((i) => i.id === input.Key.id) };
      if (name === "UpdateCommand") return { Attributes: { ...items.find((i) => i.id === input.Key.id), state: "leased" } };
      return {};
    },
  };
}

suite("dynamo queue: estimate fields");

test("claim stamps leasedAt and complete stamps doneAt", async () => {
  const doc = fakeDoc([{ id: "j1", state: "queued", priority: 1, enqueuedAt: "2026-12-21T23:00:00Z", leaseExpiresAt: 0 }]);
  const q = createDynamoQueueStore({ table: "t", doc: /** @type {any} */ (doc) });
  await q.claim({ now: 1000 });
  const claim = doc.sent.find((s) => s.name === "UpdateCommand");
  assert.match(claim.input.UpdateExpression, /leasedAt = :now/);
  assert.equal(claim.input.ExpressionAttributeValues[":now"], 1000);
  await q.complete("j1", "L");
  const done = doc.sent.filter((s) => s.name === "UpdateCommand").at(-1);
  assert.match(done.input.UpdateExpression, /doneAt = :at/);
  assert.equal(typeof done.input.ExpressionAttributeValues[":at"], "number");
  assert.equal(done.input.ConditionExpression, "leaseId = :mine", "fence unchanged");
});

test("listSummary projects small rows without payloads", async () => {
  const doc = fakeDoc([{ id: "j1", state: "queued", priority: 1 }]);
  const q = createDynamoQueueStore({ table: "t", doc: /** @type {any} */ (doc) });
  const rows = await q.listSummary();
  assert.equal(rows.length, 1);
  const scan = doc.sent.find((s) => s.name === "ScanCommand");
  assert.match(scan.input.ProjectionExpression, /^id, #s, #p, priority, enqueuedAt, leaseExpiresAt, leasedAt, doneAt$/);
  assert.equal(scan.input.ConsistentRead, undefined, "estimate scans use cheaper eventual reads");
});

test("estimator over the Dynamo summary gives position and scans once per refresh", async () => {
  const doc = fakeDoc([
    { id: "a", state: "queued", priority: 1, enqueuedAt: "2026-12-21T23:00:00Z", leaseExpiresAt: 0 },
    { id: "b", state: "queued", priority: 1, enqueuedAt: "2026-12-21T23:00:05Z", leaseExpiresAt: 0 },
  ]);
  const q = createDynamoQueueStore({ table: "t", doc: /** @type {any} */ (doc) });
  const now = Date.parse("2026-12-21T23:01:00Z");
  const est = createQueueEstimator({ list: () => q.listSummary(), get: (id) => q.get(id), now: () => now });
  for (let i = 0; i < 5; i++) assert.equal((await est.estimate({ jobId: "b", state: "queued" })).queuePosition, 2);
  assert.equal(doc.sent.filter((s) => s.name === "ScanCommand").length, 1);
});
