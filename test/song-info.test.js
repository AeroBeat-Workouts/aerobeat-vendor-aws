// @ts-check
import assert from "node:assert/strict";
import { suite, test } from "../scripts/run-tests.js";
import { fetchSongInfo } from "../src/song-info.js";

suite("playlist provider NPS");

test("popularity is actual BeatSaver counts, with missing/invalid values omitted", async () => {
  const { info } = await probe([diff("Expert", 4)], [], { stats: { plays: 0, downloads: 120 } });
  assert.equal(info.beatSaverPlays, 0);
  assert.equal(info.beatSaverDownloads, 120);
  for (const stats of [undefined, {}, { plays: "10", downloads: -1 }, { plays: 1.2, downloads: null }]) {
    const { info: missing } = await probe([diff("Expert", 4)], [], { stats });
    assert.equal(Object.hasOwn(missing, "beatSaverPlays"), false);
    assert.equal(Object.hasOwn(missing, "beatSaverDownloads"), false);
  }
});
const diff = (difficulty, nps, characteristic = "Standard") => ({ difficulty, nps, characteristic });

test("song refresh preserves provider safety and only clears a boolean false", async () => {
  for (const [nsfw, explicit, deny] of [
    [undefined, "unknown", undefined], [null, "unknown", undefined], ["false", "unknown", true],
    [true, true, true], [false, false, false],
  ]) {
    const { info } = await probe([], [], { nsfw });
    assert.deepEqual([info.explicit, info.nsfw], [explicit, deny], `provider nsfw: ${JSON.stringify(nsfw)}`);
  }
});

async function probe(diffs, older = [], { missingVersion = false, hash = "", audioOk = true, stats = undefined, nsfw = undefined } = {}) {
  const original = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push([String(url), options]);
    if (String(url).startsWith("https://api.beatsaver.com/")) return new Response(JSON.stringify({
      metadata: { bpm: 170, songAuthorName: "Composer", songName: "Song", duration: 64 }, tags: ["electronic"], stats, nsfw,
      versions: missingVersion ? [] : [{ diffs, hash, downloadURL: "https://cdn.example/archive.zip" }, { diffs: older, hash: "b".repeat(40) }],
    }));
    return new Response("a", { status: audioOk ? 206 : 404 });
  };
  try { return { info: await fetchSongInfo("beatsaver:4b4"), calls }; }
  finally { globalThis.fetch = original; }
}

test("actual song-info lookup selects latest Standard Expert ahead of Hard/ExpertPlus/other modes", async () => {
  const { info, calls } = await probe([diff("Hard", 2), diff("ExpertPlus", 4.885), diff("Expert", 9, "OneSaber"), diff("Expert", 4.057)], [diff("Expert", 99)]);
  assert.equal(info.nps, 4.057);
  assert.equal(info.npsDifficulty, "Expert");
  assert.equal(info.bpm, 170);
  assert.equal(info.artist, "Composer");
  assert.equal(info.available, true);
  assert.equal(calls[0][0], "https://api.beatsaver.com/maps/id/4b4");
  assert.equal(calls[1][1].headers.range, "bytes=0-0");
});

test("only the current version supplies a valid cover hash without extra probes", async () => {
  const { info, calls } = await probe([diff("Expert", 4)], [], { hash: "A".repeat(40) });
  assert.equal(info.sourceVersionHash, "a".repeat(40));
  assert.equal(calls.length, 2);
  for (const hash of ["", "a".repeat(39), "g".repeat(40)]) {
    assert.equal(Object.hasOwn((await probe([], [], { hash })).info, "sourceVersionHash"), false);
  }
});

test("Hard fallback only when Standard Expert is absent", async () => {
  const { info } = await probe([diff("Expert", 8, "OneSaber"), diff("Hard", 3.2)]);
  assert.equal(info.nps, 3.2);
  assert.equal(info.npsDifficulty, "Hard");
  for (const nps of [undefined, null, "4", -1]) {
    const { info: missing } = await probe([diff("Expert", nps), diff("Hard", 2)]);
    assert.equal(missing.nps, null, "do not silently substitute Hard for broken Expert metric");
    assert.equal(missing.npsDifficulty, "Expert");
  }
});

test("missing latest metric stays missing, no BPM/older-version/provider fallback", async () => {
  for (const diffs of [[], [diff("ExpertPlus", 4, "OneSaber")], [diff("Expert", 4, "OneSaber")]]) {
    const { info } = await probe(diffs, [diff("Expert", 3)]);
    assert.equal(info.nps, null);
    assert.equal(info.npsDifficulty, null);
    assert.equal(info.bpm, 170);
  }
  assert.equal((await probe([], [], { missingVersion: true })).info.nps, null);
  assert.equal((await probe([diff("Expert", 4)], [], { audioOk: false })).info.available, false);
  assert.equal(await fetchSongInfo("youtube:video"), null);
  assert.equal(await fetchSongInfo("upload:hash"), null);
});
