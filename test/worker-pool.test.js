import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { suite, test } from "../scripts/run-tests.js";
import { workerProcessOptions } from "../src/worker-options.js";
import { countEc2EligibleQueued, createWorkerLauncher } from "../src/launcher.js";

suite("worker pool isolation (offline)");

test("Spark claims only priority-zero BeatSaver backfill regardless of MIN_PRIORITY", async () => {
  const expected = { leaseMs: 900000, provider: "beatsaver", purpose: "backfill", minPriority: 0, maxPriority: 0 };
  assert.deepEqual(workerProcessOptions({ WORKER_POOL: "spark" }), expected);
  assert.deepEqual(workerProcessOptions({ WORKER_POOL: "spark", MIN_PRIORITY: "9" }), expected);
});

test("default and explicit EC2 enforce priority one floor", async () => {
  for (const WORKER_POOL of [undefined, "ec2"]) {
    for (const MIN_PRIORITY of [undefined, "0", "-5", "", "0.5"]) {
      assert.deepEqual(workerProcessOptions({ WORKER_POOL, MIN_PRIORITY }), { leaseMs: 900000, minPriority: 1 });
    }
    assert.deepEqual(workerProcessOptions({ WORKER_POOL, MIN_PRIORITY: "3" }), { leaseMs: 900000, minPriority: 3 });
  }
});

test("unknown pools and non-finite EC2 priorities fail closed", async () => {
  for (const WORKER_POOL of ["", "Spark", "other"]) {
    assert.throws(() => workerProcessOptions({ WORKER_POOL }), /invalid WORKER_POOL/);
  }
  for (const MIN_PRIORITY of ["NaN", "Infinity", "bad"]) {
    assert.throws(() => workerProcessOptions({ MIN_PRIORITY }), /MIN_PRIORITY must be a finite number/);
  }
});

test("EC2 eligible count excludes zero, missing priorities and nonqueued states", async () => {
  assert.equal(countEc2EligibleQueued([
    { state: "queued", priority: 0 }, { state: "queued" },
    { state: "queued", priority: -1 }, { state: "queued", priority: 1 },
    { state: "queued", priority: 5 }, { state: "leased", priority: 5 },
    { state: "done", priority: 5 }, { state: "failed", priority: 5 },
  ]), 2);
});

function fakeLauncher(items) {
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
    countQueued: async () => countEc2EligibleQueued(items), log() {} }) };
}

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

test("worker passes pure pool options and validates before AWS startup (source wiring)", async () => {
  const source = await readFile(new URL("../src/worker.js", import.meta.url), "utf8");
  assert.match(source, /pipeline\.processNext\(processOptions\)/);
  assert.ok(source.indexOf("const processOptions = workerProcessOptions(env)") < source.indexOf("const stores = await createAwsStores"));
});

test("both normal and nightly EC2 launchers use the eligible count (source wiring)", async () => {
  const source = await readFile(new URL("../src/lambda.js", import.meta.url), "utf8");
  assert.equal((source.match(/countQueued: async \(\) => countEc2EligibleQueued\(await stores\.queue\.list\(\)\)/g) ?? []).length, 2);
  assert.match(source, /runNightly\(\{ reconcile, alert, accountRemoval, referrals, dmca, notify \}, options\)/);
});

test("manual Spark wrapper explicitly selects its narrow pool (source wiring)", async () => {
  const source = await readFile(new URL("../ops/spark-backfill.sh", import.meta.url), "utf8");
  assert.match(source, /WORKER_POOL=spark IDLE_MINUTES=10 NO_SHUTDOWN=1/);
});
