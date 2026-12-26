// Nightly default-only reconciliation. No timers, compute or host operations.
// Identity/key functions come from the SAME service source bundled with Lambda.
import { UpdateCommand } from "@aws-sdk/lib-dynamodb";

// One bounded counter in the existing metastore, not a new queue/database.
// Reserve before submission so a crash or overlapping invocation cannot overspend.
export async function reserveNightlyAdmission(doc, table, day, cap) {
  try {
    await doc.send(new UpdateCommand({ TableName: table, Key: { pk: `kv#nightly-default-backfill-budget#${day}` },
      UpdateExpression: "SET exp = :exp ADD #n :one", ConditionExpression: "attribute_not_exists(#n) OR #n < :cap",
      ExpressionAttributeNames: { "#n": "admitted" }, ExpressionAttributeValues: { ":exp": Date.now() + 366 * 86400000, ":one": 1, ":cap": cap } }));
    return true;
  } catch (e) { if (e.name === "ConditionalCheckFailedException") return false; throw e; }
}

function nightlyEmail({ calendar, dailyIssues, staleQueued, expiredLeases, failureCount = 1, failures, error }) {
  const dates = calendar && [calendar.current, calendar.next];
  const affected = dates?.filter(date => dailyIssues?.[date]);
  const unknown = !dates || !dailyIssues || error;
  const missing = affected?.some(date => dailyIssues[date] === "missing");
  const queue = staleQueued || expiredLeases;
  const verdict = unknown ? "AT RISK — The nightly check did not finish."
    : missing ? "BROKEN — A daily playlist is missing or invalid."
    : affected.length ? "AT RISK — Daily song readiness could not be confirmed."
    : queue ? "AT RISK — Song preparation may be delayed."
    : "AT RISK — Background song preparation needs attention.";
  const impact = unknown ? "Daily availability is unknown. This is not a confirmed outage."
    : missing ? "A daily workout may be unavailable."
    : affected.length ? "Some daily songs may not load."
    : "Default daily song checks passed. Other songs may take longer to become available. This check does not cover workout variants.";
  const actions = [];
  if (unknown) actions.push("Investigate the interrupted check and verify both daily playlists.");
  else if (affected.length) actions.push("Verify the schedule and song files for the affected dates now.");
  if (queue) actions.push("Check queue timestamps and whether workers are processing songs.");
  if (!unknown && failureCount > staleQueued + expiredLeases) actions.push("Check the nightly report for song or worker errors.");
  const count = n => n.toLocaleString("en-US");
  const lines = [verdict, `Affected dates: ${unknown ? "unknown" : affected.join(", ") || "none identified"}${dates ? ` (checked: ${dates.join(", ")})` : ""}.`,
    `Athletes: ${impact}`, `AeroBeat backend team: ${actions.join(" ")}`,
    `Findings this run: ${count(failureCount)}. These are not failed workouts.`];
  if (staleQueued) lines.push(`Queued over 30 minutes or missing a valid timestamp: ${count(staleQueued)}.`);
  if (expiredLeases) lines.push(`Expired worker leases: ${count(expiredLeases)}.`);
  const details = failures ?? [error ?? "Unexpected reconciliation failure"];
  const sample = details.length < failureCount ? `First ${details.length} findings:\n` : "";
  return `${lines.join("\n")}\n\nTechnical details:\n${sample}${details.join("\n")}`;
}

// Shared by ordinary readiness failures and unexpected controller exceptions.
export function createNightlyAlert({ notify, log = console.error }) {
  return async reportOrError => {
    const report = reportOrError instanceof Error
      ? { reconciled: false, failureCount: 1, failures: [reportOrError.message], error: reportOrError.message }
      : reportOrError;
    log(JSON.stringify({ level: "alert", nightlyBackfill: report }));
    if (notify) await notify.opsNightly({ text: nightlyEmail(report) });
    return report;
  };
}

// Existing nightly controller extracted for its error/dry-run regression checks.
export async function runNightly({ reconcile, alert, referrals, dmca, notify, accountRemoval }, options = {}) {
  let backfill;
  try { backfill = await reconcile(options); }
  catch (error) {
    backfill = { checkedAt: new Date().toISOString(), reconciled: false, failureCount: 1, failures: [String(error.message)], error: String(error.message) };
    if (!options.dryRun) await alert(backfill);
  }
  if (options.dryRun) return { backfill };
  return { backfill, accountRemovals: accountRemoval ? await accountRemoval.resume() : null, referrals: referrals ? await referrals.run() : null, dmca: dmca ? await dmca.run() : null, notify: notify ? await notify.deliver() : null };
}

export const STATE_KEY = "nightly-default-backfill";
export const BATCH_CAP = 8;
const key = r => `${r.provider}:${String(r.mapId).toLowerCase()}`;
const nextDay = d => new Date(Date.parse(`${d}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
const hex = x => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);

// Pipeline.submit normally requeues terminal jobs. Nightly must preserve them,
// including a terminal row discovered after its initial queue snapshot.
export function preserveTerminalJobs(queue) {
  return { ...queue, async enqueue(spec) {
    const old = await queue.findByKey(spec.intermediateKey);
    return old ?? queue.enqueue(spec);
  } };
}

export function createNightlyBackfill({ identity, analyzedFingerprint, workerIdentity, keysFor, catalogRows,
  catalog, blobs, queue, pipeline, playlists, settings, kv, eligible, takenDown,
  getJson, launch, alert, reserveAdmission, now = Date.now, timeBudgetMs = 180000, inspectCap = 128 }) {
  const target = JSON.stringify(identity);
  return async function run({ dryRun = false, budgetMs = timeBudgetMs } = {}) {
    const started = now(), deadline = started + Math.min(timeBudgetMs, Math.max(0, budgetMs));
    const report = { identity, dryRun, checkedAt: new Date(started).toISOString(), deadline: new Date(deadline).toISOString(),
      queued: 0, submitted: 0, nightlyBudgetExhausted: false, joined: 0, ready: 0, excluded: 0, inspected: 0, pending: 0, failures: [], failureCount: 0, reconciled: false };
    const fail = (message) => { report.failureCount++; if (report.failures.length < 16) report.failures.push(message); };
    report.dailyIssues = {};
    report.staleQueued = report.expiredLeases = 0;
    const dailyFailure = (dates, message, issue = "unverified") => {
      for (const date of dates) report.dailyIssues[date] = issue;
      fail(message);
    };
    const within = () => now() < deadline;
    // Daily readiness and admission share one availability result per song/run.
    // Do not retain stale provider results across nightly invocations.
    const eligibility = new Map();
    const isEligible = (ref, until) => {
      const id = key(ref);
      if (!eligibility.has(id)) eligibility.set(id, eligible(ref, until));
      return eligibility.get(id);
    };
    const cfg = await settings.all();
    const day = await playlists.today(), tomorrow = nextDay(day);
    const hour = Number(cfg["daily.releaseHourUtc"] ?? 5);
    report.calendar = { current: day, next: tomorrow, currentRelease: new Date(Date.parse(`${day}T00:00:00Z`) + hour * 3600000).toISOString(),
      nextRelease: new Date(Date.parse(`${tomorrow}T00:00:00Z`) + hour * 3600000).toISOString() };
    const priorityRefs = new Map(), dailyDates = new Map();
    // Resolve exact calendar owners, never the archive fallback or assumed daily IDs.
    for (const date of [tomorrow, day]) {
      const id = await playlists.store.getDay(date);
      const p = id ? await playlists.store.get(id) : null;
      if (!p || p.status !== "scheduled" || p.date !== date || !p.songs?.length) {
        dailyFailure([date], `${date === day ? "current release missed" : "next release not ready"}: ${date} missing scheduled calendar owner`, "missing"); continue;
      }
      for (const ref of p.songs) {
        priorityRefs.set(key(ref), ref);
        dailyDates.set(key(ref), [...(dailyDates.get(key(ref)) ?? []), date]);
      }
    }
    const rows = await catalogRows();
    const latest = new Map();
    for (const row of rows) {
      const old = latest.get(key(row));
      if (!old || String(row.createdAt) > String(old.createdAt)) latest.set(key(row), row);
    }
    // Reserve admission time: a slow deployed GET must not starve every later night's repair.
    const readinessDeadline = Math.min(deadline, started + 60000);
    // Slow deployed metadata reads must not consume every later song's probe budget.
    // Check at most four songs together, keeping the same shared 60-second limit.
    const checkReadiness = async ref => {
      const dates = dailyDates.get(key(ref));
      if (now() >= readinessDeadline) { dailyFailure(dates, "readiness deadline exhausted; unchecked daily songs are NOT ready"); return; }
      const path = `/v1/maps/${encodeURIComponent(ref.provider)}/${encodeURIComponent(ref.mapId)}`;
      try {
        if (ref.provider !== "beatsaver" || await takenDown(ref) || !await isEligible(ref, readinessDeadline)) throw new Error("not an available public song");
        const metadata = await getJson(path, readinessDeadline);
        if (metadata.cache !== "hit" || metadata.provider !== ref.provider || metadata.mapId !== ref.mapId || !hex(metadata.chartKey) || !hex(metadata.packageSha256)) throw new Error("invalid metadata/cache miss");
        // The stored record binds the GET to this runtime's default, not merely any cached chart.
        const record = await catalog.getChart(metadata.chartKey);
        // Public BeatSaver lookup prefers an analyzed base, then falls back to legacy.
        const analyzed = analyzedFingerprint && record?.generatorFingerprint === analyzedFingerprint;
        if (!record || (!analyzed && record.generatorFingerprint !== identity.generatorFingerprint) || record.converterFingerprint !== identity.converterFingerprint) throw new Error("metadata default identity mismatch");
        const pkg = await getJson(`${path}/package`, readinessDeadline);
        if (pkg.schema !== "aerobeat/generated-converted-charts" || pkg.version !== 1 || !pkg.packages?.length || pkg.packages.some(p => !p?.package || typeof p.package !== "object")) throw new Error("invalid converted package");
      } catch (e) { dailyFailure(dates, `${dates.includes(day) ? "current release missed; " : ""}readiness ${key(ref)} [${dates.join(",")}]: ${e.message}`); }
    };
    const readinessRefs = [...priorityRefs.values()];
    for (let i = 0; i < readinessRefs.length; i += 4) {
      await Promise.all(readinessRefs.slice(i, i + 4).map(checkReadiness));
    }
    const previous = await kv.get(STATE_KEY);
    const same = previous?.target === target;
    const compatible = workerIdentity?.generatorFingerprint === identity.generatorFingerprint && workerIdentity?.converterFingerprint === identity.converterFingerprint && workerIdentity?.minPriority === 0;
    if (!compatible) fail("worker pins/priority incompatible or unknown; no bulk admission");
    // Calendar songs first even when a previous catalog scan already completed.
    const refs = new Map([...latest.values()].map(r => [key(r), r]));
    for (const p of await playlists.store.all()) if (p.status === "scheduled") for (const ref of p.songs ?? []) refs.set(key(ref), ref);
    const dailyRefs = [...priorityRefs.values()];
    const general = [...refs.values()].filter(r => !priorityRefs.has(key(r))).sort((a, b) => key(a).localeCompare(key(b)));
    const cursor = same ? (previous.cursor ?? 0) : 0;
    const sweep = !same || !previous.reconciled;
    let position = cursor, pending = same ? (previous.cyclePending ?? false) : false;
    const jobs = await queue.list();
    for (const item of jobs) {
      if (item.state === "queued" && (!Number.isFinite(Date.parse(item.enqueuedAt)) || started - Date.parse(item.enqueuedAt) > 1800000)) {
        report.staleQueued++;
        fail(`stale queued ${item.id}`);
      }
      if (item.state === "leased" && item.leaseExpiresAt <= started) {
        report.expiredLeases++;
        fail(`stale worker lease ${item.id}`);
      }
    }
    async function inspect(ref) {
      report.inspected++;
      if (ref.provider !== "beatsaver" || await takenDown(ref) || !await isEligible(ref, deadline)) { report.excluded++; return; }
      const row = latest.get(key(ref));
      const keys = row?.inputDigest ? keysFor(ref, row.inputDigest) : null;
      const record = keys ? await catalog.getChart(keys.chartKey) : null;
      if (record) {
        if (await blobs.has(record.packageBlobKey)) { report.ready++; return; }
        report.pending++; pending = true;
        fail(`${key(ref)}: catalog record has missing package blob; operator repair required`);
        return; // submit treats an existing record as done; it cannot repair this case
      }
      report.pending++; pending = true;
      const old = keys ? (jobs.find(j => j.intermediateKey === keys.intermediateKey) ?? await queue.findByKey(keys.intermediateKey)) : null;
      if (old) {
        if (old.state === "queued" || old.state === "leased") report.joined++;
        else fail(`${key(ref)}: terminal/unknown job ${old.id} (${old.state}); operator action required`);
        return;
      }
      if (!compatible || dryRun) return;
      try {
        // Atomic existing-metastore counter is charged BEFORE submit. Retries,
        // overlapping invocations and interrupted runs cannot exceed eight/night.
        if (!await reserveAdmission(day, BATCH_CAP)) { report.nightlyBudgetExhausted = true; return; }
        report.submitted++;
        const out = await pipeline.submit(ref, {}, { priority: 0, purpose: "backfill" });
        if (out.state === "done" && out.record) {
          if (await blobs.has(out.record.packageBlobKey)) report.ready++;
          else fail(`${key(ref)}: submit found a catalog record with missing package blob; operator repair required`);
        }
        else if (out.state === "queued" || out.state === "leased") {
          if (out.fresh) report.queued++; else report.joined++;
        } else fail(`${key(ref)}: job ${out.jobId} ${out.state}; not resubmitted`);
      } catch (e) { fail(`${key(ref)}: ${e.code ?? "submit"}: ${e.message}`); }
    }
    for (const ref of dailyRefs) {
      if (!within() || report.inspected >= inspectCap || report.submitted >= BATCH_CAP || report.nightlyBudgetExhausted) break;
      await inspect(ref);
    }
    if (sweep) while (position < general.length && within() && report.inspected < inspectCap && report.submitted < BATCH_CAP && !report.nightlyBudgetExhausted) {
      await inspect(general[position]);
      if (!report.nightlyBudgetExhausted) position++;
    }
    const dailyComplete = report.inspected >= dailyRefs.length;
    const end = (!sweep || position >= general.length) && dailyComplete;
    report.remainingCatalog = Math.max(0, general.length - position);
    report.catalogTotal = general.length;
    report.cursor = end ? 0 : position;
    report.bounded = !end || report.nightlyBudgetExhausted;
    // Launch also retries a previous night's queued work; dry mode never launches.
    if (!dryRun && compatible && (report.queued || jobs.some(j => j.state === "queued"))) {
      report.worker = launch ? await launch() : { error: "no existing EC2 launcher configured" };
      if (report.worker?.error) fail(`worker launch failed: ${report.worker.error}`);
    }
    report.reconciled = compatible && end && !pending && report.failureCount === 0;
    if (!dryRun) {
      const progress = compatible ? { target, cursor: report.cursor, cyclePending: end ? false : pending, reconciled: report.reconciled,
        lastReconciledIdentity: report.reconciled ? identity : previous?.lastReconciledIdentity ?? null } : previous ?? {};
      await kv.put(STATE_KEY, { ...progress, lastCheckedAt: report.checkedAt, lastReport: report }, 366 * 86400);
      if (report.failureCount) await alert(report);
    }
    return report;
  };
}
