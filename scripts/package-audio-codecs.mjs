// The paired API runs on arm64 Node 22. These static binaries need no Lambda layer.
import { createRequire } from "node:module";
import { copyFile, chmod, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
const require = createRequire(import.meta.url);

// Resolve relative to the deployed module, not the caller's working directory.
export const codecPathBanner = "import{fileURLToPath as __codecPath}from'node:url';process.env.PATH=__codecPath(new URL('./bin/',import.meta.url))+':'+(process.env.PATH||'');";
export const codecZipEntries = ["bin/ffmpeg", "bin/ffprobe", "licenses/audio-codecs.txt", "licenses/GPL-3.0.txt"];

export async function packageAudioCodecs(out) {
  await mkdir(join(out, "bin"), { recursive: true });
  await mkdir(join(out, "licenses"), { recursive: true });
  for (const [name, pkg] of [["ffmpeg", "@defrex/ffmpeg-linux-arm64"], ["ffprobe", "@ffprobe-installer/linux-arm64"]]) {
    const source = join(dirname(require.resolve(`${pkg}/package.json`)), name);
    await copyFile(source, join(out, "bin", name));
    // The FFprobe npm archive is not executable when installed with --ignore-scripts.
    await chmod(join(out, "bin", name), 0o755);
  }
  for (const name of ["audio-codecs.txt", "GPL-3.0.txt"]) {
    await copyFile(new URL(`../licenses/${name}`, import.meta.url), join(out, "licenses", name));
  }
}
