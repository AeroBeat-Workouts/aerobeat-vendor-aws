import { projectSongInfo } from '../src/song-info.js';
import { measureRecsCoverage } from '../../aerobeat-bsgen-service/src/domain/recs-snapshot.js';

function unavailable(response) {
  if ([403, 404, 410].includes(response.status)) return { skip: 'unavailable' };
  throw Object.assign(new Error('Unexpected provider response'), { status: response.status });
}

export async function fetchPinned(song, hash, request) {
  const id = /^beatsaver:([a-f0-9]{1,16})$/.exec(song)?.[1];
  if (!id || !/^[a-f0-9]{40}$/.test(hash)) throw new Error('Invalid frozen pin');
  const response = await request(`https://api.beatsaver.com/maps/id/${id}`);
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return unavailable(response);
  }
  const d = await response.json();
  if (typeof d?.id !== 'string' || d.id.toLowerCase() !== id) return { skip: 'mismatched' };
  if (d.nsfw === true) return { skip: 'explicit' };
  if (d.nsfw !== false) return { skip: Object.hasOwn(d, 'nsfw') ? 'invalidSafety' : 'missingSafety' };
  const v = d.versions?.[0];
  if (typeof v?.hash !== 'string' || v.hash.toLowerCase() !== hash) return { skip: 'mismatched' };
  if (!Array.isArray(d.tags) || !Array.isArray(v.diffs) || v.diffs.some(x => !x)
    || !URL.canParse(v.downloadURL) || new URL(v.downloadURL).protocol !== 'https:') return { skip: 'incomplete' };
  // Validate all other fields before spending a CDN request. Never return this
  // candidate until the range probe has succeeded.
  const info = projectSongInfo(d, v, true);
  const { coverage } = measureRecsCoverage(new Map([[song, new Set([hash])]]), new Map([[song, info]]));
  if (!coverage.matched) return { skip: 'incomplete' };
  const zip = await request(v.downloadURL, { headers: { range: 'bytes=0-0' } });
  await zip.body?.cancel().catch(() => {});
  return [200, 206].includes(zip.status) ? { info } : unavailable(zip);
}
