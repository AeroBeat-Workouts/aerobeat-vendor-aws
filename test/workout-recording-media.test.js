import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, readdir, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Readable } from "node:stream";
import * as S3 from "@aws-sdk/client-s3";
import { suite, test } from "../scripts/run-tests.js";
import { createS3WorkoutRecordingMedia } from "../src/workout-recording-storage.js";

const exec = promisify(execFile);
const prefix = "workout-recordings/session/device/", key = prefix + "video", mimeType = "video/webm";
async function fixture(audio, fn, live = false) {
  const dir = await mkdtemp(join(tmpdir(), "recording-media-test-"));
  try {
    const file = join(dir, "source.webm");
    await exec("ffmpeg", ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=blue:s=64x64:r=10", ...(audio ? ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000"] : []), "-t", "0.8", "-c:v", "libvpx", "-threads", "1", ...(audio ? ["-c:a", "libopus"] : ["-an"]), ...(live ? ["-live", "1"] : []), file], { timeout: 10000, maxBuffer: 100000 });
    const bytes = await readFile(file);
    // Arbitrary byte fragments, not individually decodable containers.
    const chunks = [bytes.subarray(0, 17), bytes.subarray(17, 113), bytes.subarray(113)];
    const keys = chunks.map((_, index) => prefix + index);
    const objects = new Map(keys.map((k, index) => [k, chunks[index]])), commands = [];
    const client = { async send(command) {
      commands.push(command);
      if (command instanceof S3.GetObjectCommand) {
        if (!objects.has(command.input.Key)) throw new Error("missing object");
        const body = objects.get(command.input.Key);
        return { Body: Readable.from([body.subarray(0, 7), body.subarray(7)]) };
      }
      if (command instanceof S3.PutObjectCommand) {
        assert.ok(command.input.Body instanceof Readable, "final upload must be a stream");
        const received = [];
        for await (const part of command.input.Body) received.push(part);
        const result = Buffer.concat(received);
        assert.equal(command.input.ContentLength, result.length);
        assert.equal(command.input.ContentType, mimeType);
        objects.set(command.input.Key, result); return {};
      }
      if (command instanceof S3.DeleteObjectCommand) { objects.delete(command.input.Key); return {}; }
      throw new Error("unexpected command");
    } };
    const media = createS3WorkoutRecordingMedia({ bucket: "private-test", client, scratchRoot: dir });
    await fn({ dir, bytes, keys, objects, commands, client, media, args: { keys, key, mimeType, maxBytes: 3 * 1024 ** 3, maxDurationMs: 2000 } });
    assert.deepEqual((await readdir(dir)).sort(), ["source.webm"], "scratch must always be removed");
  } finally { await rm(dir, { recursive: true, force: true }); }
}

suite("Private S3 recording media");
test("signs exact PUT length/type and final-only GET for 300 seconds", async () => {
  const signed = [], client = { send() { throw new Error("no network"); } };
  const media = createS3WorkoutRecordingMedia({ bucket: "private-test", client, now: () => 1000,
    signer: async (c, command, options) => { assert.equal(c, client); signed.push({ command, options }); return "signed"; } });
  assert.deepEqual(await media.presignPut(prefix + "0", 123, "video/webm;codecs=vp8"), { uploadUrl: "signed", expiresAt: 301000 });
  assert.ok(signed[0].command instanceof S3.PutObjectCommand);
  assert.deepEqual(signed[0].command.input, { Bucket: "private-test", Key: prefix + "0", ContentLength: 123, ContentType: "video/webm;codecs=vp8" });
  assert.equal(signed[0].options.expiresIn, 300);
  assert.deepEqual([...signed[0].options.signableHeaders], ["content-length", "content-type"]);
  assert.deepEqual(await media.presignGet(key, mimeType), { url: "signed", expiresAt: 301000 });
  assert.ok(signed[1].command instanceof S3.GetObjectCommand);
  assert.deepEqual(signed[1].command.input, { Bucket: "private-test", Key: key, ResponseContentType: mimeType });
  assert.equal(signed[1].options.expiresIn, 300);
  await assert.rejects(media.presignPut(key, 123, mimeType), /key/);
  await assert.rejects(media.presignPut(prefix + "other", 123, mimeType), /key/);
  await assert.rejects(media.presignPut(prefix + "0", 0, mimeType), /Positive/);
  await assert.rejects(media.presignGet(prefix + "0", mimeType), /key/);
  assert.deepEqual(await media.presignGet(prefix + "0", mimeType, { sourceChunk: true }), { url: "signed", expiresAt: 301000 });
  assert.deepEqual(signed[2].command.input, { Bucket: "private-test", Key: prefix + "0", ResponseContentType: mimeType });
  assert.equal(signed[2].options.expiresIn, 300);
  await assert.rejects(media.presignGet(key, mimeType, { sourceChunk: true }), /key/);
});
for (const live of [false, true]) test(`assembles ordered fragments byte-identically with real ffprobe (${live ? "live WebM" : "header duration"})`, async () => {
  await fixture(false, async ({ media, args, bytes, keys, objects, commands }) => {
    const result = await media.assemble(args);
    assert.equal(result.byteSize, bytes.length);
    assert.ok(result.durationMs >= 700 && result.durationMs <= 1000, String(result.durationMs));
    assert.deepEqual(objects.get(key), bytes);
    assert.deepEqual(commands.filter(c => c instanceof S3.GetObjectCommand).map(c => c.input.Key), keys);
  }, live);
});
test("rejects audio and never uploads an invalid container", async () => {
  await fixture(true, async ({ media, args, commands }) => {
    await assert.rejects(media.assemble(args), /no audio/);
    assert.equal(commands.some(c => c instanceof S3.PutObjectCommand), false);
  });
});
test("requires explicit safe byte bound and enforces streamed bytes and duration", async () => {
  await fixture(false, async ({ media, args, bytes, commands }) => {
    for (const maxBytes of [undefined, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) await assert.rejects(media.assemble({ ...args, maxBytes }), /Positive/);
    await assert.rejects(media.assemble({ ...args, maxBytes: bytes.length - 1 }), /maxBytes/);
    await assert.rejects(media.assemble({ ...args, maxDurationMs: 100 }), /maxDurationMs/);
    assert.equal(commands.some(c => c instanceof S3.PutObjectCommand), false);
  });
});
test("cleans scratch after S3 read, upload and probe failures", async () => {
  await fixture(false, async ({ args, dir, client }) => {
    for (const operation of [S3.GetObjectCommand, S3.PutObjectCommand]) {
      const media = createS3WorkoutRecordingMedia({ bucket: "private-test", scratchRoot: dir, client: { send(command) { if (command instanceof operation) throw new Error("provider failure"); return client.send(command); } } });
      await assert.rejects(media.assemble(args), /provider failure/);
      assert.deepEqual(await readdir(dir), ["source.webm"]);
    }
    const missingProbe = createS3WorkoutRecordingMedia({ bucket: "private-test", client, scratchRoot: dir, ffprobe: join(dir, "not-installed") });
    await assert.rejects(missingProbe.assemble(args), /ENOENT/);
    const boundedProbe = createS3WorkoutRecordingMedia({ bucket: "private-test", client, scratchRoot: dir, ffprobeMaxOutputBytes: 1 });
    await assert.rejects(boundedProbe.assemble(args), /output limit/);
  });
});
test("withLocalVideo provides owned final path and removes it after success or callback failure", async () => {
  await fixture(false, async ({ media, objects, bytes }) => {
    objects.set(key, bytes); let path;
    assert.equal(await media.withLocalVideo(key, { maxBytes: bytes.length }, async file => { path = file; assert.deepEqual(await readFile(file), bytes); return 42; }), 42);
    await assert.rejects(access(path), /ENOENT/);
    await assert.rejects(media.withLocalVideo(key, { maxBytes: bytes.length }, async file => { path = file; throw new Error("analysis failed"); }), /analysis failed/);
    await assert.rejects(access(path), /ENOENT/);
    await assert.rejects(media.withLocalVideo(key, { maxBytes: bytes.length - 1 }, async () => assert.fail("oversize callback")), /maxBytes/);
  });
});
test("revoke/delete await actual unversioned DeleteObject and propagate failures", async () => {
  let release, command;
  const media = createS3WorkoutRecordingMedia({ bucket: "private-test", client: { async send(c) { command = c; await new Promise(resolve => { release = resolve; }); } } });
  let settled = false;
  const pending = media.revoke(key).then(() => { settled = true; });
  await Promise.resolve(); assert.equal(settled, false);
  assert.ok(command instanceof S3.DeleteObjectCommand);
  assert.deepEqual(command.input, { Bucket: "private-test", Key: key });
  release(); await pending; assert.equal(settled, true);
  const broken = createS3WorkoutRecordingMedia({ bucket: "private-test", client: { async send() { throw new Error("delete unavailable"); } } });
  await assert.rejects(broken.delete(key), /delete unavailable/);
  await assert.rejects(broken.revoke(prefix + "0"), /delete unavailable/);
});
