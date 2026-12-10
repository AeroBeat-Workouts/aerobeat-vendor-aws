// Exercise the actual packaged ARM executables; no AWS calls or service imports.
// On x86 Linux: AUDIO_CODEC_RUNNER=/absolute/path/to/qemu-aarch64-static node scripts/smoke-audio-codecs.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile, stat, rm, readFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { packageAudioCodecs, codecPathBanner, codecZipEntries } from "./package-audio-codecs.mjs";

await mkdir(".tmp", { recursive: true });
const tmp = await mkdtemp(resolve(".tmp/codec-smoke-"));
try {
  const out = join(tmp, "package"), extracted = join(tmp, "extracted"), zip = join(tmp, "lambda.zip");
  await packageAudioCodecs(out);
  await writeFile(join(out, "index.mjs"), codecPathBanner + "console.log(process.env.PATH);");
  const entries = ["index.mjs", ...codecZipEntries];
  execFileSync("zip", ["-q", "-9", zip, ...entries], { cwd: out });
  execFileSync("unzip", ["-q", zip, "-d", extracted]);
  const path = execFileSync(process.execPath, [join(extracted, "index.mjs")], { encoding: "utf8", cwd: "/" }).trim();
  assert.equal(path.split(":")[0], join(extracted, "bin") + "/");
  const run = (name, args, options = {}) => {
    const binary = join(extracted, "bin", name);
    return execFileSync(process.env.AUDIO_CODEC_RUNNER || binary, process.env.AUDIO_CODEC_RUNNER ? [binary, ...args] : args, { env: { ...process.env, PATH: path }, ...options });
  };
  const versions = {};
  for (const name of ["ffmpeg", "ffprobe"]) {
    assert.equal((await stat(join(extracted, "bin", name))).mode & 0o777, 0o755);
    versions[name] = run(name, ["-version"], { encoding: "utf8" }).split("\n")[0];
  }
  const ogg = join(tmp, "tiny.ogg");
  run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=0.25", "-af", "adelay=150:all=1,volume=0dB", "-c:a", "libvorbis", "-y", ogg]);
  const probe = JSON.parse(run("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,sample_rate", "-of", "json", ogg], { encoding: "utf8" }));
  assert.equal(probe.streams[0].codec_name, "vorbis");
  assert.equal(probe.streams[0].sample_rate, "48000");
  const pcm = run("ffmpeg", ["-v", "error", "-i", ogg, "-f", "f32le", "-ac", "1", "-ar", "48000", "pipe:1"]);
  const samples = Array.from({ length: pcm.length / 4 }, (_, i) => pcm.readFloatLE(i * 4));
  const onsetSeconds = samples.findIndex(x => Math.abs(x) > 0.01) / 48000;
  assert.ok(onsetSeconds > 0.14 && onsetSeconds < 0.17, `decoded lead: ${onsetSeconds}`);
  assert.ok(samples.some(x => Math.abs(x) > 0.05), "decoded signal missing");
  const extractedBytes = (await Promise.all(entries.map(async name => (await stat(join(extracted, name))).size))).reduce((a, b) => a + b, 0);
  const zipBytes = (await stat(zip)).size;
  assert.ok(zipBytes <= 52_428_800 && extractedBytes <= 262_144_000);
  const elf = await readFile(join(extracted, "bin/ffmpeg"));
  assert.equal(elf.readUInt16LE(18), 183, "expected AArch64 ELF");
  console.log(JSON.stringify({ versions, architecture: "arm64", executableMode: "0755", zipBytes, extractedBytes, oggBytes: (await stat(ogg)).size, decodedSamples: samples.length, onsetSeconds, pathFromModule: true }, null, 2));
} finally {
  await rm(tmp, { recursive: true, force: true });
}
