// YouTube relay, run on spark-d (home network, next to the audio mirror). CPU and network
// only. Every few seconds it picks up `relay-requests/<id>.json` from the charts bucket,
// downloads the audio through the mirror (or yt-dlp, rate-limited), and uploads
// `relay-audio/<id>/` for the AWS GPU worker. Credentials: profile aerobeat-spark-worker.
//
//   setsid nohup ~/aerobeat-audio/tools/node/bin/node relay/youtube-relay.mjs > ~/aerobeat-audio/relay.log 2>&1 &
import { S3Client, ListObjectsV2Command, GetObjectCommand, PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { readFile } from "node:fs/promises";
import { createYouTubeProvider, createYouTubeMirror, createHourlyLimiter } from "../aerobeat-vendor-youtube/src/index.js";

const Bucket = process.env.BUCKET ?? "aerobeat-charts-843645575621";
const root = process.env.MIRROR_ROOT ?? `${process.env.HOME}/aerobeat-audio`;
const s3 = new S3Client({ region: "us-east-1" });
const mirror = createYouTubeMirror({ root });
const yt = createYouTubeProvider({ mirror, writeThrough: true, ytDlp: `${root}/tools/ytvenv/bin/yt-dlp`, jsRuntimes: ["node"],
  limiter: createHourlyLimiter({ root, perHour: Number(process.env.PER_HOUR ?? 60) }) });
const log = (m) => console.log(`${new Date().toISOString()} ${m}`);
const put = (Key, Body, ContentType = "application/octet-stream") => s3.send(new PutObjectCommand({ Bucket, Key, Body, ContentType }));

// Back off per video after a temporary failure, so one bad video cannot burn the hourly
// YouTube budget (each attempt counts): 1, 2, 4 ... up to 30 minutes.
const backoff = new Map();
log("relay up");
for (;;) {
  try {
    const list = (await s3.send(new ListObjectsV2Command({ Bucket, Prefix: "relay-requests/" }))).Contents ?? [];
    for (const o of list) {
      const id = o.Key.slice("relay-requests/".length).replace(/\.json$/, "");
      const ref = { provider: "youtube", mapId: id };
      const b = backoff.get(id); if (b && b.until > Date.now()) continue;
      try {
        const meta = await yt.resolve(ref);
        const a = await yt.audio(ref);
        const file = `audio${a.path.slice(a.path.lastIndexOf("."))}`;
        await put(`relay-audio/${id}/${file}`, await readFile(a.path));
        await put(`relay-audio/${id}/meta.json`, JSON.stringify({ id, title: meta.title, uploader: meta.artist, durationSeconds: meta.durationSeconds, file, sha256: a.sha256, relayedAt: new Date().toISOString() }), "application/json");
        await a.dispose();
        log(`relayed ${id} "${meta.title}"`);
      } catch (e) {
        // Permanent problems (live stream, too long, removed) are reported back so the API stops retrying.
        const permanent = ["audio_unavailable", "invalid_request"].includes(e.code);
        if (permanent) await put(`relay-audio/${id}/meta.json`, JSON.stringify({ id, error: { code: e.code, message: e.message } }), "application/json");
        log(`${permanent ? "rejected" : "retry later"} ${id}: ${e.code ?? ""} ${e.message}`);
        if (!permanent) { const n = (backoff.get(id)?.n ?? 0) + 1; backoff.set(id, { n, until: Date.now() + Math.min(30, 2 ** (n - 1)) * 60_000 }); continue; }
      }
      await s3.send(new DeleteObjectCommand({ Bucket, Key: o.Key }));
    }
  } catch (e) { log(`loop error: ${e.message}`); }
  await new Promise((r) => setTimeout(r, 5000));
}
