// @ts-check
// GPU worker on AWS: drain the generation queue, then turn the instance off.
//
// Started by the API when it queues new work and no worker is running. Runs on an
// EC2 GPU instance (g6.xlarge) launched with InstanceInitiatedShutdownBehavior=terminate,
// so `shutdown` ends billing. Exits after IDLE_MINUTES with an empty queue.
//
// Environment: BUCKET, TABLE_PREFIX, BSGEN_ROOT, PYTHON, VENDOR_REPO, IDLE_MINUTES,
// STABLE_VERSION, STABLE_WEIGHTS, CONVERTER_VERSION, WORKER_POOL (ec2 default, spark backfill unless SPARK_FIRST_WAIT_MS > 0),
// MIN_PRIORITY (EC2 floor: 1, skips priority-zero backfill). Region and credentials come from
// the instance role.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createAwsStores } from "./index.js";
import { workerProcessOptions, workerQueue, sparkWaitMs } from "./worker-options.js";
import { createPipeline } from "../../aerobeat-bsgen-service/src/pipeline/generate.js";
import { createBeatSaverProvider } from "../../aerobeat-bsgen-service/src/providers/beatsaver.js";
import { createLocalComputeRunner } from "../../aerobeat-bsgen-service/src/local/compute-runner.js";
import { createAeroBeatGate } from "../../aerobeat-bsgen-service/src/pipeline/beatsaver-gate.js";
import { createRelayYouTubeProvider } from "./youtube-relay.js";
import { createLibraryUploadProvider } from "../../aerobeat-bsgen-service/src/providers/library-upload.js";
import { converterSourceHash } from "../../aerobeat-bsgen-service/src/pipeline/convert.js";

const run = promisify(execFile);
const env = process.env;
// Validate pool configuration before AWS/model setup or any queue claims.
const processOptions = workerProcessOptions(env);
const waitMs = sparkWaitMs(env);
const prefix = env.TABLE_PREFIX ?? "aerobeat-";
const idleMs = Number(env.IDLE_MINUTES ?? 10) * 60_000;
const log = (/** @type {string} */ m) => console.log(`${new Date().toISOString()} ${m}`);

const stores = await createAwsStores({
  bucket: String(env.BUCKET),
  tables: { catalog: `${prefix}catalog`, queue: `${prefix}queue`, takedowns: `${prefix}takedowns` },
  ensure: false,
});
const analyzerPath = new URL("../../aerobeat-musical-analysis/musical_analysis.py", import.meta.url).pathname;
// Fail before weights or queue claims if the separately shipped pure analyzer or
// its decoder dependencies are missing. Never import the bsgen/model runtime here.
await run(String(env.PYTHON), ["-c", "import runpy,sys,numpy,soundfile; assert callable(runpy.run_path(sys.argv[1])['analyze_audio'])", analyzerPath]);
const compute = createLocalComputeRunner({ bsgenRoot: String(env.BSGEN_ROOT), python: String(env.PYTHON), device: "cuda", analyzerPath });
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
  queue: workerQueue(stores.queue, env.WORKER_POOL, waitMs),
  compute,
  providers: { beatsaver: createBeatSaverProvider(), youtube: createRelayYouTubeProvider({ blobs: stores.blobs }), upload: createLibraryUploadProvider({ blobs: stores.blobs }) },
  gate: createAeroBeatGate({ vendorRepoPath: String(env.VENDOR_REPO) }),
  workDir: env.WORKER_WORK_DIR || "/tmp/aerobeat-work",
  converter: { converterVersion: String(env.CONVERTER_VERSION ?? converterVersion), profileHash: "default" },
  versions: { stable: { version: String(env.STABLE_VERSION), weightsHash: weights }, preview: null, legacy: null },
});

log(`worker up; weights ${weights.slice(0, 12)}; idle limit ${idleMs / 60000} min`);
let idleSince = Date.now();
for (;;) {
  const out = await pipeline.processNext(processOptions).catch((e) => ({ jobId: "?", ok: false, code: String(e?.message ?? e) }));
  if (out) {
    log(out.ok ? `done ${out.jobId}` : `failed ${out.jobId} ${out.code}`);
    idleSince = Date.now();
    continue;
  }
  if (Date.now() - idleSince > idleMs) break;
  await new Promise((r) => setTimeout(r, 10_000));
}
log("idle; shutting down");
await shutdown(0);

/** @param {number} code */
async function shutdown(code) {
  if (env.NO_SHUTDOWN !== "1") await run("sudo", ["shutdown", "-h", "now"]).catch((e) => log(`shutdown failed: ${e.message}`));
  process.exit(code);
}
