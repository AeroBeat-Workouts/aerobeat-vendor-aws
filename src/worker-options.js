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
