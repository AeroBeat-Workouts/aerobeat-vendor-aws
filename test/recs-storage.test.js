import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync, gunzipSync } from "node:zlib";
import {
  DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand,
} from "@aws-sdk/client-s3";
import { createRecsStorage } from "../src/recs-storage.js";

const bucket = "private-test";
const snapshot = {
  schemaVersion: 1, date: "2028-03-01", builtAt: "2028-03-01T01:02:03.000Z",
  songs: { "beatsaver:abc": { provider: "beatsaver", mapId: "abc", artist: "Écho" } },
  artists: {}, genres: {},
};
const key = "recs/snapshot-2028-03-01.json.gz";
const store = (send) => createRecsStorage({ bucket, s3: { send } });
const response = (bytes) => ({ Body: { transformToByteArray: async () => new Uint8Array(bytes) } });

test("publish private gzip JSON before pruning only expired snapshot keys across pages", async () => {
  const calls = [];
  const storage = store(async (cmd) => {
    calls.push(cmd);
    if (cmd instanceof ListObjectsV2Command) {
      if (cmd.input.ContinuationToken) return { Contents: [{ Key: "recs/snapshot-2027-12-31.json.gz" }] };
      return {
        NextContinuationToken: "next", IsTruncated: true,
        Contents: [key, "recs/snapshot-2028-02-29.json.gz", "recs/snapshot-2028-03-02.json.gz",
          "recs/snapshot-2028-02-28.json.gz", "recs/snapshot-2027-02-29.json.gz",
          "recs/snapshot-2027-01-01.json.gz.bak", "other/snapshot-2027-01-01.json.gz",
          "recs/snapshot-latest.json.gz"].map((Key) => ({ Key })),
      };
    }
    if (cmd instanceof GetObjectCommand) return response(calls[0].input.Body);
    return {};
  });
  await storage.writeRecsSnapshot(snapshot);
  assert.ok(calls[0] instanceof PutObjectCommand);
  const put = calls[0].input;
  assert.equal(put.Key, key);
  assert.equal(put.ContentType, "application/json");
  assert.equal(put.ContentEncoding, "gzip");
  assert.equal(put.Tagging, "project=aerobeat");
  assert.equal(put.ACL, undefined);
  assert.deepEqual(JSON.parse(gunzipSync(put.Body).toString()), snapshot);
  const lists = calls.filter((cmd) => cmd instanceof ListObjectsV2Command);
  assert.deepEqual(lists.map(({ input }) => input.ContinuationToken), [undefined, "next"]);
  assert.ok(lists.every(({ input }) => input.Prefix === "recs/snapshot-"));
  assert.deepEqual(calls.filter((cmd) => cmd instanceof DeleteObjectCommand).map(({ input }) => input.Key),
    ["recs/snapshot-2028-02-28.json.gz", "recs/snapshot-2027-12-31.json.gz"]);
  assert.deepEqual(await storage.readRecsSnapshot(snapshot.date), snapshot);
  assert.equal(calls.at(-1).input.Key, key);
  assert.ok(calls.every(({ input }) => input.Bucket === bucket));
});

test("missing, corrupt, incompatible or misdated snapshots return null for fallback", async () => {
  const absent = store(async () => { throw Object.assign(new Error(), { name: "NoSuchKey" }); });
  assert.equal(await absent.readRecsSnapshot(snapshot.date), null);
  for (const bytes of [Buffer.from("not gzip"), gzipSync("{"), gzipSync("null"),
    gzipSync(JSON.stringify({ v: 1, date: snapshot.date, songs: [] })),
    gzipSync(JSON.stringify({ ...snapshot, date: "2028-02-29" }))]) {
    assert.equal(await store(async () => response(bytes)).readRecsSnapshot(snapshot.date), null);
  }
});

test("invalid dates and versions never publish; a failed put never prunes", async () => {
  const calls = [];
  const storage = store(async (cmd) => { calls.push(cmd); throw new Error("put failed"); });
  assert.equal(await storage.readRecsSnapshot("2027-02-29"), null);
  await assert.rejects(storage.writeRecsSnapshot({ ...snapshot, date: "2027-02-29" }), TypeError);
  for (const patch of [
    { schemaVersion: 2 }, { builtAt: undefined }, { builtAt: snapshot.date }, { builtAt: "invalid" },
    ...["songs", "artists", "genres"].flatMap((field) => [[], null, undefined, "bad"].map(
      (value) => ({ [field]: value }),
    )),
  ]) {
    const invalid = { ...snapshot, ...patch };
    const reader = store(async () => response(gzipSync(JSON.stringify(invalid))));
    assert.equal(await reader.readRecsSnapshot(snapshot.date), null);
    await assert.rejects(storage.writeRecsSnapshot(invalid), TypeError);
  }
  assert.equal(calls.length, 0);
  await assert.rejects(storage.writeRecsSnapshot(snapshot), /put failed/);
  assert.equal(calls.length, 1);
  assert.ok(calls[0] instanceof PutObjectCommand);
});
