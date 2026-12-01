// Apply the 2026-12-01 sweep: trim small overshoots in place (<= 5 s past the audio);
// pull larger ones from the catalog so they are not served (they need a bsgen fix).
//   AWS_PROFILE=aerobeat node ops/fix-chart-sweep.mjs ops/chart-sweep-2026-12-01.json [--apply]
import { readFileSync } from "node:fs";
import { gzipSync, gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, UpdateCommand, DeleteCommand } from "@aws-sdk/lib-dynamodb";
import { S3Client, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { trimPastAudio } from "../../aerobeat-bsgen-service/src/domain/chart-sanity.js";
const [file] = process.argv.slice(2); const apply = process.argv.includes("--apply");
const Bucket = "aerobeat-charts-843645575621";
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: "us-east-1" })); const s3 = new S3Client({ region: "us-east-1" });
const out = { trimmed: [], pulled: [] };
for (const { mapId, chartKey } of JSON.parse(readFileSync(file, "utf8"))) {
  const row = (await doc.send(new GetCommand({ TableName: "aerobeat-catalog", Key: { chartKey } }))).Item;
  if (!row) continue;
  const o = await s3.send(new GetObjectCommand({ Bucket, Key: row.packageBlobKey }));
  const raw = Buffer.from(await o.Body.transformToByteArray());
  const bundle = JSON.parse((row.packageBlobKey.endsWith(".gz") ? gunzipSync(raw) : raw).toString());
  const r = trimPastAudio(bundle);
  if (r.ok) {
    out.trimmed.push({ mapId, notesRemoved: r.trimmed });
    if (apply) {
      const body = gzipSync(Buffer.from(JSON.stringify(r.bundle)), { level: 9 });
      await s3.send(new PutObjectCommand({ Bucket, Key: row.packageBlobKey, Body: body, ContentType: "application/json", ContentEncoding: "gzip" }));
      await doc.send(new UpdateCommand({ TableName: "aerobeat-catalog", Key: { chartKey }, UpdateExpression: "SET packageSha256 = :s, repairedAt = :t", ExpressionAttributeValues: { ":s": createHash("sha256").update(body).digest("hex"), ":t": new Date().toISOString() } }));
    }
  } else {
    out.pulled.push({ mapId, problem: r.problems[0] });
    if (apply) await doc.send(new DeleteCommand({ TableName: "aerobeat-catalog", Key: { chartKey } }));
  }
}
console.log(JSON.stringify({ apply, trimmed: out.trimmed.length, pulled: out.pulled.length, pulledList: out.pulled }, null, 1));
