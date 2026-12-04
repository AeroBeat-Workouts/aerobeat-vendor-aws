import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { suite, test } from "../scripts/run-tests.js";
import { main, readRuntimeConfig } from "../src/recording-worker.js";

suite("recording one-shot CLI");
const job = { schemaVersion: 1, athleteId: "private-athlete", sessionId: "private-session", deviceId: "private-device" };
const env = { BUCKET: "private-bucket", AWS_REGION: "us-east-1", AEROBEAT_RECORDING_PYTHON: "/image/python", AEROBEAT_RECORDING_MODEL_PATH: "/image/model.task" };
const failure = "Recording worker failed.\n";
const cli = fileURLToPath(new URL("../src/recording-worker.js", import.meta.url));

async function invoke({ value = job, input = JSON.stringify(value), args = [], environment = env,
  factory = async () => ({ process: async () => ({ processed: true }) }) } = {}) {
  let stdout = "", stderr = "";
  const code = await main({ args, stdin: Readable.from([input]), env: environment,
    stdout: { write: text => { stdout += text; } }, stderr: { write: text => { stderr += text; } }, createRuntime: factory });
  return { code, stdout, stderr };
}
const failed = result => assert.deepEqual(result, { code: 1, stdout: "", stderr: failure });

test("stdin finalize forwards only identifiers and strips all private result fields", async () => {
  let closed = 0;
  const result = await invoke({ factory: async config => {
    assert.deepEqual(config, { bucket: env.BUCKET, region: env.AWS_REGION, kind: "finalize", python: env.AEROBEAT_RECORDING_PYTHON, modelPath: env.AEROBEAT_RECORDING_MODEL_PATH });
    return { process: async input => {
      assert.deepEqual(input, { athleteId: job.athleteId, sessionId: job.sessionId, deviceId: job.deviceId, kind: "finalize" });
      return { processed: true, athleteId: job.athleteId, path: "/private/video", metrics: { secret: 123 } };
    }, close: () => { closed++; } };
  } });
  assert.deepEqual(result, { code: 0, stdout: '{"processed":true}\n', stderr: "" });
  assert.equal(closed, 1);
  for (const nextCleanupAtMs of [1, 1700000000000, Number.MAX_SAFE_INTEGER]) {
    const withHint = await invoke({ factory: async () => ({ process: async () => ({ processed: true, nextCleanupAtMs,
      athleteId: job.athleteId, path: "/private/video", metrics: { secret: 123 } }) }) });
    assert.deepEqual(withHint, { code: 0, stdout: JSON.stringify({ processed: true, nextCleanupAtMs }) + "\n", stderr: "" });
  }
});

test("manifest file is actually read and explicit finalize preserves false", async () => {
  const dir = await mkdtemp(join(tmpdir(), "recording-cli-test-"));
  try {
    const manifest = join(dir, "private-job.json");
    await writeFile(manifest, JSON.stringify({ ...job, kind: "finalize" }), { mode: 0o600 });
    const result = await invoke({ args: ["--manifest", manifest], input: "not stdin JSON", factory: async () => ({ process: async input => {
      assert.equal(input.sessionId, job.sessionId);
      assert.equal(input.kind, "finalize");
      return { processed: false, mediaPath: "/private/media" };
    } }) });
    assert.deepEqual(result, { code: 0, stdout: '{"processed":false}\n', stderr: "" });
    const withHint = await invoke({ args: ["--manifest", manifest], factory: async () => ({ process: async () => ({
      processed: false, nextCleanupAtMs: 1700000000000, mediaPath: "/private/media" }) }) });
    assert.deepEqual(withHint, { code: 0, stdout: '{"processed":false,"nextCleanupAtMs":1700000000000}\n', stderr: "" });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("cleanup needs no pose configuration and returns only cleaned true", async () => {
  const result = await invoke({ value: { schemaVersion: 1, kind: "cleanup", athleteId: job.athleteId }, environment: { BUCKET: env.BUCKET },
    factory: async config => {
      assert.deepEqual(config, { bucket: env.BUCKET, kind: "cleanup" });
      return { process: async input => {
        assert.deepEqual(input, { kind: "cleanup", athleteId: job.athleteId });
        return { cleaned: true, keys: ["private-key"] };
      } };
    } });
  assert.deepEqual(result, { code: 0, stdout: '{"cleaned":true}\n', stderr: "" });
  const withHint = await invoke({ value: { schemaVersion: 1, kind: "cleanup", athleteId: job.athleteId }, environment: { BUCKET: env.BUCKET },
    factory: async () => ({ process: async () => ({ cleaned: true, nextCleanupAtMs: 1700000000000, keys: ["private-key"] }) }) });
  assert.deepEqual(withHint, { code: 0, stdout: '{"cleaned":true,"nextCleanupAtMs":1700000000000}\n', stderr: "" });
});

test("strict manifest shape rejects invalid jobs before runtime construction", async () => {
  const invalid = [null, [], {}, { ...job, schemaVersion: 2 }, { ...job, schemaVersion: "1" },
    { ...job, kind: null }, { ...job, kind: "other" }, { ...job, objectKey: "private/object" },
    { ...job, mediaPath: "/private/video" }, { ...job, timeoutMs: 3600000 },
    { ...job, AEROBEAT_RECORDING_ANALYSIS_TIMEOUT_MS: "3600000" }, { ...job, samplingFps: 10 },
    { ...job, scoredHitTimesMs: [123] }, { ...job, events: [] },
    { ...job, athleteId: "" }, { ...job, athleteId: "a".repeat(257) },
    { ...job, sessionId: 123 }, { ...job, deviceId: "../video" }, { ...job, athleteId: "with\nnewline" },
    { schemaVersion: 1, athleteId: "a", sessionId: "s" },
    { ...job, kind: "cleanup" }, { schemaVersion: 1, kind: "cleanup", athleteId: "a", arbitrary: true }];
  let calls = 0;
  for (const value of invalid) failed(await invoke({ value, factory: async () => { calls++; throw new Error("must not initialize"); } }));
  assert.equal(calls, 0);
});

test("stdin and manifest enforce a 64KiB byte limit before runtime", async () => {
  let calls = 0;
  const factory = async () => { calls++; return { process: async () => ({ processed: true }) }; };
  const text = JSON.stringify(job);
  const exact = text + " ".repeat(65536 - Buffer.byteLength(text));
  assert.equal((await invoke({ input: exact, factory })).code, 0);
  failed(await invoke({ input: exact + " ", factory }));
  failed(await invoke({ input: "é".repeat(32769), factory }));
  const dir = await mkdtemp(join(tmpdir(), "recording-cli-test-"));
  try {
    const path = join(dir, "oversize.json");
    await writeFile(path, exact + " ");
    failed(await invoke({ args: ["--manifest", path], factory }));
  } finally { await rm(dir, { recursive: true, force: true }); }
  assert.equal(calls, 1);
});

test("configuration accepts only loopback HTTP(S), forwards prefix and image paths", async () => {
  for (const endpoint of ["http://127.0.0.1:19090", "http://localhost:9000", "https://[::1]:9443/"]) {
    const config = readRuntimeConfig({ ...env, AWS_ENDPOINT_URL_S3: endpoint, AEROBEAT_RECORDING_STATE_PREFIX: "owned-state/" }, "finalize");
    assert.equal(config.endpoint, new URL(endpoint).href);
    assert.equal(config.statePrefix, "owned-state/");
    assert.equal(config.python, env.AEROBEAT_RECORDING_PYTHON);
    assert.equal(config.modelPath, env.AEROBEAT_RECORDING_MODEL_PATH);
  }
  const config = readRuntimeConfig({ BUCKET: "existing" }, "cleanup");
  assert.equal(Object.hasOwn(config, "endpoint"), false);
  assert.equal(Object.hasOwn(config, "region"), false);
});

test("missing bucket/analyzer and remote endpoint fail before runtime initialization", async () => {
  let calls = 0;
  const configurations = [{ ...env, BUCKET: "" }, { ...env, AEROBEAT_RECORDING_PYTHON: undefined },
    { ...env, AEROBEAT_RECORDING_MODEL_PATH: "" },
    ...["https://s3.example.com", "http://localhost.evil.test", "http://192.168.1.2", "file:///tmp/s3", "http://user:password@localhost", "http://localhost/private", "http://localhost/?secret=1", "http://localhost/#secret", ""].map(endpoint => ({ ...env, AWS_ENDPOINT_URL_S3: endpoint }))];
  for (const environment of configurations) failed(await invoke({ environment, factory: async () => { calls++; } }));
  assert.equal(calls, 0);
});

test("trusted operator timeout accepts timer bounds and benchmark budget; omission preserves default", async () => {
  assert.equal(Object.hasOwn(readRuntimeConfig(env, "finalize"), "timeoutMs"), false);
  for (const timeoutMs of [1, 3600000, 2147483647]) {
    for (const kind of ["finalize", "cleanup"]) {
      const value = kind === "cleanup" ? { schemaVersion: 1, kind, athleteId: job.athleteId } : job;
      const environment = { ...(kind === "cleanup" ? { BUCKET: env.BUCKET } : env), AEROBEAT_RECORDING_ANALYSIS_TIMEOUT_MS: String(timeoutMs) };
      const result = await invoke({ value, environment, factory: async config => {
        assert.equal(config.timeoutMs, timeoutMs);
        if (kind === "cleanup") {
          assert.equal(Object.hasOwn(config, "python"), false);
          assert.equal(Object.hasOwn(config, "modelPath"), false);
        }
        return { process: async input => {
          assert.equal(Object.hasOwn(input, "timeoutMs"), false);
          return kind === "cleanup" ? { cleaned: true } : { processed: true };
        } };
      } });
      assert.deepEqual(result, { code: 0, stdout: JSON.stringify(kind === "cleanup" ? { cleaned: true } : { processed: true }) + "\n", stderr: "" });
    }
  }
});

test("invalid operator timeout fails before runtime even for cleanup", async () => {
  let calls = 0;
  for (const timeout of ["", "0", "-1", "+1", "01", "1.5", "1e3", "0x10", " 1", "1 ", "1\n", "NaN", "Infinity", "2147483648", "9007199254740993", "9".repeat(400), 3600000, null]) {
    for (const kind of ["finalize", "cleanup"]) {
      const value = kind === "cleanup" ? { schemaVersion: 1, kind, athleteId: job.athleteId } : job;
      failed(await invoke({ value, environment: { ...(kind === "cleanup" ? { BUCKET: env.BUCKET } : env), AEROBEAT_RECORDING_ANALYSIS_TIMEOUT_MS: timeout },
        factory: async () => { calls++; } }));
    }
  }
  assert.equal(calls, 0);
});

test("runtime/import/provider/close failures are sanitized and close owned runtime", async () => {
  let closes = 0;
  failed(await invoke({ factory: async () => { throw new Error("import /secret/model token=secret"); } }));
  failed(await invoke({ factory: async () => ({ process: async () => { throw new Error("provider private-athlete credentials"); }, close: () => { closes++; } }) }));
  failed(await invoke({ factory: async () => ({ process: async () => ({ processed: true }), close: () => { throw new Error("secret close failure"); } }) }));
  assert.equal(closes, 1);
  for (const result of [{ processed: "yes" }, {}, null]) failed(await invoke({ factory: async () => ({ process: async () => result }) }));
  for (const nextCleanupAtMs of [0, -1, 1.5, "1700000000000", null, Number.MAX_SAFE_INTEGER + 1, Infinity, -Infinity, NaN]) {
    for (const value of [job, { schemaVersion: 1, kind: "cleanup", athleteId: job.athleteId }]) {
      failed(await invoke({ value, factory: async () => ({ process: async () => ({ processed: true, cleaned: true, nextCleanupAtMs,
        athleteId: job.athleteId, mediaPath: "/private/media" }) }) }));
    }
  }
});

test("actual child CLI sanitizes unknown flags, malformed/oversize stdin, config and missing files", async () => {
  // Empty environment deliberately prevents inherited credentials or endpoint use.
  for (const { args, input, environment } of [
    { args: ["--secret-private-flag"], input: "" },
    { args: [], input: "{private malformed" },
    { args: [], input: JSON.stringify({ ...job, mediaPath: "/private/video" }) },
    { args: [], input: " ".repeat(65537) },
    { args: ["--manifest", "/nonexistent/private-recording-job.json"], input: "" },
    { args: ["--manifest"], input: "" },
    { args: [], input: JSON.stringify(job) },
    { args: [], input: JSON.stringify(job), environment: { ...env, AWS_ENDPOINT_URL_S3: "http://remote.invalid" } },
  ]) {
    const child = spawnSync(process.execPath, [cli, ...args], { input, env: environment ?? {}, encoding: "utf8", timeout: 10000 });
    assert.equal(child.error, undefined);
    assert.equal(child.status, 1);
    assert.equal(child.stdout, "");
    assert.equal(child.stderr, failure);
  }
});
