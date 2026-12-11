// @ts-check
// Pure queue selection: safe to import without AWS clients or model startup.

/** @param {{WORKER_POOL?: string, MIN_PRIORITY?: string}} [env] */
export function workerProcessOptions(env = {}) {
  const pool = env.WORKER_POOL ?? "ec2";
  if (pool === "spark") {
    return { leaseMs: 15 * 60_000, provider: "beatsaver", purpose: "backfill", minPriority: 0, maxPriority: 0 };
  }
  if (pool !== "ec2") throw new Error(`invalid WORKER_POOL: ${pool}`);
  const minPriority = Number(env.MIN_PRIORITY ?? 1);
  if (!Number.isFinite(minPriority)) throw new Error("MIN_PRIORITY must be a finite number");
  // Even legacy MIN_PRIORITY=0 cannot admit Spark's priority-zero backfill.
  return { leaseMs: 15 * 60_000, minPriority: Math.max(1, minPriority) };
}
