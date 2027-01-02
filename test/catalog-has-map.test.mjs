import assert from "node:assert/strict";
import test from "node:test";
import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import { createDynamoCatalogStore } from "../src/index.js";

function fixture(...responses) {
  const keys = [];
  const catalog = createDynamoCatalogStore({ table: "synthetic", doc: {
    async send(command) {
      assert.ok(command instanceof QueryCommand);
      const key = command.input.ExpressionAttributeValues[":m"];
      keys.push(key);
      assert.deepEqual(command.input, {
        TableName: "synthetic", IndexName: "byMap", KeyConditionExpression: "mapRef = :m",
        ExpressionAttributeValues: { ":m": key }, Limit: 1, ProjectionExpression: "chartKey",
      });
      assert.ok(responses.length, "unexpected extra probe");
      const response = responses.shift();
      if (response instanceof Error) throw response;
      return response;
    },
  } });
  return { catalog, keys };
}

const hit = { Items: [{ chartKey: "first" }], LastEvaluatedKey: { chartKey: "first" } };
const miss = { Items: [] };

test("canonical BeatSaver hit stops after one bounded query even with more charts", async () => {
  for (const id of ["ab12", "AB12", "aB12"]) {
    const { catalog, keys } = fixture(hit);
    assert.equal(await catalog.hasMap("beatsaver", id), true);
    assert.deepEqual(keys, ["beatsaver#ab12"]);
  }
});

test("only a miss probes the uppercase legacy key, then stops on hit or miss", async () => {
  for (const [response, expected] of [[hit, true], [{}, false]]) {
    const { catalog, keys } = fixture(miss, response);
    assert.equal(await catalog.hasMap("beatsaver", "aB12"), expected);
    assert.deepEqual(keys, ["beatsaver#ab12", "beatsaver#AB12"]);
  }
});

test("numeric IDs, non-hex legacy IDs and private providers get one exact probe", async () => {
  for (const [provider, id] of [["beatsaver", "123"], ["beatsaver", "NotHex"], ["youtube", "aB12"], ["upload", "ab12"]]) {
    const { catalog, keys } = fixture(miss);
    assert.equal(await catalog.hasMap(provider, id), false);
    assert.deepEqual(keys, [`${provider}#${id}`]);
  }
});

test("a failed query is not a miss or a reason to retry", async () => {
  const failure = new Error("synthetic failure");
  for (const responses of [[failure], [miss, failure]]) {
    const { catalog, keys } = fixture(...responses);
    await assert.rejects(catalog.hasMap("beatsaver", "ab12"), error => error === failure);
    assert.equal(keys.length, responses.length);
  }
});
