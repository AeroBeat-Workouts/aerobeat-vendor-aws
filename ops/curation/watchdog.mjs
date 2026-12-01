// Curation watchdog: is the daily calendar a month ahead, and did the Leads do their work?
// Reads the deployed API with the admin token. Prints one JSON verdict; exit code 0 ok,
// 1 warn (Coordinator), 2 alert (Derrick), 3 emergency. Run daily (DSH schedule).
//
//   AWS_PROFILE=aerobeat node ops/curation/watchdog.mjs
import { SecretsManagerClient, GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";

const B = process.env.API ?? "https://api.aerobeat-workouts.com";
const token = (await new SecretsManagerClient({ region: "us-east-1" }).send(new GetSecretValueCommand({ SecretId: "aerobeat-admin-token" }))).SecretString;
const get = async (p) => (await fetch(`${B}${p}`, { headers: { authorization: `Bearer ${token}` } })).json();
const settings = await get("/v1/admin/settings");
const cal = await get("/v1/admin/calendar");
const { playlists } = await get("/v1/admin/playlists");
const warn = Number(settings["curation.warnDays"] ?? 21), alert = Number(settings["curation.alertDays"] ?? 14), emergency = Number(settings["curation.emergencyDays"] ?? 7);

const problems = [];
for (const p of playlists) {
  const lastEvent = p.log?.at(-1);
  const ageDays = lastEvent ? (Date.now() - Date.parse(lastEvent.at)) / 86_400_000 : 0;
  const trips = (p.log ?? []).filter((l) => l.to === "changes_requested").length;
  if (p.status === "submitted" && ageDays > 2) problems.push(`${p.id}: waiting for review ${ageDays.toFixed(1)} days`);
  if (p.status === "changes_requested" && ageDays > 2) problems.push(`${p.id}: curator has not resubmitted for ${ageDays.toFixed(1)} days`);
  if (trips >= 3) problems.push(`${p.id}: ${trips} review round trips — needs a human`);
  if (p.status === "scheduled" && !(p.log ?? []).some((l) => l.to === "approved" && l.evidence)) problems.push(`${p.id}: scheduled without review evidence`);
  if (p.status === "derrick_pending" && ageDays > 3) problems.push(`${p.id}: waiting for Derrick ${ageDays.toFixed(1)} days`);
}
const level = cal.bufferDays < emergency ? "emergency" : cal.bufferDays < alert ? "alert" : cal.bufferDays < warn || problems.length ? "warn" : "ok";
console.log(JSON.stringify({ at: new Date().toISOString(), today: cal.today, bufferDays: cal.bufferDays, target: 30, level, problems,
  counts: Object.fromEntries(Object.entries(playlists.reduce((m, p) => ({ ...m, [p.status]: (m[p.status] ?? 0) + 1 }), {}))) }, null, 1));
process.exit({ ok: 0, warn: 1, alert: 2, emergency: 3 }[level]);
