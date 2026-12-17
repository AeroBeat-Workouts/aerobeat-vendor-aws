import assert from "node:assert/strict";
import { QueryCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { suite, test } from "../scripts/run-tests.js";
import { createDynamoSocialStore } from "../src/index.js";

suite("Global leaderboard Dynamo adapter");
const board = "global#daily#flow", epoch = "b3476215-7597-4a9a-85ad-3ba5358f2514";
const cancel = (...codes) => Object.assign(new Error("cancelled"), {
  name: "TransactionCanceledException", CancellationReasons: codes.map(Code => ({ Code })),
});
const store = send => createDynamoSocialStore({ table: "social", doc: { send } });

test("conditional puts spend each finish once across boards and epochs, even on ties and losses", async () => {
  const rows = new Map(), key = item => JSON.stringify([item.pk, item.sk]);
  const social = store(async cmd => {
    if (cmd instanceof QueryCommand) {
      const { ":p": pk, ":s": prefix } = cmd.input.ExpressionAttributeValues;
      return { Items: [...rows.values()].filter(i => i.pk === pk && i.sk.startsWith(prefix)) };
    }
    assert.ok(cmd instanceof TransactWriteCommand);
    const [finish, best] = cmd.input.TransactItems.map(i => i.Put);
    assert.equal(finish.TableName, "social");
    assert.equal(finish.ConditionExpression, "attribute_not_exists(pk)");
    if (rows.has(key(finish.Item))) throw cancel("ConditionalCheckFailed", "None");
    if (best) {
      assert.equal(best.TableName, "social");
      assert.equal(best.ConditionExpression, "attribute_not_exists(pk) OR d.#points < :points");
      assert.deepEqual(best.ExpressionAttributeNames, { "#points": "points" });
      assert.equal(best.ExpressionAttributeValues[":points"], best.Item.d.points);
      if (rows.get(key(best.Item))?.d.points >= best.Item.d.points) throw cancel("None", "ConditionalCheckFailed");
      rows.set(key(best.Item), best.Item);
    }
    rows.set(key(finish.Item), finish.Item);
    return {};
  });
  assert.equal(await social.recordGlobal(board, "a", "one", 10, epoch), true);
  assert.equal(await social.recordGlobal(board, "a", "two", 20, epoch), true);
  for (const score of [15, 20]) {
    const id = `run-${score}`;
    assert.equal(await social.recordGlobal(board, "a", id, score, epoch), false);
    assert.equal(await social.recordGlobal("other", "a", id, 99, "new"), false);
  }
  assert.equal(await social.recordGlobal(board, "a", "one", 100, epoch), false);
  assert.equal(await social.recordGlobal(board, "a", "three", 1, "new"), true);
  assert.equal(await social.recordGlobal(board, "b", "one", 5, epoch), true);
  assert.deepEqual(await social.query(board, "best#"), [
    { sk: `best#a#${epoch}`, athleteId: "a", points: 20, epoch },
    { sk: "best#a#new", athleteId: "a", points: 1, epoch: "new" },
    { sk: `best#b#${epoch}`, athleteId: "b", points: 5, epoch },
  ]);
});

test("a competing higher score and concurrent replay cannot replace the winner", async () => {
  const errors = [cancel("None", "TransactionConflict"), cancel("None", "ConditionalCheckFailed"),
    cancel("TransactionConflict"), cancel("ConditionalCheckFailed")];
  const sizes = [];
  const social = store(async cmd => { sizes.push(cmd.input.TransactItems.length); throw errors.shift(); });
  assert.equal(await social.recordGlobal(board, "a", "run", 12, epoch), false);
  assert.deepEqual(sizes, [2, 2, 1, 1]);
});

test("unexpected provider failures propagate", async () => {
  for (const error of [new Error("offline"), cancel("ValidationError", "None")]) {
    const social = store(async () => { throw error; });
    await assert.rejects(social.recordGlobal(board, "a", "run", 12, epoch), error);
  }
});
