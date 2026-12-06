// These manual E2Es overwrote the production browser client's return URLs and
// other settings at both startup and cleanup. C4 approved retiring the entrypoints.
// Check the actual files without ever running a shell, AWS or a live workflow.
import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import { suite, test } from "../scripts/run-tests.js";

suite("Retired production-client-mutating E2Es");
for (const name of ["e2e-music.sh", "e2e-playlists.sh"]) {
  test(`${name} is absent and cannot reset shared sign-in settings`, async () => {
    await assert.rejects(access(new URL(`../ops/${name}`, import.meta.url)), { code: "ENOENT" });
  });
}
