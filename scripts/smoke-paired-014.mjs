// Runs only in the builder's isolated synthetic child environment.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
const { handler } = await import(pathToFileURL(process.argv[2]).href);
assert.equal((await handler({ requestContext: { http: { method: "OPTIONS" } } })).statusCode, 204);
for (const [method, path, headers] of [["GET", "/v1/me", {}], ["GET", "/v1/me/data", {}], ["DELETE", "/v1/me", {}], ["GET", "/v1/me/data", { authorization: "Bearer synthetic-paired-build-admin" }], ["GET", "/v1/workout-recordings", {}]]) {
  const response = await handler({ requestContext: { http: { method } }, rawPath: path, headers });
  assert.equal(response.statusCode, 401, `${method} ${path}: ${JSON.stringify(response)}`);
}
assert.deepEqual(await handler({ source: "aws.batch", detail: { status: "FAILED", jobId: "synthetic-unconfigured" } }), { handled: false });
console.log("Actual Node22-target Lambda import: OPTIONS204; five protected routes401; unconfigured private Batch not-handled. No provider calls or current/production environment changes.");
