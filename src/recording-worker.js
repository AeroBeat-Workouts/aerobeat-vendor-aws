// Private one-shot CPU worker; no polling, bucket creation or HTTP entrypoint.
import { createReadStream } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const MAX_INPUT_BYTES = 64 * 1024;
const FAILURE = "Recording worker failed.\n";
const requiredString = value => typeof value === "string" && value.trim().length > 0 && !value.includes("\0");
const identifier = value => requiredString(value) && value.length <= 256 && !/[\s/\\\x00-\x1f\x7f]/.test(value);

async function readJob(input) {
  let size = 0;
  const chunks = [];
  for await (const chunk of input) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > MAX_INPUT_BYTES) throw new Error("Invalid input");
    chunks.push(bytes);
  }
  const value = JSON.parse(Buffer.concat(chunks, size).toString("utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value) || value.schemaVersion !== 1) throw new Error("Invalid input");
  const kind = Object.hasOwn(value, "kind") ? value.kind : "finalize";
  const keys = kind === "cleanup" ? ["schemaVersion", "kind", "athleteId"] : ["schemaVersion", "kind", "athleteId", "sessionId", "deviceId"];
  if (!["cleanup", "finalize", "analyze"].includes(kind) || Object.keys(value).some(key => !keys.includes(key)) || !identifier(value.athleteId) ||
      (kind !== "cleanup" && (!identifier(value.sessionId) || !identifier(value.deviceId)))) throw new Error("Invalid input");
  return kind === "cleanup" ? { kind, athleteId: value.athleteId }
    : { kind, athleteId: value.athleteId, sessionId: value.sessionId, deviceId: value.deviceId };
}

/** Validate configuration before any AWS client/import is initialized. */
export function readRuntimeConfig(env, kind) {
  if (!requiredString(env.BUCKET)) throw new Error("Invalid configuration");
  const config = { bucket: env.BUCKET, kind };
  if (kind === "analyze" && env.AEROBEAT_RECORDING_ANALYSIS_TIMEOUT_MS !== undefined) {
    const value = env.AEROBEAT_RECORDING_ANALYSIS_TIMEOUT_MS;
    if (typeof value !== "string" || value !== value.trim() || !/^[1-9][0-9]*$/.test(value) || Number(value) > 2147483647) throw new Error("Invalid configuration");
    config.timeoutMs = Number(value);
  }
  if (env.AWS_REGION !== undefined) {
    if (!requiredString(env.AWS_REGION)) throw new Error("Invalid configuration");
    config.region = env.AWS_REGION;
  }
  if (env.AEROBEAT_RECORDING_STATE_PREFIX !== undefined) {
    if (typeof env.AEROBEAT_RECORDING_STATE_PREFIX !== "string" || env.AEROBEAT_RECORDING_STATE_PREFIX.includes("\0")) throw new Error("Invalid configuration");
    config.statePrefix = env.AEROBEAT_RECORDING_STATE_PREFIX;
  }
  if (env.AWS_ENDPOINT_URL_S3 !== undefined) {
    const url = new URL(env.AWS_ENDPOINT_URL_S3);
    if (!["http:", "https:"].includes(url.protocol) ||
        !(url.hostname === "localhost" || url.hostname === "[::1]" || /^127\.(\d{1,3}\.){2}\d{1,3}$/.test(url.hostname)) ||
        url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new Error("Invalid configuration");
    config.endpoint = url.href;
  }
  if (kind === "analyze") {
    if (!requiredString(env.AEROBEAT_RECORDING_PYTHON) || !requiredString(env.AEROBEAT_RECORDING_MODEL_PATH)) throw new Error("Analyzer unavailable");
    config.python = env.AEROBEAT_RECORDING_PYTHON;
    config.modelPath = env.AEROBEAT_RECORDING_MODEL_PATH;
  }
  return config;
}

/** Literal logical sibling imports are also the portable image's source closure. */
export async function createRuntime(config) {
  const [{ S3Client }, { createS3WorkoutRecordingStore, createS3WorkoutRecordingMedia },
    { createWorkoutRecordingProcessor }] = await Promise.all([
    import("@aws-sdk/client-s3"),
    import("./workout-recording-storage.js"),
    import("../../aerobeat-bsgen-service/src/domain/workout-recording-processor.js"),
  ]);
  let analyzer;
  if (config.kind === "analyze") {
    const { createWorkoutVideoAnalyzer } = await import("../../aerobeat-bsgen-service/src/domain/workout-video-analysis.js");
    analyzer = createWorkoutVideoAnalyzer({ python: config.python, modelPath: config.modelPath,
      ...(config.timeoutMs === undefined ? {} : { timeoutMs: config.timeoutMs }) });
  }
  const client = new S3Client({ ignoreConfiguredEndpointUrls: true,
    ...(config.region === undefined ? {} : { region: config.region }),
    ...(config.endpoint === undefined ? {} : { endpoint: config.endpoint, forcePathStyle: true }) });
  try {
    const store = createS3WorkoutRecordingStore({ bucket: config.bucket, client,
      ...(config.statePrefix === undefined ? {} : { prefix: config.statePrefix }) });
    const media = createS3WorkoutRecordingMedia({ bucket: config.bucket, client });
    const processor = createWorkoutRecordingProcessor({ store, media, analyzer,
      withLocalVideo: (key, use, { maxBytes }) => media.withLocalVideo(key, { maxBytes }, use) });
    return { process: job => processor.process(job), close: () => client.destroy() };
  } catch (error) { client.destroy(); throw error; }
}

/** Returns an exit code. Runtime injection keeps tests independent of host siblings. */
export async function main({ args = process.argv.slice(2), stdin = process.stdin, stdout = process.stdout,
  stderr = process.stderr, env = process.env, createRuntime: makeRuntime = createRuntime } = {}) {
  let runtime;
  try {
    if (args.length !== 0 && (args.length !== 2 || args[0] !== "--manifest" || !requiredString(args[1]) || args[1].startsWith("--"))) throw new Error("Invalid arguments");
    const job = await readJob(args.length ? createReadStream(args[1]) : stdin);
    const config = readRuntimeConfig(env, job.kind);
    runtime = await makeRuntime(config);
    const result = await runtime.process(job);
    const key = job.kind === "cleanup" ? "cleaned" : "processed";
    if (typeof result?.[key] !== "boolean" || (key === "cleaned" && result.cleaned !== true)) throw new Error("Invalid result");
    const output = { [key]: result[key] };
    if (result.nextCleanupAtMs !== undefined) {
      if (!Number.isSafeInteger(result.nextCleanupAtMs) || result.nextCleanupAtMs <= 0) throw new Error("Invalid result");
      output.nextCleanupAtMs = result.nextCleanupAtMs;
    }
    await runtime.close?.();
    runtime = undefined;
    stdout.write(JSON.stringify(output) + "\n");
    return 0;
  } catch {
    try { await runtime?.close?.(); } catch { /* Never expose provider diagnostics. */ }
    stderr.write(FAILURE);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main();
}
