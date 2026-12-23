import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { suite, test } from "../scripts/run-tests.js";
import { workerProcessOptions, sparkWaitMs, workerQueue } from "../src/worker-options.js";
import { createDynamoQueueStore } from "../src/index.js";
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

const now = Date.parse("2026-12-13T17:00:00Z");
const fresh = { id: "public", provider: "beatsaver", priority: 1, state: "queued", enqueuedAt: new Date(now).toISOString() };
const background = { ...fresh, id: "low", priority: 0, payload: { purpose: "backfill" } };
const privateJobs = ["upload", "youtube"].map(provider => ({ ...fresh, provider, id: provider, priority: 3 }));

async function claim(pool, items, time = now, waitMs = 30000) {
  const scans = [], writes = [];
  const queue = createDynamoQueueStore({ table: "offline", doc: { async send(command) {
    const input = command.input;
    if (command.constructor.name === "ScanCommand") { scans.push(input); return { Items: items }; }
    assert.equal(command.constructor.name, "UpdateCommand");
    const item = items.find(row => row.id === input.Key.id);
    const filter = scans.at(-1).FilterExpression;
    if (item.state === "leased") {
      assert.equal(input.ConditionExpression, `${filter} AND #s = :l AND leaseId = :old`);
      assert.ok(item.leaseId);
      assert.equal(input.ExpressionAttributeValues[":old"], item.leaseId);
    } else {
      assert.equal(input.ConditionExpression, `${filter} AND #s = :q`);
    }
    writes.push(input);
    return { Attributes: item };
  } } });
  const result = await workerQueue(queue, pool, waitMs).claim({ ...workerProcessOptions({ WORKER_POOL: pool }), now: time });
  return { result, scans, writes };
}

test("dedicated Spark accepts only foreground BeatSaver and never falls back", async () => {
  const expired = { ...fresh, state: "leased", leaseId: "previous-worker", leaseExpiresAt: now };
  const excluded = [...privateJobs, background].flatMap(item => [item, { ...item, state: "leased", leaseExpiresAt: now }]);
  for (const wait of [0, 30000]) {
    for (const item of [fresh, expired]) {
      const { result, writes } = await claim("spark-public", [...excluded, item], now, wait);
      assert.equal(result, item);
      assert.equal(writes[0].ExpressionAttributeValues[":provider"], "beatsaver");
      assert.equal(writes[0].ExpressionAttributeValues[":minp"], 1);
    }
    const idle = await claim("spark-public", [...excluded, { ...expired, leaseExpiresAt: now + 1 }], now, wait);
    assert.equal(idle.result, null);
    assert.equal(idle.scans.length, 1);
    assert.equal(idle.writes.length, 0);
  }
});

test("opt-in Spark claims public foreground first; never uploads or relay, even on fallback", async () => {
  assert.equal(sparkWaitMs({}), 0);
  assert.equal(sparkWaitMs({ SPARK_FIRST_WAIT_MS: "30000" }), 30000);
  for (const value of ["-1", "60001", "1.5", "bad"]) assert.throws(() => sparkWaitMs({ SPARK_FIRST_WAIT_MS: value }));
  const all = [...privateJobs, background, fresh];
  assert.equal((await claim("spark", all, now, 0)).result, background);
  const { result, writes } = await claim("spark", all);
  assert.equal(result, fresh);
  assert.match(writes[0].ConditionExpression, /#provider = :provider/);
  assert.equal(writes[0].ExpressionAttributeValues[":provider"], "beatsaver");
  assert.equal(writes[0].ExpressionAttributeValues[":minp"], 1);
  assert.equal((await claim("spark", [...privateJobs, background])).result, background);
  assert.equal((await claim("spark", privateJobs)).writes.length, 0);
});

test("running EC2 and launch count agree before/at cutoff, private intake and lease expiry", async () => {
  const leased = { ...fresh, state: "leased", leaseId: "previous-worker", leaseExpiresAt: now + 1 };
  for (const [item, time, expected] of [[fresh, now + 29999, false], [fresh, now + 30000, true],
    [leased, now, false], [leased, now + 1, true], [background, now + 60000, false],
    ...privateJobs.map(item => [item, now, true])]) {
    const { result, writes } = await claim("ec2", [item], time);
    assert.equal(result, expected ? item : null);
    assert.equal(countEc2EligibleQueued([item], { now: time, waitMs: 30000 }), Number(expected));
    if (expected) {
      assert.match(writes[0].ConditionExpression, /enqueuedAt <= :cutoff/);
      assert.equal(writes[0].ExpressionAttributeValues[":cutoff"], new Date(time - 30000).toISOString());
    }
  }
  assert.equal((await claim("ec2", [fresh], now, 0)).result, fresh);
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

test("worker passes pure pool options and validates before AWS startup (source wiring)", async () => {
  const source = await readFile(new URL("../src/worker.js", import.meta.url), "utf8");
  assert.match(source, /pipeline\.processNext\(processOptions\)/);
  assert.ok(source.indexOf("const processOptions = workerProcessOptions(env)") < source.indexOf("const stores = await createAwsStores"));
});

test("both normal and nightly EC2 launchers use the eligible count (source wiring)", async () => {
  const source = await readFile(new URL("../src/lambda.js", import.meta.url), "utf8");
  assert.match(source, /const countQueued = async \(\) => countEc2EligibleQueued\(await stores\.queue\.list\(\), \{ waitMs \}\)/);
  assert.equal((source.match(/^    countQueued[, ]/gm) ?? []).length, 2);
  assert.match(source, /!event.requestContext && event.job === "queue-recheck"/);
  assert.match(source, /runNightly\(\{ reconcile, alert, accountRemoval, referrals, dmca, notify \}, options\)/);
});

test("deployment keeps EC2 foreground-only and grants only the private minute rule", async () => {
  const template = await readFile(new URL("../ops/worker-template.sh", import.meta.url), "utf8");
  assert.match(template, /^WORKER_POOL=ec2\nMIN_PRIORITY=1\nSPARK_FIRST_WAIT_MS=\$\{SPARK_FIRST_WAIT_MS:-0\}$/m);
  const { Resources } = JSON.parse(await readFile(new URL("../ops/queue-recheck.json", import.meta.url), "utf8"));
  const rule = Resources.QueueRecheck.Properties;
  assert.equal(rule.ScheduleExpression, "rate(1 minute)");
  assert.equal(rule.State, "ENABLED");
  assert.equal(rule.Targets.length, 1);
  assert.match(rule.Targets[0].Arn["Fn::Sub"], /:function:aerobeat-api$/);
  assert.deepEqual(JSON.parse(rule.Targets[0].Input), { job: "queue-recheck" });
  assert.deepEqual(Resources.QueueRecheckPermission.Properties, {
    FunctionName: "aerobeat-api", Action: "lambda:InvokeFunction", Principal: "events.amazonaws.com",
    SourceArn: { "Fn::GetAtt": ["QueueRecheck", "Arn"] },
  });
});

test("manual Spark wrapper explicitly selects its narrow pool (source wiring)", async () => {
  const source = await readFile(new URL("../ops/spark-backfill.sh", import.meta.url), "utf8");
  assert.match(source, /WORKER_POOL=spark IDLE_MINUTES=10 NO_SHUTDOWN=1/);
});
