// @ts-check
// YouTube on AWS through a home-network relay.
//
// AWS cannot download from YouTube (datacenter IPs hit bot checks), so a relay on the
// home network (spark-d, next to the audio mirror) does it:
//   1. The API's resolve finds no relayed audio, files `relay-requests/<id>.json` and
//      answers "retry shortly" (503, retryable).
//   2. The relay (ops/youtube-relay.mjs on spark-d) downloads via the mirror/yt-dlp and
//      uploads `relay-audio/<id>/meta.json` + the audio file. It keeps nothing new on AWS
//      beyond what the job needs: relay audio expires with the same 1-day lifecycle as
//      transient audio.
//   3. The retried request resolves (same identity digest as the mirror path), queues the
//      job, and the GPU worker reads the relayed audio as a server-delivered source.

import { createHash } from "node:crypto";
import { mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parseVideoId } from "../../aerobeat-vendor-youtube/src/index.js";

const fail = (/** @type {string} */ code, /** @type {string} */ message) => Object.assign(new Error(message), { code });

/**
 * @param {{blobs: {get: (k: string) => Promise<Uint8Array | null>, put: (k: string, b: Uint8Array) => Promise<unknown>, has: (k: string) => Promise<boolean>}, requestOnMiss?: boolean}} o
 */
export function createRelayYouTubeProvider({ blobs, requestOnMiss = false }) {
  /** @param {{provider: string, mapId: string}} ref */
  const idOf = (ref) => { const id = parseVideoId(ref.mapId); if (!id) throw fail("invalid_request", `not a YouTube video id: ${ref.mapId}`); return id; };
  /** @param {string} id */
  async function meta(id) {
    const b = await blobs.get(`relay-audio/${id}/meta.json`);
    return b ? JSON.parse(new TextDecoder().decode(b)) : null;
  }
  return {
    /** @param {{provider: string, mapId: string}} ref */
    async resolve(ref) {
      const id = idOf(ref);
      const m = await meta(id);
      if (!m) {
        if (m === null && requestOnMiss) {
          const key = `relay-requests/${id}.json`;
          if (!(await blobs.has(key))) await blobs.put(key, new TextEncoder().encode(JSON.stringify({ id, requestedAt: new Date().toISOString() })));
        }
        throw fail("compute_unavailable", "Fetching this YouTube song; try again in a minute.");
      }
      if (m.error) throw fail(m.error.code ?? "audio_unavailable", m.error.message ?? "This YouTube video cannot be used.");
      return {
        ref: { provider: "youtube", mapId: id }, title: m.title || "unknown", artist: m.uploader || "unknown", bpm: null,
        durationSeconds: m.durationSeconds, difficulties: [],
        // Same identity as the mirror/direct provider: id + duration.
        archiveDigest: createHash("sha256").update(`youtube:${id}:${m.durationSeconds}`).digest("hex"),
      };
    },
    /** @param {{provider: string, mapId: string}} ref */
    async audio(ref) {
      const id = idOf(ref);
      const m = await meta(id);
      const bytes = m ? await blobs.get(`relay-audio/${id}/${m.file}`) : null;
      if (!m || !bytes) throw fail("audio_unavailable", "relayed audio is missing (expired?)");
      const dir = join(tmpdir(), `relay-${id}-${Date.now()}`);
      await mkdir(dir, { recursive: true });
      const path = join(dir, m.file);
      await writeFile(path, bytes);
      return { path, kind: /** @type {const} */ ("audio"), deliverAudio: true, sha256: createHash("sha256").update(bytes).digest("hex"), async dispose() { await rm(dir, { recursive: true, force: true }); } };
    },
  };
}
