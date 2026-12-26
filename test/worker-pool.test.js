import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { suite, test } from "../scripts/run-tests.js";
import { sparkWaitMs } from "../src/worker-options.js";
import { countEc2EligibleQueued, createWorkerLauncher } from "../src/launcher.js";

suite("worker pool isolation (offline)");

test("Spark wait defaults to zero and is bounded to one minute", async () => {
  assert.equal(sparkWaitMs({}), 0);
  assert.equal(sparkWaitMs({ SPARK_FIRST_WAIT_MS: "60000" }), 60000);
  for (const value of ["-1", "60001", "1.5", "bad"]) assert.throws(() => sparkWaitMs({ SPARK_FIRST_WAIT_MS: value }));
});

test("EC2 eligible count excludes zero, missing priorities and inactive states", async () => {
  assert.equal(countEc2EligibleQueued([
    { state: "queued", priority: 0 }, { state: "queued" },
    { state: "queued", priority: -1 }, { state: "queued", priority: 1 },
    { state: "queued", priority: 5 }, { state: "leased", priority: 5 },
    { state: "done", priority: 5 }, { state: "failed", priority: 5 },
  ]), 2);
});

const now = Date.parse("2026-12-13T17:00:00Z");
const fresh = { provider: "beatsaver", priority: 1, state: "queued", enqueuedAt: new Date(now).toISOString() };

test("EC2 eligibility before/at cutoff, private intake and lease expiry", async () => {
  const leased = { ...fresh, state: "leased", leaseExpiresAt: now + 1 };
  for (const [item, time, expected] of [[fresh, now + 29999, 0], [fresh, now + 30000, 1],
    [leased, now, 0], [leased, now + 1, 1], [{ ...leased, priority: 0 }, now + 1, 0],
    [{ ...fresh, enqueuedAt: undefined }, now, 1], [{ ...fresh, provider: "upload" }, now, 1],
    [{ ...fresh, provider: "youtube" }, now, 1]]) {
    assert.equal(countEc2EligibleQueued([item], { now: time, waitMs: 30000 }), expected);
  }
  assert.equal(countEc2EligibleQueued([fresh], { now, waitMs: 0 }), 1);
});

function fakeLauncher(items, options) {
  const commands = [];
  const ec2 = { async send(command) {
    commands.push(command.constructor.name);
    switch (command.constructor.name) {
      case "DescribeInstancesCommand": return { Reservations: [] };
      case "DescribeSubnetsCommand": return { Subnets: [{ SubnetId: "subnet-fixture" }] };
      case "RunInstancesCommand": return { Instances: [{ InstanceId: "i-fixture" }] };
      default: throw new Error("unexpected command");
    }
  } };
  return { commands, launcher: createWorkerLauncher({ launchTemplate: "fixture", ec2,
    launchLease: { async acquire() { return true; }, async release() { return true; } },
    countQueued: async () => countEc2EligibleQueued(items, options), log() {} }) };
}

test("a lone delayed job wakes without another enqueue unless Spark claimed it", async () => {
  const clock = { now, waitMs: 30000 };
  const { launcher } = fakeLauncher([fresh], clock);
  assert.equal((await launcher.ensureWorker()).launched, false);
  clock.now += 60000;
  const active = { ...fresh, state: "leased", leaseExpiresAt: clock.now + 1000 };
  const busy = fakeLauncher([active], clock);
  assert.equal((await busy.launcher.ensureWorker()).launched, false);
  assert.equal((await launcher.ensureWorker()).launched, true);
  clock.now += 1000;
  assert.equal((await busy.launcher.ensureWorker()).launched, true);
});

test("priority-zero-only backlog cannot launch an EC2 worker", async () => {
  const { launcher, commands } = fakeLauncher([{ state: "queued", priority: 0 }]);
  assert.deepEqual(await launcher.ensureWorker(), { launched: false, queued: 0, live: 0 });
  assert.deepEqual(commands, ["DescribeInstancesCommand"]);
});

test("eligible athlete backlog still launches via the existing EC2 path", async () => {
  const { launcher, commands } = fakeLauncher([{ state: "queued", priority: 0 }, { state: "queued", priority: 1 }]);
  assert.deepEqual(await launcher.ensureWorker(), { launched: true, queued: 1, live: 0, instanceId: "i-fixture" });
  assert.deepEqual(commands, ["DescribeInstancesCommand", "DescribeSubnetsCommand", "RunInstancesCommand"]);
});

test("queue recheck and nightly use the eligible count, not request-time launches", async () => {
  const source = await readFile(new URL("../src/lambda.js", import.meta.url), "utf8");
  assert.match(source, /countEc2EligibleQueued\(await stores\.queue\.list\(\), \{ waitMs \}\)/);
  assert.equal((source.match(/\bcountQueued\b/g) ?? []).length, 3);
  assert.match(source, /!event.requestContext && event.job === "queue-recheck" && event.source !== "aws.batch"/);
  assert.doesNotMatch(source, /onQueued:\s*launcher/);
});
