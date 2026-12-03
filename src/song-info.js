// @ts-check
// The same provider metadata feeds taste matching and mechanical playlist checks.
// BeatSaver's latest version publishes per-characteristic, per-difficulty NPS.

/** @param {string} song */
export async function fetchSongInfo(song) {
  const [provider, id] = song.split(":");
  if (provider !== "beatsaver") return null;
  const r = await fetch(`https://api.beatsaver.com/maps/id/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(4000) });
  if (!r.ok) return null;
  const d = /** @type {any} */ (await r.json());
  const version = d.versions?.[0];
  const standard = (version?.diffs ?? []).filter((diff) => diff.characteristic === "Standard");
  // An existing Expert with missing NPS must not silently fall back to Hard.
  const selected = standard.find((diff) => diff.difficulty === "Expert")
    ?? standard.find((diff) => diff.difficulty === "Hard");
  const nps = typeof selected?.nps === "number" && Number.isFinite(selected.nps) && selected.nps >= 0 ? selected.nps : null;
  // The CDN answers HEAD with 404; a one-byte ranged GET is the reliable probe.
  const url = version?.downloadURL;
  const head = url ? await fetch(url, { headers: { range: "bytes=0-0" }, signal: AbortSignal.timeout(4000) }).catch(() => null) : null;
  await head?.body?.cancel().catch(() => {});
  // Keep genuine upstream counts distinct from AeroBeat's 30-day unique athletes.
  // Missing/invalid counts are omitted; a reported zero is still a real count.
  const count = (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  return { tags: d.tags ?? [], bpm: d.metadata?.bpm, artist: d.metadata?.songAuthorName, title: d.metadata?.songName ?? d.name,
    seconds: d.metadata?.duration, nsfw: Boolean(d.nsfw), available: Boolean(head?.ok),
    nps, npsDifficulty: selected?.difficulty ?? null,
    ...(count(d.stats?.plays) ? { beatSaverPlays: d.stats.plays } : {}),
    ...(count(d.stats?.downloads) ? { beatSaverDownloads: d.stats.downloads } : {}) };
}
