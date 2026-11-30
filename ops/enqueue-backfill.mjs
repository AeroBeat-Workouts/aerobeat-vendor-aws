// Enqueue the next backfill batch (priority 0, purpose "backfill"): maps from the
// popularity-ordered list that have no stable chart yet. Small nightly batches keep
// the queue (scanned on every claim) small.
//   AWS_PROFILE=aerobeat node ops/enqueue-backfill.mjs ops/backfill-ids.txt [count=1300]
import { readFileSync } from "node:fs";
import { createAwsStores } from "../src/index.js";
import { createPipeline } from "../../aerobeat-bsgen-service/src/pipeline/generate.js";
import { createBeatSaverProvider } from "../../aerobeat-bsgen-service/src/providers/beatsaver.js";
import { converterIdentity } from "../../aerobeat-bsgen-service/src/pipeline/convert.js";

const [file, countArg] = process.argv.slice(2);
const want = Number(countArg ?? 1300);
const WEIGHTS = "9616d0e03c4e370e68a45b9d247322a814e54dc9d121a448c67b0dc7198f235c";
const stores = await createAwsStores({ bucket: "aerobeat-charts-843645575621", ensure: false,
  tables: { catalog: "aerobeat-catalog", queue: "aerobeat-queue", takedowns: "aerobeat-takedowns" } });
const unused = async () => { throw new Error("enqueue only"); };
const pipeline = createPipeline({ ...stores, compute: { run: unused, capacity: async () => ({ available: false, devices: 0 }), weightsHash: async () => WEIGHTS },
  providers: { beatsaver: createBeatSaverProvider() }, gate: { inspect: unused }, workDir: "/tmp/aerobeat-enqueue",
  converter: await converterIdentity(), versions: { stable: { version: "1.5.3", weightsHash: WEIGHTS }, preview: null, legacy: null } });

const ids = readFileSync(file, "utf8").split("\n").map((s) => s.trim()).filter(Boolean);
let queued = 0, had = 0, failed = 0;
for (let i = 0; i < ids.length && queued < want; i += 8) {
  const results = await Promise.all(ids.slice(i, i + 8).map(async (mapId) => {
    try {
      const r = await pipeline.submit({ provider: "beatsaver", mapId }, {}, { priority: 0, purpose: "backfill" });
      return r.state === "done" ? "had" : r.fresh === false ? "had" : "queued";
    } catch { return "failed"; }
  }));
  for (const r of results) r === "queued" ? queued++ : r === "had" ? had++ : failed++;
}
console.log(`backfill enqueue: queued ${queued}, already done/queued ${had}, failed ${failed}`);
