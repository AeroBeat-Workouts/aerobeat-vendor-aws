import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { suite, test } from "../scripts/run-tests.js";
import { createWorkerLauncher } from "../src/launcher.js";

suite("atomic worker launch admission");
function lease() {
  let row;
  return {
    async acquire(owner, expiresAt, now) {
      if (row && row.expiresAt > now) return false;
      row = { owner, expiresAt }; return true;
    },
    async release(owner) { if (row?.owner !== owner) return false; row = undefined; return true; },
  };
}
function fixture({ launchLease = lease(), live = 0, queued = 1, fail, now = () => 1000 } = {}) {
  const runs = [];
  const ec2 = { async send(c) {
    switch (c.constructor.name) {
      case "DescribeInstancesCommand": return { Reservations: [{ Instances: Array.from({ length: live }, () => ({})) }] };
      case "DescribeSubnetsCommand": return { Subnets: [{ SubnetId: "subnet-a" }, { SubnetId: "subnet-b" }] };
      case "RunInstancesCommand": runs.push(c.input); if (fail) throw fail; return { Instances: [{ InstanceId: "i-one" }] };
      default: throw new Error("unexpected EC2 call");
    }
  } };
  return { runs, make: () => createWorkerLauncher({ launchTemplate: "fixture", launchLease, ec2, countQueued: async () => queued, log() {}, now }) };
}

test("six independent Lambda launchers admit one launch, including repeated later joins", async () => {
  const f = fixture();
  const out = await Promise.all(Array.from({ length: 6 }, () => f.make().ensureWorker()));
  assert.equal(out.filter(o => o.launched).length, 1);
  assert.equal(f.runs.length, 1);
  assert.equal((await f.make().ensureWorker()).reason, "launch_in_progress");
  assert.equal(f.runs.length, 1); // EC2 inventory deliberately still reports zero.
});
test("expired dead-owner claim recovers without TTL deletion", async () => {
  const shared = lease(); let at = 1000;
  await shared.acquire("dead-lambda", 2000, at);
  const f = fixture({ launchLease: shared, now: () => at });
  assert.equal((await f.make().ensureWorker()).reason, "launch_in_progress");
  at = 2000;
  assert.equal((await f.make().ensureWorker()).launched, true);
  assert.equal(f.runs.length, 1);
});
test("no backlog and already-live capacity release the unused lease", async () => {
  for (const opts of [{ queued: 0 }, { live: 1 }]) {
    const shared = lease(); const f = fixture({ ...opts, launchLease: shared });
    assert.equal((await f.make().ensureWorker()).launched, false);
    assert.equal(f.runs.length, 0);
    assert.equal(await shared.acquire("next", 10000, 1000), true);
  }
});
test("uncertain EC2 failure retains claim instead of allowing duplicate launch", async () => {
  const f = fixture({ fail: new Error("connection timed out") });
  assert.match((await f.make().ensureWorker()).error, /timed out/);
  assert.equal((await f.make().ensureWorker()).reason, "launch_in_progress");
  assert.equal(f.runs.length, 1);
});
test("capacity fallback remains inside one shared claim", async () => {
  const shared = lease(); let calls = 0;
  const ec2 = { async send(c) {
    if (c.constructor.name === "DescribeInstancesCommand") return { Reservations: [] };
    if (c.constructor.name === "DescribeSubnetsCommand") return { Subnets: [{ SubnetId: "subnet-a" }] };
    if (++calls === 1) throw new Error("Insufficient capacity");
    return { Instances: [{ InstanceId: "i-fallback" }] };
  } };
  const make = () => createWorkerLauncher({ launchTemplate: "fixture", launchLease: shared, ec2, countQueued: async () => 1, log() {} });
  const out = await Promise.all([make().ensureWorker(), make().ensureWorker()]);
  assert.equal(out.filter(o => o.launched).length, 1); assert.equal(calls, 2);
});
test("missing or unavailable shared store fails closed without EC2 writes", async () => {
  assert.throws(() => createWorkerLauncher({}), /shared worker launch lease/);
  const f = fixture({ launchLease: { async acquire() { throw new Error("Dynamo unavailable"); }, async release() {} } });
  assert.match((await f.make().ensureWorker()).error, /Dynamo unavailable/); assert.equal(f.runs.length, 0);
});
test("both intake and nightly compose the same Dynamo-backed pool claim", async () => {
  const source = await readFile(new URL("../src/lambda.js", import.meta.url), "utf8");
  assert.equal((source.match(/createDynamoLaunchLease\(/g) ?? []).length, 1);
  assert.equal((source.match(/launchTemplate: env.WORKER_LAUNCH_TEMPLATE, launchLease/g) ?? []).length, 2);
});
