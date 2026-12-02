#!/usr/bin/env node
// DMCA rehearsal. Plan: aerobeat-web-assembly/.plans/2026-12-02-dmca-tombstone.md
//
//   AWS_PROFILE=aerobeat node ops/dmca-rehearsal.mjs [--dry-run] --notice notice.json
//       Default and safe on production: prints what actioning the notice would do and writes
//       nothing (POST /v1/admin/dmca/plan). Exit 1 if an affected calendar day has no replacement.
//
//   AWS_PROFILE=aerobeat node ops/dmca-rehearsal.mjs --rehearse [--keep] [--hold <file>]
//       Runs the whole flow live on throwaway items only:
//       - two new test accounts (pico-test+dmca-…), both paid, both with the same `rehearsal-`
//         test file in My Music (the file is never sent for chart generation);
//       - two `rehearsal-` AeroBeat playlists: one released on a free 2020 date (archive card),
//         one on a free far-future date (calendar auto-replace).
//       It files a notice for the file and both playlists, actions it, checks what an athlete
//       would see, files a counter-notice with a zero-day test clock, runs the nightly restore
//       job and checks the restore. Then it deletes everything it made (unless --keep).
//
// Notice JSON: {"claimant": {"name", "contact"?}, "work"?, "items": [{"kind": "song", "key"} |
// {"kind": "playlist", "id"}]}.

import { readFile } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { SecretsManagerClient, GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";
import { CognitoIdentityProviderClient, AdminCreateUserCommand, AdminSetUserPasswordCommand, AdminDeleteUserCommand, InitiateAuthCommand, AdminGetUserCommand } from "@aws-sdk/client-cognito-identity-provider";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand, DeleteCommand, QueryCommand, ScanCommand } from "@aws-sdk/lib-dynamodb";
import { S3Client, HeadObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";

const region = "us-east-1";
const B = process.env.API ?? "https://api.aerobeat-workouts.com";
const POOL = "us-east-1_5vfqfRKzQ";
const args = process.argv.slice(2);
const flag = (/** @type {string} */ f) => args.includes(f);
const opt = (/** @type {string} */ f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };

const secret = async (/** @type {string} */ id) => String((await new SecretsManagerClient({ region }).send(new GetSecretValueCommand({ SecretId: id }))).SecretString);
const ADM = await secret("aerobeat-admin-token");
/** @param {string} method @param {string} path @param {{token?: string, body?: any}} [o] */
async function api(method, path, o = {}) {
  const r = await fetch(`${B}${path}`, { method, redirect: "manual", headers: { ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), ...(o.body !== undefined ? { "content-type": "application/json" } : {}), "x-aerobeat-actor": "dmca-rehearsal" }, body: o.body !== undefined ? JSON.stringify(o.body) : undefined });
  const text = await r.text();
  let body; try { body = JSON.parse(text); } catch { body = text; }
  return { status: r.status, body };
}
const admin = (/** @type {string} */ m, /** @type {string} */ p, /** @type {any} */ body) => api(m, p, { token: ADM, body });

/** Print a plan the way an operator reads it. @param {any} p */
function printPlan(p) {
  const kb = (/** @type {number | null} */ b) => (b == null ? "" : ` (${(b / 1024).toFixed(1)} KB)`);
  console.log(`Notice ${p.notice.id ?? "(not recorded)"} from ${p.notice.claimant}${p.notice.work ? ` about "${p.notice.work}"` : ""}`);
  console.log(`\nSongs to tombstone (${p.songs.length}):`);
  for (const s of p.songs) console.log(`  ${s.key}${s.alreadyTombstoned ? " (already tombstoned)" : ""}: ${s.charts} chart(s), ${s.uploaders} uploader(s)`);
  console.log(`\nObjects to delete (${p.songs.reduce((n, s) => n + s.objects.length, 0)}):`);
  for (const s of p.songs) for (const o of s.objects) console.log(`  ${o.key}${kb(o.bytes ?? null)}`);
  console.log(`\nPlaylists to remove (${p.playlists.length}):`);
  for (const x of p.playlists) console.log(`  ${x.id} "${x.title}" [${x.status}${x.date ? `, ${x.date}` : ""}] → replacement ${x.replacement ? `${x.replacement.id} "${x.replacement.title}"` : "none"}`);
  console.log(`\nCalendar days re-pointed (${p.days.length}):`);
  for (const d of p.days) console.log(`  ${d.date}: ${d.from} → ${d.to ?? "NO REPLACEMENT"}${d.toTitle ? ` "${d.toTitle}"` : ""}`);
  if (p.dailyFallbackHit) console.log("  (today's daily is a fallback from a removed playlist; the fallback skips it automatically)");
  console.log(`\nNotify: ${p.notify.uploaders} uploader(s) by inbox + email (email held until SES is on); other holders by inbox.`);
  if (p.notify.uploaderText) console.log(`  Uploader message: ${p.notify.uploaderText}`);
  console.log(`\nStrikes to add: ${p.strikes.athletes} (uploads turned off for ${p.strikes.uploadsTurnedOff})`);
}

if (!flag("--rehearse")) {
  const file = opt("--notice");
  if (!file) { console.error("usage: dmca-rehearsal.mjs [--dry-run] --notice notice.json | --rehearse [--keep]"); process.exit(2); }
  const r = await admin("POST", "/v1/admin/dmca/plan", JSON.parse(await readFile(file, "utf8")));
  if (r.status !== 200) { console.error(`plan failed: ${r.status} ${JSON.stringify(r.body)}`); process.exit(1); }
  printPlan(r.body);
  if (r.body.unreplacedDays.length) { console.error(`\nFAIL: no replacement for ${r.body.unreplacedDays.join(", ")}`); process.exit(1); }
  console.log("\nDry run only: nothing was written.");
  process.exit(0);
}

// ---------------------------------------------------------------- rehearse
const cognito = new CognitoIdentityProviderClient({ region });
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region }));
const s3 = new S3Client({ region });
const BUCKET = `aerobeat-charts-${process.env.AWS_ACCOUNT ?? "843645575621"}`;
const devClient = JSON.parse(await secret("aerobeat-dev-accounts")).clientId;
const stamp = Date.now().toString(36);
const RID = `rehearsal-${stamp}`;
let pass = 0, fail = 0;
const ok = (/** @type {string} */ name, /** @type {unknown} */ got, /** @type {unknown} */ want) => {
  const good = JSON.stringify(got) === JSON.stringify(want);
  if (good) pass++; else fail++;
  console.log(`${good ? "ok  " : "FAIL"} ${name}${good ? "" : ` (want ${JSON.stringify(want)}, got ${JSON.stringify(got)})`}`);
};
/** @type {{email: string, token: string, id: string}[]} */ const users = [];
/** @type {string[]} */ const days = [];
const made = { playlists: /** @type {string[]} */ ([]) };

async function mkUser(/** @type {string} */ tag) {
  const email = `pico-test+dmca-${tag}-${stamp}@aerobeat-workouts.com`;
  const pw = `T${randomBytes(18).toString("base64url")}!9`;
  await cognito.send(new AdminCreateUserCommand({ UserPoolId: POOL, Username: email, MessageAction: "SUPPRESS", UserAttributes: [{ Name: "email", Value: email }, { Name: "email_verified", Value: "true" }] }));
  await cognito.send(new AdminSetUserPasswordCommand({ UserPoolId: POOL, Username: email, Password: pw, Permanent: true }));
  const token = String((await cognito.send(new InitiateAuthCommand({ ClientId: devClient, AuthFlow: "USER_PASSWORD_AUTH", AuthParameters: { USERNAME: email, PASSWORD: pw } }))).AuthenticationResult?.IdToken);
  const id = (await api("GET", "/v1/me", { token })).body.athleteId;
  const t = await admin("POST", `/v1/admin/athletes/${encodeURIComponent(id)}/tier`, { tier: "paid", reason: "dmca rehearsal" });
  const tier = (await api("GET", "/v1/me", { token })).body.tier;
  if (t.status !== 200 || tier !== "paid") throw new Error(`test account not paid: ${t.status} ${JSON.stringify(t.body)} tier=${tier}`);
  const u = { email, token, id };
  users.push(u);
  return u;
}
/** A free calendar date (no playlist on it) starting from a year. @param {number} year */
async function freeDate(year) {
  for (let i = 0; i < 300; i++) {
    const d = new Date(Date.UTC(year, 0, 1) + (i + Number.parseInt(stamp.slice(-3), 36) % 200) * 86_400_000).toISOString().slice(0, 10);
    if (!(await doc.send(new GetCommand({ TableName: "aerobeat-meta", Key: { pk: `daily#${d}` } }))).Item) return d;
  }
  throw new Error(`no free date in ${year}`);
}
/** A rehearsal AeroBeat playlist, scheduled directly (test data; it skips the curator hand-off). */
async function mkPlaylist(/** @type {string} */ id, /** @type {string} */ date, /** @type {any[]} */ songs) {
  await doc.send(new PutCommand({ TableName: "aerobeat-meta", Item: { pk: `playlist#${id}`, id, title: `Rehearsal ${id}`, songs, status: "scheduled", date, log: [{ at: new Date().toISOString(), by: "dmca-rehearsal", from: "none", to: "scheduled", reason: "rehearsal test data" }] } }));
  await doc.send(new PutCommand({ TableName: "aerobeat-meta", Item: { pk: `daily#${date}`, playlistId: id } }));
  made.playlists.push(id); days.push(date);
}

async function cleanup() {
  await admin("DELETE", `/v1/admin/dmca/notices/${RID}`).catch(() => {});
  for (const id of made.playlists) await doc.send(new DeleteCommand({ TableName: "aerobeat-meta", Key: { pk: `playlist#${id}` } }));
  for (const d of days) {
    const v = (await doc.send(new GetCommand({ TableName: "aerobeat-meta", Key: { pk: `daily#${d}` } }))).Item?.playlistId;
    // The rehearsal dates were free before; whatever the swap pointed them at goes too.
    if (v) await doc.send(new DeleteCommand({ TableName: "aerobeat-meta", Key: { pk: `daily#${d}` } }));
  }
  for (const u of users) {
    const sub = (await cognito.send(new AdminGetUserCommand({ UserPoolId: POOL, Username: u.email }))).UserAttributes?.find((a) => a.Name === "sub")?.Value;
    await cognito.send(new AdminDeleteUserCommand({ UserPoolId: POOL, Username: u.email }));
    for (const k of [u.id, `ident#cognito:${sub}`, `email#${u.email.toLowerCase()}`]) await doc.send(new DeleteCommand({ TableName: "aerobeat-athletes", Key: { athleteId: k } }));
    for (const it of (await doc.send(new QueryCommand({ TableName: "aerobeat-social", KeyConditionExpression: "pk = :p", ExpressionAttributeValues: { ":p": `ath#${u.id}` } }))).Items ?? []) {
      if (String(it.sk).startsWith("music#")) await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: it.d?.objectKey })).catch(() => {});
      await doc.send(new DeleteCommand({ TableName: "aerobeat-social", Key: { pk: it.pk, sk: it.sk } }));
    }
    for (const it of (await doc.send(new QueryCommand({ TableName: "aerobeat-social", KeyConditionExpression: "pk = :p", ExpressionAttributeValues: { ":p": "notifyq" } }))).Items ?? []) {
      if (String(it.sk).endsWith(`#${u.id}`)) await doc.send(new DeleteCommand({ TableName: "aerobeat-social", Key: { pk: it.pk, sk: it.sk } }));
    }
    let start;
    do {
      const r = await doc.send(new ScanCommand({ TableName: "aerobeat-meta", FilterExpression: "contains(pk, :a)", ExpressionAttributeValues: { ":a": u.id }, ExclusiveStartKey: start }));
      for (const it of r.Items ?? []) await doc.send(new DeleteCommand({ TableName: "aerobeat-meta", Key: { pk: it.pk } }));
      start = r.LastEvaluatedKey;
    } while (start);
  }
  if (FILE_SHA) for (const it of (await doc.send(new QueryCommand({ TableName: "aerobeat-social", KeyConditionExpression: "pk = :p", ExpressionAttributeValues: { ":p": `music#${FILE_SHA}` } }))).Items ?? []) await doc.send(new DeleteCommand({ TableName: "aerobeat-social", Key: { pk: it.pk, sk: it.sk } }));
  console.log(`cleaned up: ${users.length} accounts, ${made.playlists.length} playlists, ${days.length} calendar days, notice ${RID}`);
}

let FILE_SHA = "";
try {
  console.log(`DMCA rehearsal ${RID} against ${B}\n`);
  // 1. Test data.
  const [up, holder] = [await mkUser("up"), await mkUser("holder")];
  // A throwaway "song": an Ogg header and random bytes. It is stored, never generated.
  const file = Buffer.concat([Buffer.from("OggS"), Buffer.from(`${RID} test audio, not music`), randomBytes(2048)]);
  FILE_SHA = createHash("sha256").update(file).digest("hex");
  for (const u of [up, holder]) {
    await api("PUT", "/v1/me/rights", { token: u.token, body: { accepted: true } });
    const s = await api("POST", "/v1/music/uploads", { token: u.token, body: { sha256: FILE_SHA, bytes: file.length, ext: "ogg", title: `${RID} song`, artist: "Rehearsal", attest: true } });
    ok(`${u === up ? "uploader" : "second owner"} starts the upload`, s.status, 201);
    if (s.status !== 201) throw new Error(`upload start: ${JSON.stringify(s.body)}`);
    const put = await fetch(s.body.uploadUrl, { method: "PUT", headers: s.body.headers, body: file });
    ok(`${u === up ? "uploader" : "second owner"} file stored in S3`, put.status, 200);
  }
  const anySong = (await admin("GET", "/v1/playlists/daily")).body.songs[0];
  const past = `${RID}-past`, future = `${RID}-future`;
  await mkPlaylist(past, await freeDate(2020), [{ provider: anySong.provider, mapId: anySong.mapId, title: anySong.title }]);
  const futureDate = await freeDate(2099);
  await mkPlaylist(future, futureDate, [{ provider: anySong.provider, mapId: anySong.mapId, title: anySong.title }]);

  // 2. The notice, its dry run, the action.
  const notice = { id: RID, claimant: { name: "Rehearsal Rights Holder" }, work: "Rehearsal test work", items: [{ kind: "song", key: `upload:${FILE_SHA}` }, { kind: "playlist", id: past }, { kind: "playlist", id: future }] };
  ok("notice recorded", (await admin("POST", "/v1/admin/dmca/notices", notice)).status, 200);
  const plan = (await admin("GET", `/v1/admin/dmca/notices/${RID}/plan`)).body;
  printPlan(plan);
  console.log("");
  ok("dry run: one song, two uploaders", [plan.songs.length, plan.songs[0].uploaders], [1, 2]);
  ok("dry run: the future day has a replacement", plan.days.map((/** @type {any} */ d) => [d.date, Boolean(d.to)]), [[futureDate, true]]);
  ok("dry run wrote nothing", (await api("GET", "/v1/music", { token: up.token })).body.songs.some((/** @type {any} */ s) => s.removed), false);
  const act = await admin("POST", `/v1/admin/dmca/notices/${RID}/action`, {});
  ok("notice actioned", [act.status, act.body?.notice?.status], [200, "actioned"]);

  // 3. What athletes see.
  ok("package is gone (410)", (await api("GET", `/v1/maps/upload/${FILE_SHA}/package`, { token: up.token })).status, 410);
  ok("audio URL is gone (410)", (await api("GET", `/v1/maps/upload/${FILE_SHA}/audio?as=url`, { token: up.token })).status, 410);
  const head = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: `library-audio/${up.id}/${FILE_SHA}.ogg` })).then(() => 200, (e) => e?.$metadata?.httpStatusCode ?? 0);
  ok("library file deleted from S3", head, 404);
  ok("same file can't be uploaded again (410)", (await api("POST", "/v1/music/uploads", { token: up.token, body: { sha256: FILE_SHA, bytes: file.length, ext: "ogg", title: "again", attest: true } })).status, 410);
  const lib = (await api("GET", "/v1/music", { token: up.token })).body.songs.find((/** @type {any} */ s) => s.sha === FILE_SHA);
  ok("library row says removed after a copyright notice", lib?.removed?.reason, "copyright");
  const dayNow = (await doc.send(new GetCommand({ TableName: "aerobeat-meta", Key: { pk: `daily#${futureDate}` } }))).Item?.playlistId;
  ok("future calendar day now points at a replacement", Boolean(dayNow) && dayNow !== future, true);
  const card = (await api("GET", "/v1/playlists", { token: up.token })).body.playlists?.find((/** @type {any} */ p) => p.id === past);
  ok("archive shows the removed card with a replacement", [card?.removed?.reason, card?.songs?.length, Boolean(card?.replacement?.id)], ["copyright", 0, true]);
  for (const [name, u] of /** @type {[string, any][]} */ ([["uploader", up], ["second owner", holder]])) {
    const ib = (await api("GET", "/v1/inbox", { token: u.token })).body;
    ok(`${name} has the inbox message`, ib.items?.some((/** @type {any} */ m) => m.kind === "dmca_removed" && /copyright notice from Rehearsal Rights Holder/.test(m.body)), true);
  }
  const st = (await admin("GET", `/v1/admin/dmca/strikes/${encodeURIComponent(up.id)}`)).body;
  ok("uploader has one strike", [st.strikes, st.allowed], [1, true]);
  const q = (await doc.send(new QueryCommand({ TableName: "aerobeat-social", KeyConditionExpression: "pk = :p", ExpressionAttributeValues: { ":p": "notifyq" } }))).Items ?? [];
  ok("uploader email queued (held until SES)", q.some((m) => String(m.sk).endsWith(`#${up.id}`) && m.d?.event === "transactional"), true);

  // --hold: pause in the removed state so the game E2E can run against it; continue when
  // the file named by --hold exists. The uploader's ID token (1 hour) goes to <file>.token.
  const hold = opt("--hold");
  if (hold) {
    const { writeFile, access, rm } = await import("node:fs/promises");
    await writeFile(`${hold}.token`, up.token, { mode: 0o600 });
    console.log(`HOLD: removed state is live; uploader token in ${hold}.token. Create ${hold} to continue.`);
    for (let i = 0; i < 360; i++) { try { await access(hold); break; } catch { await new Promise((r) => setTimeout(r, 5000)); } }
    await rm(`${hold}.token`, { force: true }); await rm(hold, { force: true });
  }

  // 4. Counter-notice with a zero-day test clock, then the nightly restore.
  const ctr = await admin("POST", `/v1/admin/dmca/notices/${RID}/counter`, { from: up.id, statement: "Rehearsal counter-notice", testClockBusinessDays: 0 });
  ok("counter-notice recorded", ctr.body?.status, "counter_received");
  ok("strike paused", (await admin("GET", `/v1/admin/dmca/strikes/${encodeURIComponent(up.id)}`)).body.strikes, 0);
  const run = (await admin("POST", "/v1/admin/dmca/run", {})).body;
  ok("nightly job restores it", run.restored?.includes(RID), true);
  ok("tombstone lifted (no longer 410)", (await api("GET", `/v1/maps/upload/${FILE_SHA}/package`, { token: up.token })).status !== 410, true);
  ok("strike removed", (await admin("GET", `/v1/admin/dmca/strikes/${encodeURIComponent(up.id)}`)).body.items.length, 0);
  ok("playlist back in the archive", (await api("GET", "/v1/playlists", { token: up.token })).body.playlists?.find((/** @type {any} */ p) => p.id === past)?.removed, undefined);
  const lib2 = (await api("GET", "/v1/music", { token: up.token })).body.songs.find((/** @type {any} */ s) => s.sha === FILE_SHA);
  ok("library flag cleared (add the file again to play)", [lib2?.removed, lib2?.state], [undefined, "missing"]);
  ok("uploader told it was restored", (await api("GET", "/v1/inbox", { token: up.token })).body.items?.some((/** @type {any} */ m) => m.kind === "dmca_restored"), true);
  ok("notice restored", (await admin("GET", `/v1/admin/dmca/notices/${RID}`)).body.status, "restored");
} catch (e) {
  fail++;
  console.error(`FAIL rehearsal stopped: ${/** @type {Error} */ (e).stack ?? e}`);
} finally {
  if (flag("--keep")) console.log(`--keep: left ${RID} test data in place`);
  else await cleanup().catch((e) => { fail++; console.error(`FAIL cleanup: ${e}`); });
}
console.log(`\nDMCA rehearsal: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
