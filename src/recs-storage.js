import { gzipSync, gunzipSync } from "node:zlib";
import {
  DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand,
} from "@aws-sdk/client-s3";
import { PROJECT_TAG } from "./index.js";

const prefix = "recs/snapshot-";
const keyFor = (date) => `${prefix}${date}.json.gz`;

function validDate(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const time = Date.parse(date);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date;
}

function usable(snapshot, date) {
  return snapshot?.schemaVersion === 1 && snapshot.date === date
    && typeof snapshot.builtAt === "string"
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(snapshot.builtAt)
    && validDate(snapshot.builtAt.slice(0, 10)) && Number.isFinite(Date.parse(snapshot.builtAt))
    && [snapshot.songs, snapshot.artists, snapshot.genres].every(
      (map) => map !== null && typeof map === "object" && !Array.isArray(map),
    );
}

/** Private catalog snapshots. The caller owns today/yesterday fallback and caching. */
export function createRecsStorage({ s3, bucket }) {
  return {
    async readRecsSnapshot(date) {
      if (!validDate(date)) return null;
      try {
        const { Body } = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: keyFor(date) }));
        const bytes = await Body.transformToByteArray();
        const snapshot = JSON.parse(gunzipSync(bytes).toString("utf8"));
        return usable(snapshot, date) ? snapshot : null;
      } catch {
        // A missing, unreadable or corrupt snapshot must not break the online mix.
        return null;
      }
    },

    async writeRecsSnapshot(snapshot) {
      const date = snapshot?.date;
      if (!validDate(date) || !usable(snapshot, date)) throw new TypeError("Invalid recs snapshot");
      await s3.send(new PutObjectCommand({
        Bucket: bucket, Key: keyFor(date), Body: gzipSync(JSON.stringify(snapshot)),
        ContentType: "application/json", ContentEncoding: "gzip",
        Tagging: `${PROJECT_TAG.Key}=${PROJECT_TAG.Value}`,
      }));

      // Date-only ISO strings parse at midnight UTC, independent of host timezone.
      const yesterday = Date.parse(date) - 86_400_000;
      let token;
      do {
        const page = await s3.send(new ListObjectsV2Command({
          Bucket: bucket, Prefix: prefix, ContinuationToken: token,
        }));
        for (const { Key } of page.Contents ?? []) {
          const day = /^recs\/snapshot-(\d{4}-\d{2}-\d{2})\.json\.gz$/.exec(Key)?.[1];
          if (validDate(day) && Date.parse(day) < yesterday) {
            await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key }));
          }
        }
        token = page.NextContinuationToken;
      } while (token);
    },
  };
}
