// Weekly offline mirror of the BeatSaver maps AeroBeat actually uses, so we can keep going
// if BeatSaver disappears. Internal only: files stay on cookie's drive and are never served.
//
// What is mirrored: every BeatSaver map that has stored charts in the AeroBeat catalog
// (it passed bsgen, the intake gate and chart sanity), minus maps BeatSaver marks NSFW.
// For each map: the original zip (charts + audio + cover, exactly as published) and the
// BeatSaver metadata JSON. A map whose published version changes is downloaded again;
// old versions are kept.
//
//   node ops/beatsaver-mirror.mjs [--root ~/aerobeat-mirror] [--max 0]
// Runs on cookie: weekly cron Sunday 03:17 (crontab), output in ~/aerobeat-mirror (runs.jsonl, run.log).
//
// BeatSaver limits: metadata in batches of 50 ids (/maps/ids), one request at a time, at
// least 1 s apart; zips from the CDN one at a time with a short pause. A 429 backs off.
import { mkdir, writeFile, readFile, rename, stat, appendFile } from "node:fs/promises";
import { join } from "node:path";

const arg = (f, d) => { const i = process.argv.indexOf(f); return i >= 0 ? process.argv[i + 1] : d; };
const ROOT = arg("--root", `${process.env.HOME}/.dsh/projects/aerobeat-mirror`);
const MAX = Number(arg("--max", "0")); // 0 = no limit (testing aid)
const UA = { "user-agent": "AeroBeat-mirror/1 (+https://www.aerobeat-workouts.com)" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (m) => console.log(`${new Date().toISOString()} ${m}`);

async function get(url, tries = 5) {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(120_000) }).catch((e) => ({ ok: false, status: 0, err: e }));
    if (r.ok) return r;
    if (i >= tries || (r.status && r.status < 500 && r.status !== 429)) throw new Error(`${url}: HTTP ${r.status}`);
    await sleep(r.status === 429 ? 60_000 : 5_000 * (i + 1));
  }
}

await mkdir(join(ROOT, "maps"), { recursive: true });
const t0 = Date.now();
const { maps } = await (await get("https://api.aerobeat-workouts.com/v1/catalog/maps?provider=beatsaver")).json();
const ids = maps.map((m) => m.split(":")[1]).slice(0, MAX || undefined);
log(`catalog: ${ids.length} BeatSaver maps`);

let fetched = 0, kept = 0, skippedNsfw = 0, failed = 0, bytes = 0;
for (let i = 0; i < ids.length; i += 50) {
  const batch = ids.slice(i, i + 50);
  let meta = {};
  try { meta = await (await get(`https://api.beatsaver.com/maps/ids/${batch.join(",")}`)).json(); } catch (e) { log(`metadata batch failed: ${e.message}`); failed += batch.length; continue; }
  await sleep(1000);
  for (const id of batch) {
    const m = meta[id];
    if (!m) { failed++; continue; }
    if (m.nsfw === true) { skippedNsfw++; continue; }
    const v = (m.versions ?? []).find((x) => x.state === "Published") ?? m.versions?.[0];
    if (!v?.hash || !v.downloadURL) { failed++; continue; }
    const dir = join(ROOT, "maps", id);
    const zip = join(dir, `${v.hash}.zip`);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "meta.json"), JSON.stringify(m, null, 1));
    if (await stat(zip).then((s) => s.size > 0).catch(() => false)) { kept++; continue; }
    try {
      const body = Buffer.from(await (await get(v.downloadURL)).arrayBuffer());
      await writeFile(`${zip}.part`, body); await rename(`${zip}.part`, zip);
      fetched++; bytes += body.length;
    } catch (e) { failed++; log(`${id}: ${e.message}`); }
    await sleep(300);
  }
  if ((i / 50) % 10 === 0) log(`${Math.min(i + 50, ids.length)}/${ids.length}: new ${fetched}, kept ${kept}, nsfw ${skippedNsfw}, failed ${failed}`);
}

// Size and growth: one line per run, read by the watchdog report.
const du = Number((await import("node:child_process")).execSync(`du -sb ${JSON.stringify(join(ROOT, "maps"))}`).toString().split("\t")[0]);
const row = { at: new Date().toISOString(), catalog: ids.length, newZips: fetched, unchanged: kept, nsfwSkipped: skippedNsfw, failed, newBytes: bytes, totalBytes: du, minutes: Math.round((Date.now() - t0) / 60000) };
await appendFile(join(ROOT, "runs.jsonl"), JSON.stringify(row) + "\n");
log(`done ${JSON.stringify(row)}`);
