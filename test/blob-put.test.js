import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { createS3BlobStore } from "../src/index.js";

const body = new Uint8Array([0, 255, 42]);
const digest = createHash("sha256").update(body).digest();
const ref = { key: "cover", bytes: body.length, sha256: digest.toString("hex") };
const target = { Bucket: "test", Key: "assets/cover" };
const input = { ...target, Body: body, Tagging: "project=aerobeat" };
const options = { ifAbsent: true, contentType: "image/png" };

function fixture(status, checksum) {
  const calls = [];
  const client = { async send(command) {
    calls.push(command);
    if (command instanceof HeadObjectCommand) return { ChecksumSHA256: checksum };
    assert.ok(command instanceof PutObjectCommand);
    if (status) throw Object.assign(new Error("put failed"), { $metadata: { httpStatusCode: status } });
  } };
  return { calls, blobs: createS3BlobStore({ bucket: "test", prefix: "assets/", client }) };
}

test("ordinary blob put keeps its request and reference", async () => {
  const { calls, blobs } = fixture();
  assert.deepEqual(await blobs.put("cover", body), ref);
  assert.deepEqual(calls.map(c => c.input), [input]);
});

test("third arguments without explicit ifAbsent true leave uploads unchanged", async () => {
  for (const opts of [{ contentType: "image/png" }, { ifAbsent: false }, "image/ktx2"]) {
    const { calls, blobs } = fixture();
    assert.deepEqual(await blobs.put("cover", body, opts), ref);
    assert.deepEqual(calls.map(c => c.input), [input]);
  }
});

const conditionalKey = { "application/json": "stations/2026-12-25.json", "application/gzip": "song-scores/v1/abc.json.gz" };
for (const contentType of ["image/png", "image/ktx2", "application/json", "application/gzip"]) {
  test(`conditional ${contentType} put sends tagged, checksummed bytes`, async () => {
    const { calls, blobs } = fixture();
    const key = conditionalKey[contentType] ?? "cover";
    assert.deepEqual(await blobs.put(key, body, { ifAbsent: true, contentType }), { ...ref, key });
    assert.deepEqual(calls.map(c => c.input), [{ ...input, Key: `assets/${key}`, IfNoneMatch: "*", ContentType: contentType,
      ChecksumAlgorithm: "SHA256", ChecksumSHA256: digest.toString("base64") }]);
  });
}

test("412 only accepts matching SHA256 and never repeats the write", async () => {
  for (const checksum of [digest.toString("base64"), "different", undefined]) {
    const { calls, blobs } = fixture(412, checksum);
    const result = blobs.put("cover", body, options);
    if (checksum === digest.toString("base64")) assert.deepEqual(await result, ref);
    else await assert.rejects(result, /checksum mismatch/);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].input.IfNoneMatch, "*");
    assert.ok(calls[1] instanceof HeadObjectCommand);
    assert.deepEqual(calls[1].input, { ...target, ChecksumMode: "ENABLED" });
  }
});

test("other failures and ordinary 412s propagate without retry", async () => {
  for (const [status, opts] of [[409, options], [412, undefined]]) {
    const { calls, blobs } = fixture(status);
    await assert.rejects(blobs.put("cover", body, opts), /put failed/);
    assert.equal(calls.length, 1);
  }
});

test("invalid conditional content type never writes", async () => {
  const { calls, blobs } = fixture();
  await assert.rejects(blobs.put("cover", body, { ifAbsent: true, contentType: "image/jpeg" }), TypeError);
  // he4qe: gzip is create-only only for score files, never an arbitrary key.
  await assert.rejects(blobs.put("cover", body, { ifAbsent: true, contentType: "application/gzip" }), TypeError);
  assert.equal(calls.length, 0);
});
