// Source-only S3 recording adapters. No Lambda composition or runtime dispatch.
import * as S3 from "@aws-sdk/client-s3";

import { createHash as recordingSnapshotHash } from "node:crypto";

const emptyRecordingSnapshot = () => ({ sessions: {}, slots: [], requests: {}, cleanup: [] });
const snapshotRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
function validateRecordingSnapshot(value) {
  if (!snapshotRecord(value) || !snapshotRecord(value.sessions) || !snapshotRecord(value.requests) ||
      !Array.isArray(value.slots) || !value.slots.every(id => typeof id === "string") ||
      !Array.isArray(value.cleanup) || !value.cleanup.every(key => typeof key === "string")) {
    throw new Error("Invalid recording snapshot");
  }
  return value;
}
async function recordingSnapshotBytes(body, maximum) {
  if (typeof body === "string" || body instanceof Uint8Array) {
    const bytes = Buffer.from(body);
    if (bytes.length > maximum) throw new Error("Recording snapshot exceeds byte limit");
    return bytes;
  }
  if (!body || typeof body[Symbol.asyncIterator] !== "function") throw new Error("Recording snapshot body is unavailable");
  let size = 0; const chunks = [];
  try {
    for await (const chunk of body) {
      const bytes = Buffer.from(chunk); size += bytes.length;
      if (size > maximum) throw new Error("Recording snapshot exceeds byte limit");
      chunks.push(bytes);
    }
    return Buffer.concat(chunks, size);
  } catch (error) { body.destroy?.(); throw error; }
}

/** Conditional whole-athlete snapshot. callback may run more than once: it MUST
 * only transform the supplied state, with deterministic IDs/time captured outside.
 * Do not delete/revoke/assemble media, dispatch work or send messages in callback.
 */
export function createS3WorkoutRecordingStore({ bucket, client, prefix = "workout-recording-state/", maxAttempts = 5, maxSnapshotBytes = 16 * 1024 ** 2 } = {}) {
  if (typeof bucket !== "string" || !bucket || typeof client?.send !== "function" || typeof prefix !== "string" ||
      !Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 100 ||
      !Number.isSafeInteger(maxSnapshotBytes) || maxSnapshotBytes < 1) throw new Error("Invalid recording snapshot configuration");
  const base = prefix ? prefix.replace(/\/+$/, "") + "/" : "";
  function keyFor(athleteId) {
    if (typeof athleteId !== "string" || !athleteId) throw new Error("Athlete ID required");
    return `${base}${recordingSnapshotHash("sha256").update(athleteId).digest("hex")}.json`;
  }
  async function load(Key) {
    let object;
    try { object = await client.send(new S3.GetObjectCommand({ Bucket: bucket, Key })); }
    catch (error) {
      if (error?.name === "NoSuchKey" || (error?.name === "NotFound" && error?.$metadata?.httpStatusCode === 404)) return { state: emptyRecordingSnapshot(), etag: null };
      throw error;
    }
    if (typeof object.ETag !== "string" || !object.ETag) { object.Body?.destroy?.(); throw new Error("Recording snapshot ETag unavailable"); }
    if (object.ContentLength > maxSnapshotBytes) { object.Body?.destroy?.(); throw new Error("Recording snapshot exceeds byte limit"); }
    const bytes = await recordingSnapshotBytes(object.Body, maxSnapshotBytes);
    const state = validateRecordingSnapshot(JSON.parse(bytes.toString("utf8")));
    return { state, etag: object.ETag };
  }
  return {
    async read(athleteId) { return (await load(keyFor(athleteId))).state; },
    async transact(athleteId, callback) {
      if (typeof callback !== "function") throw new Error("Recording state callback required");
      const Key = keyFor(athleteId);
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const previous = await load(Key), state = structuredClone(previous.state);
        const result = await callback(state);
        validateRecordingSnapshot(state);
        const bytes = Buffer.from(JSON.stringify(state));
        if (bytes.length > maxSnapshotBytes) throw new Error("Recording snapshot exceeds byte limit");
        try {
          await client.send(new S3.PutObjectCommand({ Bucket: bucket, Key, Body: bytes, ContentLength: bytes.length,
            ContentType: "application/json", CacheControl: "no-store",
            ...(previous.etag === null ? { IfNoneMatch: "*" } : { IfMatch: previous.etag }) }));
          return result;
        } catch (error) {
          if (![409, 412].includes(error?.$metadata?.httpStatusCode) && !["PreconditionFailed", "ConditionalRequestConflict"].includes(error?.name)) throw error;
        }
      }
      const error = new Error("Recording snapshot changed during every bounded commit attempt");
      error.name = "RecordingSnapshotConflictError"; error.code = "input_stale"; error.retryable = true; throw error;
    }
  };
}

// MEDIA_IMPLEMENTATION
import { mkdtemp as mediaMkdtemp, rm as mediaRm } from "node:fs/promises";
import { createReadStream as mediaReadStream, createWriteStream as mediaWriteStream } from "node:fs";
import { tmpdir as mediaTmpdir } from "node:os";
import { join as mediaJoin } from "node:path";
import { pipeline as mediaPipeline } from "node:stream/promises";
import { spawn as mediaSpawn } from "node:child_process";

const mediaChunkKey = /^workout-recordings\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/(0|[1-9][0-9]*)$/;
const mediaVideoKey = /^workout-recordings\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/video$/;
function mediaRequireKey(key, pattern) {
  if (typeof key !== "string" || !pattern.test(key)) throw new Error("Invalid recording object key");
}
function mediaPositiveBytes(value) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error("Positive safe maxBytes/byte length required");
}
function mediaRequireMime(value) {
  if (typeof value !== "string" || !/^video\/(webm|mp4)(;codecs=[a-zA-Z0-9., -]+)?$/.test(value)) throw new Error("Invalid recording MIME type");
}

// Live WebM normally has no header duration; use packet end timestamps as well.
// Parse bounded ffprobe output incrementally instead of collecting all packets.
function mediaProbe(path, executable, timeoutMs, maxOutputBytes) {
  return new Promise((resolve, reject) => {
    const child = mediaSpawn(executable, ["-v", "error", "-show_entries", "stream=codec_type:format=duration:packet=pts_time,duration_time", "-of", "compact=p=1:nk=0", path], { stdio: ["ignore", "pipe", "pipe"] });
    let video = false, audio = false, duration = 0, packetEnd = 0, outputBytes = 0, pending = "", failure;
    const stop = (error) => { failure ??= error; child.kill("SIGKILL"); };
    const timer = setTimeout(() => stop(new Error("ffprobe timeout")), timeoutMs);
    const line = (text) => {
      const [type, ...fields] = text.split("|");
      const values = Object.fromEntries(fields.map((field) => { const at = field.indexOf("="); return [field.slice(0, at), field.slice(at + 1)]; }));
      if (type === "stream") { video ||= values.codec_type === "video"; audio ||= values.codec_type === "audio"; }
      if (type === "format" && Number.isFinite(Number(values.duration))) duration = Number(values.duration);
      if (type === "packet") {
        const start = Number(values.pts_time), span = Number(values.duration_time);
        if (Number.isFinite(start)) packetEnd = Math.max(packetEnd, start + (Number.isFinite(span) && span > 0 ? span : 0));
      }
    };
    const account = (data) => {
      outputBytes += data.length;
      if (outputBytes > maxOutputBytes) { stop(new Error("ffprobe output limit exceeded")); return false; }
      return !failure;
    };
    child.stderr.on("data", account);
    child.stdout.on("data", (data) => {
      if (!account(data)) return;
      pending += data.toString("utf8");
      let end;
      while ((end = pending.indexOf("\n")) >= 0) { line(pending.slice(0, end)); pending = pending.slice(end + 1); }
      if (pending.length > 65536) stop(new Error("ffprobe line limit exceeded"));
    });
    child.on("error", (error) => { failure ??= error; });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (failure) return reject(failure);
      if (code !== 0) return reject(new Error("ffprobe failed"));
      if (pending) line(pending);
      const durationMs = Math.ceil(Math.max(duration, packetEnd) * 1000);
      if (!video || audio || !Number.isSafeInteger(durationMs) || durationMs <= 0) return reject(new Error("Recording must contain video, no audio, and a valid duration"));
      resolve(durationMs);
    });
  });
}

/** Worker-only media operations, not an HTTP upload/assembly endpoint.
 * revoke/delete remove the current S3 object (no VersionId). Await both methods.
 * Issued chunk PUT URLs cannot be recalled: delete orphan chunks again after their
 * 300-second expiry. Lifecycle/retained-version erasure is deployment policy.
 */
export function createS3WorkoutRecordingMedia({ bucket, client = new S3.S3Client({}), signer,
  now = Date.now, scratchRoot = mediaTmpdir(), ffprobe = "ffprobe",
  ffprobeTimeoutMs = 120000, ffprobeMaxOutputBytes = 64 * 1024 ** 2 } = {}) {
  if (typeof bucket !== "string" || !bucket || typeof client?.send !== "function") throw new Error("Recording bucket/client required");
  mediaPositiveBytes(ffprobeTimeoutMs); mediaPositiveBytes(ffprobeMaxOutputBytes);
  const sign = async (command, extra = {}) => {
    const signUrl = signer ?? (await import("@aws-sdk/s3-request-presigner")).getSignedUrl;
    return signUrl(client, command, { expiresIn: 300, ...extra });
  };
  async function download(keys, path, maxBytes) {
    let byteSize = 0;
    async function* bodies() {
      for (const Key of keys) {
        const { Body } = await client.send(new S3.GetObjectCommand({ Bucket: bucket, Key }));
        if (!Body || typeof Body[Symbol.asyncIterator] !== "function") throw new Error("Missing streaming S3 body");
        for await (const part of Body) {
          const bytes = Buffer.isBuffer(part) ? part : Buffer.from(part);
          if (bytes.length > maxBytes - byteSize) throw new Error("Recording exceeds maxBytes");
          byteSize += bytes.length;
          yield bytes;
        }
      }
    }
    await mediaPipeline(bodies(), mediaWriteStream(path, { flags: "wx", mode: 0o600 }));
    if (!byteSize) throw new Error("Empty recording");
    return byteSize;
  }
  async function scratch(callback) {
    const dir = await mediaMkdtemp(mediaJoin(scratchRoot, "workout-recording-"));
    try { return await callback(mediaJoin(dir, "video")); }
    finally { await mediaRm(dir, { recursive: true, force: true }); }
  }
  const remove = async (key) => {
    if (typeof key !== "string" || (!mediaChunkKey.test(key) && !mediaVideoKey.test(key))) throw new Error("Invalid recording object key");
    await client.send(new S3.DeleteObjectCommand({ Bucket: bucket, Key: key }));
  };
  return {
    async presignPut(key, bytes, mimeType) {
      mediaRequireKey(key, mediaChunkKey); mediaPositiveBytes(bytes); mediaRequireMime(mimeType);
      const expiresAt = now() + 300000;
      const uploadUrl = await sign(new S3.PutObjectCommand({ Bucket: bucket, Key: key, ContentLength: bytes, ContentType: mimeType }), { signableHeaders: new Set(["content-length", "content-type"]) });
      return { uploadUrl, expiresAt };
    },
    async has(key) {
      if (!mediaChunkKey.test(key) && !mediaVideoKey.test(key)) throw new Error("Invalid recording object key");
      try { await client.send(new S3.HeadObjectCommand({ Bucket: bucket, Key: key })); return true; }
      catch (error) {
        if (error?.name === "NotFound" || error?.name === "NoSuchKey" || error?.$metadata?.httpStatusCode === 404) return false;
        throw error;
      }
    },
    async presignGet(key, mimeType, { sourceChunk = false } = {}) {
      // Playback stays final-only. Only owner-bound account export requests chunks.
      mediaRequireKey(key, sourceChunk ? mediaChunkKey : mediaVideoKey); mediaRequireMime(mimeType);
      const expiresAt = now() + 300000;
      const url = await sign(new S3.GetObjectCommand({ Bucket: bucket, Key: key, ResponseContentType: mimeType }));
      return { url, expiresAt };
    },
    revoke: remove,
    delete: remove,
    async assemble({ keys, key, mimeType, maxBytes, maxDurationMs }) {
      mediaRequireKey(key, mediaVideoKey); mediaPositiveBytes(maxBytes); mediaRequireMime(mimeType);
      if (!Number.isSafeInteger(maxDurationMs) || maxDurationMs <= 0) throw new Error("Positive safe maxDurationMs required");
      if (!Array.isArray(keys) || !keys.length) throw new Error("Ordered recording chunks required");
      for (const chunk of keys) {
        mediaRequireKey(chunk, mediaChunkKey);
        if (chunk.slice(0, chunk.lastIndexOf("/")) !== key.slice(0, key.lastIndexOf("/"))) throw new Error("Recording chunk belongs to another device");
      }
      return scratch(async (path) => {
        const byteSize = await download(keys, path, maxBytes);
        const durationMs = await mediaProbe(path, ffprobe, ffprobeTimeoutMs, ffprobeMaxOutputBytes);
        if (durationMs > maxDurationMs) throw new Error("Recording exceeds maxDurationMs");
        const body = mediaReadStream(path);
        try { await client.send(new S3.PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentLength: byteSize, ContentType: mimeType })); }
        finally { body.destroy(); }
        return { byteSize, durationMs };
      });
    },
    async withLocalVideo(key, { maxBytes }, callback) {
      mediaRequireKey(key, mediaVideoKey); mediaPositiveBytes(maxBytes);
      return scratch(async (path) => { await download([key], path, maxBytes); return callback(path); });
    },
  };
}
