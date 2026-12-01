// Sweep every stored chart through chartSanity. Prints affected maps; with --requeue,
// deletes their catalog rows and re-enqueues them (backfill priority) so the Sparks redo them.
//   AWS_PROFILE=aerobeat node ops/sweep-charts.mjs [--requeue] [--only id,id]
import { gunzipSync } from "node:zlib";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand } from "@aws-sdk/lib-dynamodb";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { chartSanity } from "../../aerobeat-bsgen-service/src/domain/chart-sanity.js";
const only = process.argv.includes("--only") ? new Set(process.argv[process.argv.indexOf("--only") + 1].split(",")) : null;
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: "us-east-1" })); const s3 = new S3Client({ region: "us-east-1" });
const rows = []; let start;
do { const r = await doc.send(new ScanCommand({ TableName: "aerobeat-catalog", ExclusiveStartKey: start })); rows.push(...(r.Items ?? [])); start = r.LastEvaluatedKey; } while (start);
const charts = rows.filter((r) => r.packageBlobKey && (!only || only.has(r.mapId)));
const bad = [];
for (let i = 0; i < charts.length; i += 16) {
  await Promise.all(charts.slice(i, i + 16).map(async (r) => {
    try {
      const o = await s3.send(new GetObjectCommand({ Bucket: "aerobeat-charts-843645575621", Key: r.packageBlobKey }));
      const buf = Buffer.from(await o.Body.transformToByteArray());
      const v = chartSanity(JSON.parse((r.packageBlobKey.endsWith(".gz") ? gunzipSync(buf) : buf).toString()));
      if (!v.ok) bad.push({ mapId: r.mapId, chartKey: r.chartKey, problems: v.problems });
    } catch (e) { bad.push({ mapId: r.mapId, chartKey: r.chartKey, problems: [`unreadable: ${e.message}`] }); }
  }));
}
const kinds = { pastAudio: bad.filter((b) => b.problems.some((p) => p.includes("audio ends"))).length, noNotes: bad.filter((b) => b.problems.some((p) => p.includes("no notes") || p.includes("no charts"))).length };
console.log(JSON.stringify({ checked: charts.length, affected: bad.length, ...kinds, sample: bad.slice(0, 8) }, null, 1));
import("node:fs").then((fs) => fs.writeFileSync(process.env.SWEEP_OUT ?? "/tmp/sweep-bad.json", JSON.stringify(bad, null, 1)));
