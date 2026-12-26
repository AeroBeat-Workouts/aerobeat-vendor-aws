// @ts-check
// Starts an AWS GPU worker when queued work needs one.
//
// Policy (Derrick, 2026-11-30): GPUs cost money only while working. A worker starts
// when new work is queued and none is running, and turns itself off after 10 idle
// minutes. Keep minQueued at one so a single eligible request can wake EC2.

import { EC2Client, RunInstancesCommand, DescribeInstancesCommand, DescribeSubnetsCommand } from "@aws-sdk/client-ec2";
import { randomUUID } from "node:crypto";
import { readyForEc2 } from "./worker-options.js";

/** Count only work the EC2 pool can claim; priority-zero backfill belongs to Spark.
 * @param {Array<{state: string, priority?: number, provider?: string, enqueuedAt?: string, leaseExpiresAt?: number}>} items
 * @param {{now?: number, waitMs?: number}} [options]
 */
export function countEc2EligibleQueued(items, { now = Date.now(), waitMs = 0 } = {}) {
  return items.filter((item) => (item.priority ?? 0) >= 1 && readyForEc2(item, now, waitMs)).length;
}

/**
 * @param {{launchTemplate: string, launchLease: {acquire: (owner: string, expiresAt: number, now: number) => Promise<boolean>, release: (owner: string) => Promise<boolean>}, countQueued: () => Promise<number>, minQueued?: number, maxWorkers?: number, instanceTypes?: string[], ec2?: EC2Client, log?: (m: string) => void, now?: () => number}} o
 * instanceTypes: tried in order (cheapest first), each across every zone; GPU capacity in
 * us-east-1 runs out regularly.
 */
export function createWorkerLauncher({ launchTemplate, launchLease, countQueued, minQueued = 1, maxWorkers = 1, instanceTypes = ["g6.xlarge", "g5.xlarge", "g4dn.xlarge"], ec2 = new EC2Client({}), log = console.log, now = Date.now }) {
  if (!launchLease) throw new Error("shared worker launch lease is required");
  // Longer than the installed Lambda's 240s lifetime. Retain after any launch
  // attempt: even a timed-out response may have started an instance, and EC2's
  // instance inventory is eventually consistent. Expiry recovers a dead owner.
  const leaseMs = 300_000;
  async function running() {
    const r = await ec2.send(new DescribeInstancesCommand({
      Filters: [
        { Name: "tag:project", Values: ["aerobeat"] },
        { Name: "tag:role", Values: ["aerobeat-worker"] },
        { Name: "instance-state-name", Values: ["pending", "running"] },
      ],
    }));
    return (r.Reservations ?? []).flatMap((x) => x.Instances ?? []).length;
  }

  return {
    /** Start a worker if the queue warrants one. Never throws: a failed launch leaves work queued. */
    async ensureWorker() {
      const owner = randomUUID();
      let acquired = false;
      let attempted = false;
      try {
        const at = now();
        acquired = await launchLease.acquire(owner, at + leaseMs, at);
        if (!acquired) return { launched: false, reason: "launch_in_progress" };
        const [queued, live] = await Promise.all([countQueued(), running()]);
        if (queued < minQueued || live >= maxWorkers) return { launched: false, queued, live };
        // GPU capacity varies by zone; try each default subnet until one has room.
        const subnets = ((await ec2.send(new DescribeSubnetsCommand({ Filters: [{ Name: "default-for-az", Values: ["true"] }] }))).Subnets ?? [])
          .map((x) => /** @type {string} */ (x.SubnetId)).sort(() => Math.random() - 0.5);
        let r = null; let lastErr = null;
        outer: for (const InstanceType of instanceTypes) for (const SubnetId of subnets) {
          try {
            attempted = true;
            r = await ec2.send(new RunInstancesCommand({
          LaunchTemplate: { LaunchTemplateName: launchTemplate, Version: "$Latest" },
          SubnetId, InstanceType,
          MinCount: 1, MaxCount: 1,
          TagSpecifications: [
            { ResourceType: "instance", Tags: [{ Key: "project", Value: "aerobeat" }, { Key: "role", Value: "aerobeat-worker" }, { Key: "Name", Value: "aerobeat-worker" }] },
            { ResourceType: "volume", Tags: [{ Key: "project", Value: "aerobeat" }] },
          ],
            }));
            break outer;
          } catch (e) {
            lastErr = e;
            if (!/capacity|not supported/i.test(/** @type {Error} */ (e).message)) throw e;
          }
        }
        if (!r) throw lastErr ?? new Error("no subnet available");
        const id = r.Instances?.[0]?.InstanceId;
        log(`launched worker ${id} (queued ${queued})`);
        return { launched: true, queued, live, instanceId: id };
      } catch (e) {
        log(`worker launch failed: ${/** @type {Error} */ (e).message}`);
        return { launched: false, error: /** @type {Error} */ (e).message };
      } finally {
        if (acquired && !attempted) {
          await launchLease.release(owner).catch((e) => log(`worker launch lease release failed: ${e.message}`));
        }
      }
    },
  };
}
