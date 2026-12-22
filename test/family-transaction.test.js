import assert from "node:assert/strict";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { suite, test } from "../scripts/run-tests.js";
import { createFamilyPublisher } from "../src/family-transaction.js";

const publisher = (send, attempts = 1) => createFamilyPublisher({
  doc: { send, config: { maxAttempts: async () => attempts } }, catalogTable: "catalog", takedownTable: "stones",
});
function family(cpu = false, mapId = "ab12") {
  const records = Array.from({ length: 19 }, (_, i) => ({
    provider: "beatsaver", mapId, chartKey: `chart-${i}`, intermediateKey: "raw", inputDigest: "source",
    packageSha256: `digest-${i}`, packageBlobKey: `converted/${i}.gz`,
  }));
  const basePin = cpu ? { chartKey: records.shift().chartKey, packageSha256: "digest-0" } : undefined;
  const previous = records.map((row, i) => i ? null : { ...row, packageSha256: "old", packageBlobKey: "before.gz" });
  return { records, basePin, previous };
}

suite("Offline family transaction adapter");
test("GPU puts base first, preserves indexes, fences old pointers and both live tombstones", async () => {
  const calls = [], input = family(false, "AB12");
  await publisher(async c => calls.push(c))(input);
  assert.deepEqual(calls.map(c => c.constructor.name), ["TransactWriteCommand"]);
  const ops = calls[0].input.TransactItems;
  assert.equal(ops.length, 21);
  input.records.forEach((record, i) => {
    assert.equal(ops[i].Put.TableName, "catalog");
    assert.deepEqual(ops[i].Put.Item, { ...record, mapRef: "beatsaver#ab12" });
    if (i) assert.equal(ops[i].Put.ConditionExpression, "attribute_not_exists(chartKey)");
  });
  assert.equal(ops[0].Put.ConditionExpression, "packageSha256 = :sha AND packageBlobKey = :blob");
  assert.deepEqual(ops[0].Put.ExpressionAttributeValues, { ":sha": "old", ":blob": "before.gz" });
  assert.deepEqual(ops.slice(19), ["ab12", "AB12"].map(id => ({ ConditionCheck: {
    TableName: "stones", Key: { mapRef: `beatsaver#${id}`, sk: "tombstone" }, ConditionExpression: "attribute_not_exists(mapRef)",
  } })));
});
test("GPU family marshals through the real SDK as one signed write without network access", async () => {
  const requests = [];
  const client = new DynamoDBClient({
    region: "us-east-1", maxAttempts: 1, endpoint: "http://127.0.0.1:1",
    credentials: { accessKeyId: "offline", secretAccessKey: "offline" },
    requestHandler: { async handle(request) {
      requests.push(request);
      return { response: { statusCode: 200, headers: {}, body: Buffer.from("{}") } };
    } },
  });
  const doc = DynamoDBDocumentClient.from(client, { marshallOptions: { removeUndefinedValues: true } });
  const input = family(false, "aB12");
  input.records[0].optional = undefined;
  try {
    await createFamilyPublisher({ doc, catalogTable: "catalog", takedownTable: "stones" })(input);
  } finally { client.destroy(); }
  assert.equal(requests.length, 1);
  const [{ method, headers, body }] = requests;
  assert.equal(method, "POST");
  assert.ok(headers.authorization);
  assert.equal(headers["x-amz-target"], "DynamoDB_20120810.TransactWriteItems");
  const bytes = typeof body === "string" ? Buffer.from(body) : Uint8Array.from(body);
  const { TransactItems: ops, ClientRequestToken, ...extra } = JSON.parse(new TextDecoder().decode(bytes));
  assert.match(ClientRequestToken, /^[0-9a-f-]{36}$/i);
  assert.deepEqual(extra, {});
  assert.equal(ops.length, 22);
  const sizes = input.records.map(({ optional, ...record }, i) => {
    const attrs = Object.entries({ ...record, mapRef: "beatsaver#ab12" });
    const Item = Object.fromEntries(attrs.map(([name, value]) => [name, { S: value }]));
    assert.deepEqual(ops[i], { Put: { TableName: "catalog", Item, ...(i ? {
      ConditionExpression: "attribute_not_exists(chartKey)",
    } : {
      ConditionExpression: "packageSha256 = :sha AND packageBlobKey = :blob",
      ExpressionAttributeValues: { ":sha": { S: "old" }, ":blob": { S: "before.gz" } },
    }) } });
    // All attributes in this fixture are strings: count UTF-8 names and values, not JSON wrappers.
    return attrs.reduce((n, [name, value]) => n + Buffer.byteLength(name) + Buffer.byteLength(value), 0);
  });
  assert.deepEqual(ops.slice(19), ["ab12", "AB12", "aB12"].map(id => ({ ConditionCheck: {
    TableName: "stones", Key: { mapRef: { S: `beatsaver#${id}` }, sk: { S: "tombstone" } },
    ConditionExpression: "attribute_not_exists(mapRef)",
  } })));
  const maxItem = Math.max(...sizes), puts = sizes.reduce((a, b) => a + b, 0);
  assert.ok(maxItem <= 400 * 1024 && puts <= 4 * 1024 * 1024);
  console.log(`GPU SDK bytes: body=${bytes.byteLength}, largest Put item=${maxItem}, Put items=${puts}`);
});
test("CPU checks the pinned base instead of replacing it and deduplicates numeric keys", async () => {
  const calls = [];
  await publisher(async c => calls.push(c))(family(true, "123"));
  const ops = calls[0].input.TransactItems;
  assert.equal(ops.length, 20);
  assert.equal(ops.filter(o => o.Put).length, 18);
  assert.deepEqual(ops[18].ConditionCheck, { TableName: "catalog", Key: { chartKey: "chart-0" },
    ConditionExpression: "packageSha256 = :sha", ExpressionAttributeValues: { ":sha": "digest-0" } });
});
test("staged CPU checks source and base location and rejects stale metadata after a lost response", async () => {
  for (const drift of [null, "sourceVersionHash", "packageBlobKey", "variantHeuristicVersion"]) {
    const input = family(true), calls = [];
    Object.assign(input.basePin, { sourceVersionHash: "source", packageBlobKey: "base.gz" });
    input.records.forEach(row => row.variantHeuristicVersion = "1.2.11");
    const publish = publisher(async command => {
      calls.push(command.constructor.name);
      if (calls.length === 1) {
        const ops = command.input.TransactItems;
        assert.deepEqual(ops[0].Put.ExpressionAttributeValues, { ":sha": "old", ":blob": "before.gz" });
        assert.deepEqual(ops[18].ConditionCheck, { TableName: "catalog", Key: { chartKey: "chart-0" },
          ConditionExpression: "packageSha256 = :sha AND sourceVersionHash = :source AND packageBlobKey = :blob",
          ExpressionAttributeValues: { ":sha": "digest-0", ":source": "source", ":blob": "base.gz" } });
        throw new Error("lost response");
      }
      const Responses = [...input.records, input.basePin].map(row => ({ Item: { ...row } }));
      if (drift) Responses[drift === "variantHeuristicVersion" ? 0 : 18].Item[drift] = "stale";
      return { Responses: [...Responses, {}, {}] };
    });
    if (drift) await assert.rejects(publish(input), /lost response/);
    else await publish(input);
    assert.deepEqual(calls, ["TransactWriteCommand", "TransactGetCommand"]);
  }
});
test("rejects malformed, oversized or conflicting input and retrying clients before sending", async () => {
  const calls = [], send = async c => calls.push(c);
  for (const change of [
    f => f.records.pop(), f => f.previous.pop(), f => delete f.previous[2], f => delete f.basePin,
    f => f.records[0].chartKey = f.basePin.chartKey, f => f.records[2] = f.records[1],
    f => f.records[2].mapId = "ff", f => f.records[2].provider = "upload", f => delete f.records[3].packageBlobKey,
    f => f.previous[0].chartKey = "wrong", f => delete f.previous[0].packageSha256,
    f => f.records[0].extra = "é".repeat(205000), f => f.records.forEach(r => r.extra = "x".repeat(240000)),
  ]) {
    const input = family(true);
    change(input);
    await assert.rejects(publisher(send)(input));
  }
  await assert.rejects(publisher(send, 3)(family()), /maxAttempts/);
  assert.equal(calls.length, 0);
});
test("conditional cancellation cannot become success through a matching read", async () => {
  const calls = [], race = Object.assign(new Error("race"), { name: "TransactionCanceledException" });
  await assert.rejects(publisher(async c => { calls.push(c); throw race; })(family()), /race/);
  assert.equal(calls.length, 1);
});
test("lost response accepts only one complete transactional snapshot, never a second write", async () => {
  for (const cpu of [false, true]) {
    for (const mutate of [null, rows => rows[1].Item.chartKey = "other", rows => rows[1].Item.packageBlobKey = "other",
      rows => rows[18].Item.packageSha256 = "other", rows => rows[0] = {}, rows => rows.pop(),
      rows => rows[19].Item = {}, rows => rows[20].Item = {}]) {
      const input = family(cpu), calls = [];
      const publish = publisher(async c => {
        calls.push(c.constructor.name);
        if (calls.length === 1) throw new Error("connection reset");
        const targets = cpu ? [...input.records, input.basePin] : input.records;
        assert.deepEqual(c.input.TransactItems.map(o => o.Get.Key), [
          ...targets.map(({ chartKey }) => ({ chartKey })),
          ...["ab12", "AB12"].map(id => ({ mapRef: `beatsaver#${id}`, sk: "tombstone" })),
        ]);
        const Responses = [...targets.map(row => ({ Item: { ...row } })), {}, {}];
        mutate?.(Responses);
        return { Responses };
      });
      if (mutate) await assert.rejects(publish(input), /connection reset/);
      else await publish(input);
      assert.deepEqual(calls, ["TransactWriteCommand", "TransactGetCommand"]);
    }
  }
});
