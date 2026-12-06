import assert from "node:assert/strict";
import { createServer } from "node:http";
import { generateKeyPairSync, createSign } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { suite, test } from "../scripts/run-tests.js";
import { createApi } from "../../aerobeat-bsgen-service/src/api/handler.js";
import { createAccounts } from "../../aerobeat-bsgen-service/src/domain/accounts.js";
import { createChildConsent } from "../../aerobeat-bsgen-service/src/domain/child-consent.js";
import { createSessionTokens } from "../../aerobeat-bsgen-service/src/domain/device-auth.js";
import { createLocalAthleteStore } from "../../aerobeat-bsgen-service/src/local/athlete-store.js";
import { createLocalSocialStore, createLocalActivityStore } from "../../aerobeat-bsgen-service/src/local/settings-picks.js";
import { createCognitoIdentityProvider } from "../../aerobeat-vendor-cognito/src/index.js";
import { createKaiConsentAdapter } from "../../aerobeat-vendor-cognito/src/kai.js";

suite("Actual local HTTP child consent (real verifier/adapter, offline provider transport)");
test("pending, signed parent ownership, private progress, both child token paths and current revocation", async () => {
  const root = await mkdtemp(join(tmpdir(), "kai-http-"));
  let server;
  try {
    const athletes = createLocalAthleteStore({ root }), social = createLocalSocialStore({ root }), activity = createLocalActivityStore({ root });
    const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const jwk = { ...keys.publicKey.export({ format: "jwk" }), kid: "synthetic-local-key", alg: "RS256", use: "sig" };
    const users = new Map(["parent-a", "parent-b", "child"].map(id => [id, true]));
    let lookups = 0, providerCalls = 0, created = 0;
    const identity = createCognitoIdentityProvider({ region: "us-east-1", userPoolId: "synthetic-pool", clientId: "synthetic-client",
      fetch: async () => Response.json({ keys: [jwk] }),
      getUser: async sub => { lookups++; return users.has(sub) ? { Enabled: users.get(sub), UserAttributes: [{ Name: "sub", Value: sub }] } : null; } });
    const token = (sub, email, emailVerified = true) => {
      const enc = x => Buffer.from(JSON.stringify(x)).toString("base64url");
      const body = `${enc({ alg: "RS256", kid: jwk.kid })}.${enc({ sub, iss: "https://cognito-idp.us-east-1.amazonaws.com/synthetic-pool", aud: "synthetic-client", token_use: "id", exp: Math.floor(Date.now() / 1000) + 3600, ...(email ? { email, email_verified: emailVerified } : {}) })}`;
      return `${body}.${createSign("RSA-SHA256").update(body).sign(keys.privateKey, "base64url")}`;
    };
    const parentToken = token("parent-a", "a@example.invalid"), otherToken = token("parent-b", "b@example.invalid"), childToken = token("child");
    const challenges = new Map();
    const permission = "synthetic-private-account-data";
    const uuid = (prefix, n) => `${prefix}-1111-4111-8111-${String(n).padStart(12, "0")}`;
    const provider = createKaiConsentAdapter({ apiKey: "synthetic-offline-test-key", requiredPermissions: [permission],
      fetch: async (input, options) => {
        providerCalls++;
        const u = new URL(input); assert.equal(u.origin, "https://game-api.test.k-id.com");
        assert.equal(options.headers.Authorization, "Bearer synthetic-offline-test-key");
        if (u.pathname.endsWith("/age-gate/check")) {
          const n = challenges.size + 1, request = JSON.parse(options.body);
          assert.deepEqual(Object.keys(request).sort(), ["age", "jurisdiction"]);
          const c = { id: uuid("11111111", n), session: uuid("22222222", n), kuid: uuid("33333333", n), jurisdiction: request.jurisdiction, status: "PENDING", allow: true };
          challenges.set(c.id, c);
          return Response.json({ status: "CHALLENGE", challenge: { challengeId: c.id, type: "CHALLENGE_PARENTAL_CONSENT", url: "https://example.invalid/hosted-test-consent" } });
        }
        const c = u.pathname.endsWith("/session/get") ? [...challenges.values()].find(x => x.session === u.searchParams.get("sessionId")) : challenges.get(u.searchParams.get("challengeId"));
        assert.ok(c, `unexpected provider request ${u.pathname}`);
        if (u.pathname.endsWith("/challenge/get")) return Response.json({ challengeId: c.id, type: "CHALLENGE_PARENTAL_CONSENT" });
        if (u.pathname.endsWith("/challenge/get-status")) return Response.json({ status: c.status, ...(c.status === "PASS" ? { sessionId: c.session, approverEmail: "a@example.invalid" } : {}) });
        assert.ok(u.pathname.endsWith("/session/get"));
        return Response.json({ status: "ACTIVE", sessionId: c.session, kuid: c.kuid, jurisdiction: c.jurisdiction, hasApproverEmail: true, permissions: [{ name: permission, enabled: c.allow, managedBy: "GUARDIAN" }] });
      } });
    const notices = [];
    const consent = createChildConsent({ social, provider, noticeVersion: "synthetic-notice-v1", sendNotice: async n => notices.push(n),
      bootstrapChild: async ({ verifiedIdentity, enrollmentId, parentAthleteId }) => { created++; return athletes.createChildByIdentity(verifiedIdentity.identity, { enrollmentId, parentAthleteId }); } });
    const sessions = createSessionTokens("synthetic-local-device-signing-key");
    const accounts = createAccounts({ athletes, identity, sessionTokens: sessions, authorizeChild: async a => {
      const p = await athletes.get(a.prefs.managingParentId);
      return !!p && !p.deleting && await consent.authorizeChild(p.athleteId, a.prefs.childEnrollmentId, a.athleteId);
    } });
    const api = createApi({ pipeline: {}, ...accounts, childConsent: consent, verifyChildIdentity: identity, activity });
    server = createServer(async (req, res) => {
      try {
        const chunks = []; for await (const part of req) chunks.push(part);
        const raw = Buffer.concat(chunks).toString("utf8");
        const result = await api.handle({ method: req.method, path: req.url, headers: req.headers, ...(raw ? { body: JSON.parse(raw) } : {}) });
        res.writeHead(result.status, { "content-type": "application/json", ...result.headers }); res.end(JSON.stringify(result.body));
      } catch (error) { res.writeHead(500); res.end(JSON.stringify({ error: error.message })); }
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const request = async (method, path, bearer, body) => {
      const r = await fetch(origin + path, { method, headers: { ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: r.status, body: await r.json(), cache: r.headers.get("cache-control") };
    };
    const base = "/v1/parental-consent/enrollments";
    const started = await request("POST", base, childToken, { parentEmail: "a@example.invalid", ageYears: 10, country: "US", residenceConfirmed: true, noticeVersion: "synthetic-notice-v1", parentApproved: true, identity: "forged" });
    assert.equal(started.status, 201); assert.equal(started.cache, "private, no-store");
    assert.equal(lookups, 0, "guest start must not verify/bootstrap its unused bearer");
    assert.equal(created, 0); assert.equal(notices.length, 1);
    const id = started.body.enrollmentId, path = `${base}/${id}`;
    const peek = await request("GET", path);
    assert.equal(peek.status, 200); assert.equal(peek.body.destination, "a***@example.invalid"); assert.equal(peek.body.verificationUrl, undefined);
    assert.equal((await request("GET", path, otherToken)).status, 404);
    assert.equal((await request("GET", path, parentToken)).body.status, "pending");
    assert.equal((await request("POST", `${path}/bootstrap`, parentToken, { childToken, parentApproved: true })).status, 400);
    assert.equal(created, 0); assert.equal((await readFile(join(root, "athletes.json"), "utf8")).includes("cognito:child"), false);
    assert.equal((await request("POST", `${path}/remind`)).status, 200);
    assert.equal((await request("POST", `${path}/remind`)).status, 429);
    assert.equal(notices.length, 2);
    const current = challenges.values().next().value; current.status = "PASS";
    assert.equal((await request("GET", path, parentToken)).body.status, "approved");
    assert.equal((await request("POST", `${path}/bootstrap`, parentToken, { childToken: "forged", parentApproved: true, identity: { identity: "cognito:child" } })).status, 401);
    const linked = await request("POST", `${path}/bootstrap`, parentToken, { childToken });
    assert.equal(linked.status, 200, JSON.stringify(linked.body)); assert.equal(created, 1);
    assert.equal((await request("GET", path, token("parent-a", "changed@example.invalid"))).body.status, "approved", "the already bound parent is its authenticated ID, not a mailbox lookup");
    assert.equal((await request("DELETE", path)).status, 403, "a pending code cannot withdraw approved account consent");
    const childId = linked.body.childAthleteId;
    const stored = await athletes.get(childId);
    assert.equal(stored.prefs.childEnrollmentId, id); assert.equal(stored.email, undefined); assert.equal(stored.prefs.captureOptOut, true);
    const device = sessions.issue(childId, "id", Date.now());
    for (const auth of [childToken, device]) {
      const me = await request("GET", "/v1/me", auth);
      assert.equal(me.status, 200); assert.equal(me.body.managedChild, true); assert.equal(me.body.capture, false); assert.equal(me.body.ageRequired, false);
      for (const resource of ["friends", "ghosts", "recordings", "music", "maps/upload/x/audio"]) assert.equal((await request("POST", `/v1/${resource}`, auth, {})).status, 403);
      assert.equal((await request("PUT", "/v1/me/prefs", auth, { captureOptOut: false })).status, 403);
      assert.equal((await request("PUT", "/v1/me/prefs", auth, { bodyMetrics: {} })).status, 403);
      assert.equal((await request("POST", "/v1/activity", auth, { kind: "song_play", song: "beatsaver:abc", region: "US" })).status, 201);
    }
    const progress = await activity.recent(childId, "2000-01-01");
    assert.equal(progress.length, 2); assert.ok(progress.every(e => !e.region && e.athleteId === childId));
    users.set("child", false);
    assert.equal((await request("GET", "/v1/me", childToken)).status, 401, "uncached genuine current-user lookup still applies");
    users.set("child", true); current.allow = false;
    for (const auth of [childToken, device]) assert.equal((await request("GET", "/v1/me", auth)).status, 401);
    current.allow = true;
    const before = providerCalls;
    for (const auth of [childToken, device]) assert.equal((await request("GET", "/v1/me", auth)).status, 401, "stale provider approval cannot undo local revocation");
    assert.equal(providerCalls, before); assert.equal(created, 1);
    assert.equal((await readFile(join(root, "athletes.json"), "utf8")).includes(childToken), false);
    const refused = await request("POST", base, undefined, { parentEmail: "a@example.invalid", ageYears: 10, country: "US", residenceConfirmed: true, noticeVersion: "synthetic-notice-v1" });
    [...challenges.values()].at(-1).status = "FAIL";
    assert.equal((await request("GET", `${base}/${refused.body.enrollmentId}`, parentToken)).body.status, "refused");
    assert.equal(await social.get("parental-consent", refused.body.enrollmentId), null);
    const cancelled = await request("POST", base, undefined, { parentEmail: "a@example.invalid", ageYears: 10, country: "US", residenceConfirmed: true, noticeVersion: "synthetic-notice-v1" });
    assert.deepEqual((await request("DELETE", `${base}/${cancelled.body.enrollmentId}`, childToken)).body, { cancelled: true });
    assert.equal((await request("GET", `${base}/${cancelled.body.enrollmentId}`)).status, 404);
    // A device token cannot turn an unverified stored mailbox into parent proof.
    users.set("unverified", true);
    const unverifiedToken = token("unverified", "unverified@example.invalid", false);
    const unverifiedMe = await request("GET", "/v1/me", unverifiedToken);
    assert.equal(unverifiedMe.status, 200);
    const unverifiedDevice = sessions.issue(unverifiedMe.body.athleteId, "id", Date.now());
    const limited = await request("POST", base, undefined, { parentEmail: "unverified@example.invalid", ageYears: 10, country: "US", residenceConfirmed: true, noticeVersion: "synthetic-notice-v1" });
    for (const auth of [unverifiedToken, unverifiedDevice]) assert.equal((await request("GET", `${base}/${limited.body.enrollmentId}`, auth)).status, 401, "current positively verified parent email is required; stored/device mailbox is not proof");
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});
