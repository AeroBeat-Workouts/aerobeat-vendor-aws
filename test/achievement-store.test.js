// @ts-check
import assert from "node:assert/strict";
import { suite, test } from "../scripts/run-tests.js";
import { createDynamoSocialStore } from "../src/index.js";

suite("Achievement first-write-wins Dynamo adapter");
test("conditional insert is account scoped and retries preserve the first date", async () => {
  const saved = new Map(), commands = [];
  const doc = { async send(cmd) {
    const input = cmd.input; commands.push(input);
    const key = `${input.Item.pk}/${input.Item.sk}`;
    if (saved.has(key)) throw Object.assign(new Error("duplicate"), { name: "ConditionalCheckFailedException" });
    saved.set(key, input.Item); return {};
  } };
  const store = createDynamoSocialStore({ table: "synthetic-social", doc: /** @type {any} */ (doc) });
  assert.equal(await store.putIfAbsent("achievements#a", "completion#same", { at: "2026-12-18T00:00:00.000Z" }), true);
  assert.equal(await store.putIfAbsent("achievements#a", "completion#same", { at: "2026-12-27T00:00:00.000Z" }), false);
  assert.equal(await store.putIfAbsent("achievements#b", "completion#same", { at: "2026-12-27T00:00:00.000Z" }), true);
  assert.equal(saved.get("achievements#a/completion#same").d.at, "2026-12-18T00:00:00.000Z");
  assert.ok(commands.every((c) => c.TableName === "synthetic-social" && c.ConditionExpression === "attribute_not_exists(pk)"));
});
test("nonconditional provider failures propagate rather than claiming duplicate success", async () => {
  const store = createDynamoSocialStore({ table: "synthetic-social", doc: /** @type {any} */ ({ send: async () => { throw new Error("offline"); } }) });
  await assert.rejects(store.putIfAbsent("achievements#a", "completion#x", {}), /offline/);
});
