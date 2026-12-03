// @ts-check
// GPU worker on AWS: drain the generation queue, then turn the instance off.
//
// Started by the API when it queues new work and no worker is running. Runs on an
// EC2 GPU instance (g6.xlarge) launched with InstanceInitiatedShutdownBehavior=terminate,
// so `shutdown` ends billing. Exits after IDLE_MINUTES with an empty queue.
//
// Environment: BUCKET, TABLE_PREFIX, BSGEN_ROOT, PYTHON, VENDOR_REPO, IDLE_MINUTES,
// STABLE_VERSION, STABLE_WEIGHTS, CONVERTER_VERSION, MIN_PRIORITY (AWS: 1, skips backfill). Region and credentials come from
// the instance role.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createAwsStores } from "./index.js";
import { createPipeline } from "../../aerobeat-bsgen-service/src/pipeline/generate.js";
import { createBeatSaverProvider } from "../../aerobeat-bsgen-service/src/providers/beatsaver.js";
import { createLocalComputeRunner } from "../../aerobeat-bsgen-service/src/local/compute-runner.js";
import { createAeroBeatGate } from "../../aerobeat-bsgen-service/src/pipeline/beatsaver-gate.js";
import { createRelayYouTubeProvider } from "./youtube-relay.js";
import { createLibraryUploadProvider } from "../../aerobeat-bsgen-service/src/providers/library-upload.js";
import { converterSourceHash } from "../../aerobeat-bsgen-service/src/pipeline/convert.js";

const run = promisify(execFile);
const env = process.env;
const prefix = env.TABLE_PREFIX ?? "aerobeat-";
const idleMs = Number(env.IDLE_MINUTES ?? 10) * 60_000;
// Presence matters: JOB_IDS="" must never fall back to the public queue.
const jobIds = env.JOB_IDS === undefined ? undefined : env.JOB_IDS.split(",").map((id) => id.trim()).filter(Boolean);
const log = (/** @type {string} */ m) => console.log(`${new Date().toISOString()} ${m}`);

const stores = await createAwsStores({
  bucket: String(env.BUCKET),
  tables: { catalog: `${prefix}catalog`, queue: `${prefix}queue`, takedowns: `${prefix}takedowns` },
  ensure: false,
});
const compute = createLocalComputeRunner({ bsgenRoot: String(env.BSGEN_ROOT), python: String(env.PYTHON), device: "cuda" });
const weights = await compute.weightsHash();
if (env.STABLE_WEIGHTS && weights !== env.STABLE_WEIGHTS) {
  // Refuse rather than store charts under the wrong cache identity.
  log(`weights mismatch: have ${weights.slice(0, 12)}, API expects ${String(env.STABLE_WEIGHTS).slice(0, 12)}`);
  await shutdown(1);
}

// The API keys the cache on CONVERTER_VERSION; charts made with different converter
// code would be stored where the API never looks.
const converterVersion = await converterSourceHash(new URL("../../aerobeat-web-content-authoring/", import.meta.url).pathname);
// Store under the API's pinned identity so the API finds the charts; a source drift is logged.
if (env.CONVERTER_VERSION && converterVersion !== env.CONVERTER_VERSION) log(`converter source ${converterVersion} differs from pinned ${env.CONVERTER_VERSION}; using the pinned identity`);

const pipeline = createPipeline({
  ...stores,
  sharedSongAudio: env.SHARED_SONG_AUDIO === "true",
  compute,
  providers: { beatsaver: createBeatSaverProvider(), youtube: createRelayYouTubeProvider({ blobs: stores.blobs }), upload: createLibraryUploadProvider({ blobs: stores.blobs }) },
  gate: createAeroBeatGate({ vendorRepoPath: String(env.VENDOR_REPO) }),
  workDir: "/tmp/aerobeat-work",
  converter: { converterVersion: String(env.CONVERTER_VERSION ?? converterVersion), profileHash: "default" },
  versions: { stable: { version: String(env.STABLE_VERSION), weightsHash: weights }, preview: null, legacy: null },
});

log(`worker up; weights ${weights.slice(0, 12)}; idle limit ${idleMs / 60000} min`);
let idleSince = Date.now();
for (;;) {
  const out = await pipeline.processNext({ leaseMs: 15 * 60_000, ...(env.MIN_PRIORITY ? { minPriority: Number(env.MIN_PRIORITY) } : {}), ...(jobIds !== undefined ? { jobIds } : {}) }).catch((e) => ({ jobId: "?", ok: false, code: String(e?.message ?? e) }));
  if (out) {
    log(out.ok ? `done ${out.jobId}` : `failed ${out.jobId} ${out.code}`);
    idleSince = Date.now();
    continue;
  }
  if (jobIds !== undefined || Date.now() - idleSince > idleMs) break;
  await new Promise((r) => setTimeout(r, 10_000));
}
log("idle; shutting down");
await shutdown(0);

/** @param {number} code */
async function shutdown(code) {
  if (env.NO_SHUTDOWN !== "1") await run("sudo", ["shutdown", "-h", "now"]).catch((e) => log(`shutdown failed: ${e.message}`));
  process.exit(code);
}
