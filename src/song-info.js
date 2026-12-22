// @ts-check
// The same provider metadata feeds taste matching and mechanical playlist checks.
// BeatSaver's latest version publishes per-characteristic, per-difficulty NPS.

/**
 * @param {string} song
 * @param {{packageProbe?: boolean}} [options]
 */
export async function fetchSongInfo(song, options) {
  const packageProbe = options?.packageProbe === true;
  const [provider, id] = song.split(":");
  if (provider !== "beatsaver") return null;
  const signal = AbortSignal.timeout(4000);
  const r = await fetch(`https://api.beatsaver.com/maps/id/${encodeURIComponent(id)}`, { signal });
  if (packageProbe && [408, 504].includes(r.status)) {
    throw new DOMException(`BeatSaver metadata HTTP ${r.status}`, "TimeoutError");
  }
  if (!r.ok) return packageProbe && [403, 404, 410].includes(r.status) ? { available: false } : null;
  const d = /** @type {any} */ (await r.json().catch(error => {
    // Body reads can surface AbortError instead of the signal's TimeoutError.
    if (packageProbe && error?.name === "AbortError") signal.throwIfAborted();
    throw error;
  }));
  const version = d.versions?.[0];
  // The CDN answers HEAD with 404; a one-byte ranged GET is the reliable probe.
  const url = version?.downloadURL;
  let head;
  try {
    if (url) head = await fetch(url, { headers: { range: "bytes=0-0" }, signal: AbortSignal.timeout(4000) });
  } catch (error) {
    if (packageProbe && error instanceof Error && error.name === "TimeoutError") {
      // Only an explicit false can qualify for the package handler's cache fallback.
      return { rangeTimedOut: true, nsfw: d.nsfw };
    }
  }
  await head?.body?.cancel().catch(() => {});
  if (packageProbe && head && [408, 504].includes(head.status)) {
    return { rangeTimedOut: true, nsfw: d.nsfw };
  }
  return projectSongInfo(d, version, Boolean(head?.ok));
}

/** @param {any} d @param {any} version @param {boolean} available */
export function projectSongInfo(d, version, available) {
  const standard = (version?.diffs ?? []).filter((diff) => diff.characteristic === "Standard");
  // An existing Expert with missing NPS must not silently fall back to Hard.
  const selected = standard.find((diff) => diff.difficulty === "Expert")
    ?? standard.find((diff) => diff.difficulty === "Hard")
    ?? standard.find((diff) => diff.difficulty === "ExpertPlus");
  const nps = typeof selected?.nps === "number" && Number.isFinite(selected.nps) && selected.nps >= 0 ? selected.nps : null;
  // Keep genuine upstream counts distinct from AeroBeat's 30-day unique athletes.
  // Missing/invalid counts are omitted; a reported zero is still a real count.
  const count = (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  return { tags: d.tags ?? [], bpm: d.metadata?.bpm, artist: d.metadata?.songAuthorName, title: d.metadata?.songName ?? d.name,
    seconds: d.metadata?.duration, available,
    // Preserve unknown for recommendations; package timeout fallback still requires a known false.
    ...(typeof d.nsfw === "boolean" ? { explicit: d.nsfw, nsfw: d.nsfw }
      : { explicit: "unknown", ...(d.nsfw ? { nsfw: true } : {}) }),
    nps, npsDifficulty: selected?.difficulty ?? null,
    ...(typeof version?.hash === "string" && /^[a-f0-9]{40}$/i.test(version.hash) ? { sourceVersionHash: version.hash.toLowerCase() } : {}),
    ...(count(d.stats?.plays) ? { beatSaverPlays: d.stats.plays } : {}),
    ...(count(d.stats?.downloads) ? { beatSaverDownloads: d.stats.downloads } : {}) };
}
