// Source/local only. This never deploys, changes AWS configuration or calls providers.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { aws, roots, pins, selectedDependencyPath } from "./paired-014-roots.mjs";
import { packageAudioCodecs, codecPathBanner, codecZipEntries } from "./package-audio-codecs.mjs";

const git = (root, ...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const service = roots["aerobeat-bsgen-service"];
for (const [root, required] of [[service, [pins.service014, pins.serviceRecordings]], [aws, [pins.aws014, pins.awsRecordings, pins.awsRecordingSettings]]]) {
  for (const pin of required) git(root, "merge-base", "--is-ancestor", pin, "HEAD");
  assert.equal(git(root, "status", "--porcelain", "--untracked-files=no"), "", `tracked source is dirty: ${root}`);
}
for (const [root, pin] of [[roots["aerobeat-vendor-cognito"], pins.cognito], [roots["aerobeat-vendor-stripe"], pins.stripe], [roots["@aerobeat/web-content-authoring"], pins.selectedAuthoring], [roots["@aerobeat/web-contracts"], pins.selectedContracts], [roots["@aerobeat/web-content"], pins.selectedContent]]) {
  assert.equal(git(root, "rev-parse", "HEAD"), pin);
  assert.equal(git(root, "status", "--porcelain", "--untracked-files=no"), "");
}
// Rebuild only this task's paired candidate at its single final path.
const out = join(aws, "dist/paired-014-recordings");
const zipPath = join(aws, "dist/paired-014-recordings.zip");
await mkdir(out, { recursive: true });
const result = await build({ absWorkingDir: aws, entryPoints: ["src/lambda.js"], bundle: true, platform: "node", target: "node22", format: "esm", outfile: join(out, "index.mjs"),
  banner: { js: "import{createRequire as __cr}from'module';const require=__cr(import.meta.url);" + codecPathBanner }, metafile: true,
  plugins: [{ name: "frozen-paired-siblings", setup(b) {
    b.onResolve({ filter: /^@aerobeat\/(?:web-content-authoring|web-contracts)(?:\/|$)/ }, args => ({ path: selectedDependencyPath(args.path) }));
    b.onResolve({ filter: /aerobeat-(bsgen-service|vendor-cognito|vendor-stripe)\// }, args => {
      for (const [name, root] of Object.entries(roots)) {
        const marker = `/${name}/`;
        if (args.path.includes(marker)) return { path: resolve(root, args.path.slice(args.path.indexOf(marker) + marker.length)) };
      }
      return null;
    });
  } }],
});
const inputs = Object.keys(result.metafile.inputs);
for (const file of ["body-metrics.js", "account-data.js", "account-removal.js", "workout-recordings.js", "recording-cloud-runtime.js"]) assert.ok(inputs.some(p => p.endsWith(`/${file}`)), `missing ${file}`);
assert.ok(!inputs.some(p => /\/(?:aerobeat-bsgen-service|aerobeat-vendor-cognito|aerobeat-vendor-stripe)\/src\//.test(p)), "canonical sibling source leaked");
assert.ok(!inputs.some(p => /child-consent|child-eligibility|\/kai\.js$/.test(p)), "new consent code leaked into frozen014");
await writeFile(join(out, "metafile.json"), JSON.stringify(result.metafile, null, 2) + "\n");
const sha = data => createHash("sha256").update(data).digest("hex");
const sourceTuple = Object.fromEntries([["aws", aws], ["service", service], ["cognito", roots["aerobeat-vendor-cognito"]], ["stripe", roots["aerobeat-vendor-stripe"]]].map(([name, root]) => [name, { root, commit: git(root, "rev-parse", "HEAD") }]));
const inputSnapshot = await Promise.all(inputs.map(async path => ({ path, bytes: result.metafile.inputs[path].bytes, sha256: sha(await readFile(resolve(aws, path))) })));
await writeFile(join(out, "source-tuple.json"), JSON.stringify({ node: process.version, target: "node22", pins, sourceTuple, inputs: inputSnapshot }, null, 2) + "\n");
// Import the ACTUAL bundled handler in an isolated synthetic child environment.
// Neither this process's current environment nor production configuration changes.
const smokeEnv = { ...process.env };
for (const name of Object.keys(smokeEnv)) if (name.startsWith("RECORDINGS_") || ["ADMIN_SECRET_ARN", "SESSION_SECRET_ARN", "STRIPE_SECRET_ARN", "USER_POOL_ID", "USER_POOL_CLIENT_ID", "WORKER_LAUNCH_TEMPLATE", "KAI_TEST_SECRET_ARN"].includes(name)) delete smokeEnv[name];
Object.assign(smokeEnv, { BUCKET: "synthetic-paired-build", TABLE_PREFIX: "synthetic-paired-build-", AWS_REGION: "us-east-1", AWS_EC2_METADATA_DISABLED: "true", ADMIN_TOKEN: "synthetic-paired-build-admin" });
console.log(execFileSync(process.execPath, [join(aws, "scripts/smoke-paired-014.mjs"), join(out, "index.mjs")], { env: smokeEnv, encoding: "utf8" }).trim());
execFileSync("node", ["--check", join(out, "index.mjs")]);
await packageAudioCodecs(out);
// Keep paths and Unix executable modes. -FS removes stale members on rebuild.
const zipEntries = ["index.mjs", ...codecZipEntries];
execFileSync("zip", ["-q", "-9", "-FS", zipPath, ...zipEntries], { cwd: out });
const extractedBytes = (await Promise.all(zipEntries.map(async name => (await readFile(join(out, name))).length))).reduce((a, b) => a + b, 0);
const bytes = await readFile(zipPath);
// Lambda quotas use binary MB: 50 MiB direct upload, 250 MiB extracted.
assert.ok(bytes.length <= 52_428_800, `direct Lambda ZIP too large: ${bytes.length}`);
assert.ok(extractedBytes <= 262_144_000, `extracted Lambda ZIP too large: ${extractedBytes}`);
console.log(JSON.stringify({ architecture: "arm64", extractedBytes, codecZipEntries }));
const artifact = { path: zipPath, architecture: "arm64", extractedBytes, bytes: bytes.length, sha256Hex: sha(bytes), sha256Base64: createHash("sha256").update(bytes).digest("base64"), inputs: inputs.length, sourceTuple, smoke: { options: 204, unauthenticatedRoutes: 5, unconfiguredBatch: "not-handled" } };
await writeFile(join(out, "artifact.json"), JSON.stringify(artifact, null, 2) + "\n");
console.log(JSON.stringify(artifact, null, 2));
