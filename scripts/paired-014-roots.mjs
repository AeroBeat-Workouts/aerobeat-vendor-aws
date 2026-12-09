import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const aws = fileURLToPath(new URL("../", import.meta.url));
export const roots = {
  "aerobeat-bsgen-service": fileURLToPath(new URL("../../.paired-014-recordings-service/", import.meta.url)),
  "aerobeat-vendor-cognito": fileURLToPath(new URL("../../.paired-014-recordings-cognito/", import.meta.url)),
  "aerobeat-vendor-stripe": fileURLToPath(new URL("../../.paired-014-recordings-stripe/", import.meta.url)),
  "@aerobeat/web-content-authoring": fileURLToPath(new URL("../../.paired-014-selected-authoring/", import.meta.url)),
  "@aerobeat/web-contracts": fileURLToPath(new URL("../../.paired-014-selected-contracts/", import.meta.url)),
  "@aerobeat/web-content": fileURLToPath(new URL("../../.paired-014-selected-content/", import.meta.url)),
};

// Resolve only each pinned package's declared public exports, for both Node tests
// and esbuild. Other packages retain their normal resolution.
export function selectedDependencyPath(specifier) {
  for (const [name, root] of Object.entries(roots)) {
    if (!name.startsWith("@") || !(specifier === name || specifier.startsWith(name + "/"))) continue;
    const subpath = specifier === name ? "." : "." + specifier.slice(name.length);
    const target = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).exports[subpath];
    if (typeof target !== "string") throw new Error(`Undeclared pinned export: ${specifier}`);
    return resolve(root, target);
  }
  return null;
}
export const pins = {
  service014: "25edec39c5bf3a2a3506caf90504d713ffbdf2c2",
  serviceRecordings: "a7a3418974f0340c1847b4c0e005fd80b4475650",
  aws014: "f890967446a1f4e41f8ee7e2bd98d66b15834bce",
  awsRecordings: "9dac24279ef299d10f0ddfcc915474197edebae7",
  awsRecordingSettings: "b87e29fd633b0b5b7d0ce6faa84a6f98bfd4a039",
  cognito: "aa5f21c190624b4ea1712026a459337d45a6557b",
  stripe: "64852a91823abf8bab8cea220f6001a80730008d",
  selectedAuthoring: "91bedbcbaef8831bae520a89bdf03d5ddd7cdc92",
  selectedContracts: "5b6e536edc0a3502beeb77d0b5f6bcab66aa8f1f",
  selectedContent: "e4f42d7e99dd3c993f90b0741b34755c4833cca3",
};
