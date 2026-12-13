// @ts-check
// Pure queue selection: safe to import without AWS clients or model startup.

/** @param {{SPARK_FIRST_WAIT_MS?: string}} env */
export function sparkWaitMs(env) {
  const ms = Number(env.SPARK_FIRST_WAIT_MS ?? 0);
  if (!Number.isInteger(ms) || ms < 0 || ms > 60000) throw new Error("SPARK_FIRST_WAIT_MS must be 0–60000");
  return ms;
}

/** @param {{state:string, provider?:string, enqueuedAt?:string, leaseExpiresAt?:number}} item
 * @param {number} now @param {number} waitMs */
export function readyForEc2(item, now, waitMs) {
  if (item.state === "leased") return (item.leaseExpiresAt ?? Infinity) <= now;
  return item.state === "queued" && (!waitMs || item.provider !== "beatsaver" ||
    !item.enqueuedAt || item.enqueuedAt <= new Date(now - waitMs).toISOString());
}

// The service forwards only its standard claim filters. Apply the pool policy
// here, at the vendor queue boundary, without changing the service contract.
/** @param {ReturnType<typeof import('./index.js').createDynamoQueueStore>} queue
 * @param {string | undefined} pool @param {number} waitMs */
export function workerQueue(queue, pool, waitMs) {
  // Dedicated foreground workers use the service filters below, never EC2 grace or a second claim.
  if (!waitMs || pool === "spark-public") return queue;
  return { ...queue, async claim(/** @type {Parameters<typeof queue.claim>[0]} */ options) {
    if (pool !== "spark") return queue.claim({ ...options, waitMs });
    const foreground = await queue.claim({ leaseMs: options?.leaseMs, now: options?.now, provider: "beatsaver", minPriority: 1 });
    return foreground ?? queue.claim(options);
  } };
}

/** @param {{WORKER_POOL?: string, MIN_PRIORITY?: string}} [env] */
export function workerProcessOptions(env = {}) {
  const pool = env.WORKER_POOL ?? "ec2";
  if (pool === "spark-public") {
    return { leaseMs: 15 * 60_000, provider: "beatsaver", minPriority: 1 };
  }
  if (pool === "spark") {
    return { leaseMs: 15 * 60_000, provider: "beatsaver", purpose: "backfill", minPriority: 0, maxPriority: 0 };
  }
  if (pool !== "ec2") throw new Error(`invalid WORKER_POOL: ${pool}`);
  const minPriority = Number(env.MIN_PRIORITY ?? 1);
  if (!Number.isFinite(minPriority)) throw new Error("MIN_PRIORITY must be a finite number");
  // Even legacy MIN_PRIORITY=0 cannot admit Spark's priority-zero backfill.
  return { leaseMs: 15 * 60_000, minPriority: Math.max(1, minPriority) };
}
