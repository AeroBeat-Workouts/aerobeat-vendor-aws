// @ts-nocheck
// POSTs never launch EC2; the one-minute queue recheck does (aerobeat-web-assembly-0h53s.1).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { suite, test } from "../scripts/run-tests.js";
import { createWorkerLauncher, countEc2EligibleQueued } from "../src/launcher.js";
import { createDynamoLaunchLease } from "../src/launch-lease.js";

suite("queue recheck launch");
function fixture() {
  let row, at = 0; const runs = [], state = { live: 0, describeFails: 0, runFails: 0 };
  const denied = () => Object.assign(new Error("denied"), { name: "ConditionalCheckFailedException" });
  const doc = { async send(c) {
    if (c.constructor.name.startsWith("Put")) { if (row && row.expiresAt > c.input.ExpressionAttributeValues[":now"]) throw denied(); row = c.input.Item; }
    else { if (row?.owner !== c.input.ExpressionAttributeValues[":owner"]) throw denied(); row = undefined; }
    return {};
  } };
  const ec2 = { async send(c) {
    const n = c.constructor.name;
    if (n.startsWith("DescribeInstances")) { if (state.describeFails-- > 0) throw new Error("throttled"); return { Reservations: [{ Instances: Array(state.live).fill({}) }] }; }
    if (n.startsWith("DescribeSubnets")) return { Subnets: [{ SubnetId: "s" }] };
    runs.push(at); if (state.runFails-- > 0) throw new Error("timed out"); return { Instances: [{ InstanceId: "i" }] };
  } };
  const queue = [{ state: "queued", priority: 1, provider: "beatsaver" }, { state: "queued", priority: 0, provider: "beatsaver" }];
  // Each recheck may run in a different Lambda container: a new launcher every time.
  const recheck = (t) => { at = t; return createWorkerLauncher({ launchTemplate: "t", launchLease: createDynamoLaunchLease({ table: "meta", doc }), ec2, countQueued: async () => countEc2EligibleQueued(queue), log() {}, now: () => at }).ensureWorker(); };
  return { runs, state, queue, recheck };
}

test("a missed recheck is covered by the next one", async () => {
  const f = fixture(); assert.equal((await f.recheck(120_000)).launched, true); assert.equal(f.runs.length, 1);
});
test("a recheck that fails before launching is retried by the next one", async () => {
  const f = fixture(); f.state.describeFails = 1;
  assert.match((await f.recheck(0)).error, /throttled/); assert.equal(f.runs.length, 0);
  assert.equal((await f.recheck(60_000)).launched, true); assert.equal(f.runs.length, 1);
});
test("a failed launch attempt is retried only after the five-minute lease", async () => {
  const f = fixture(); f.state.runFails = 1;
  assert.match((await f.recheck(0)).error, /timed out/);
  for (const t of [60_000, 240_000]) assert.equal((await f.recheck(t)).reason, "launch_in_progress");
  assert.equal(f.runs.length, 1);
  assert.equal((await f.recheck(300_000)).launched, true); assert.equal(f.runs.length, 2);
});
test("overlapping and repeated rechecks launch one worker", async () => {
  const f = fixture(); const out = await Promise.all([f.recheck(0), f.recheck(0)]);
  assert.equal(out.filter((o) => o.launched).length, 1);
  await f.recheck(60_000); assert.equal(f.runs.length, 1, "lease covers EC2 inventory lag");
  f.state.live = 1; await f.recheck(300_000); assert.equal(f.runs.length, 1, "a live worker blocks another");
});
test("backfill alone never launches", async () => {
  const f = fixture(); f.queue.shift(); assert.equal((await f.recheck(0)).launched, false); assert.equal(f.runs.length, 0);
});
test("Lambda wires athlete launches to the recheck only", async () => {
  const source = await readFile(new URL("../src/lambda.js", import.meta.url), "utf8");
  assert.equal(source.includes("onQueued"), false);
  assert.match(source, /event\.job === "queue-recheck"[^\n]*\n\s*return launcher \? launcher\.ensureWorker\(\)/);
  const rule = JSON.parse(await readFile(new URL("../ops/queue-recheck.json", import.meta.url), "utf8")).Resources.QueueRecheck.Properties;
  assert.equal(rule.ScheduleExpression, "rate(1 minute)"); assert.equal(rule.State, "ENABLED");
});
