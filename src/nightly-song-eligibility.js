// Nightly-only legacy metadata fallback. Never writes the activity cache.
import { fetchSongInfo } from './song-info.js';

export function createNightlySongEligibility({ activity, now = Date.now }) {
  return async (ref, deadline) => {
    if (ref.provider !== 'beatsaver') return false;
    try {
      const song = `beatsaver:${String(ref.mapId).toLowerCase()}`;
      const cached = await activity?.getSongInfo(song);
      if (cached?.nsfw === true || cached?.explicit === true || cached?.available === false) return false;
      if (cached?.available === true) return true;
      // Invalid values are not a legacy missing field. The existing provider uses
      // two sequential 4s probes; do not start them without their full budget.
      if (cached?.available != null || !Number.isFinite(deadline) || deadline - now() < 8000) return false;
      const fresh = await fetchSongInfo(song);
      return fresh?.available === true && fresh.nsfw !== true && fresh.explicit !== true;
    } catch { return false; } // Network, parse and unknown provider results fail closed.
  };
}
