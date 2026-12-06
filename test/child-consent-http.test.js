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
import { createKaiClient } from "../../aerobeat-vendor-cognito/src/kai-client.js";
import { createKaiManager, KAI_FEATURES } from "../../aerobeat-bsgen-service/src/domain/kai-manager.js";
import { AdminGetUserCommand, AdminDeleteUserCommand } from "@aws-sdk/client-cognito-identity-provider";
import { createAccountData } from "../../aerobeat-bsgen-service/src/domain/account-data.js";
import { createAccountRemoval } from "../../aerobeat-bsgen-service/src/domain/account-removal.js";
import { createLocalBlobStore } from "../../aerobeat-bsgen-service/src/local/blob-store.js";
import { createLocalUsageStore } from "../../aerobeat-bsgen-service/src/local/usage-store.js";
import { createLocalRatingStore, createLocalPickStore, createLocalKv } from "../../aerobeat-bsgen-service/src/local/settings-picks.js";
import { createLocalPrivateFiles } from "../../aerobeat-bsgen-service/src/local/private-files.js";
import { createFriends } from "../../aerobeat-bsgen-service/src/domain/friends.js";
import { createFriendGraph } from "../../aerobeat-bsgen-service/src/domain/friend-graph.js";
import { createFriendActivity } from "../../aerobeat-bsgen-service/src/domain/friend-activity.js";
import { createAchievements } from "../../aerobeat-bsgen-service/src/domain/achievements.js";
import { createGhosts } from "../../aerobeat-bsgen-service/src/domain/ghosts.js";

suite("Actual local HTTP child consent (real verifier/adapter, offline provider transport)");
test("pending, current parent authority, actual child export/private bytes, withdrawal and bearerless retry", async () => {
  const root = await mkdtemp(join(tmpdir(), "kai-http-"));
  let server;
  try {
    const athletes = createLocalAthleteStore({ root }), social = createLocalSocialStore({ root }), activity = createLocalActivityStore({ root });
    const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const jwk = { ...keys.publicKey.export({ format: "jwk" }), kid: "synthetic-local-key", alg: "RS256", use: "sig" };
    const users = new Map(["parent-a", "parent-b", "child"].map(id => [id, true]));
    let lookups = 0, providerCalls = 0, created = 0, failProviderDelete = false;
    const cognitoCommands = [], providerDeletes = [];
    const cognito = { async send(command) {
      cognitoCommands.push(command);
      assert.equal(command.input.UserPoolId, "synthetic-pool");
      if (command instanceof AdminDeleteUserCommand) { users.delete(command.input.Username); return {}; }
      assert.ok(command instanceof AdminGetUserCommand);
      const sub = command.input.Username;
      return users.has(sub) ? { Enabled: users.get(sub), UserAttributes: [{ Name: "sub", Value: sub }] } : null;
    } };
    const identity = createCognitoIdentityProvider({ region: "us-east-1", userPoolId: "synthetic-pool", clientId: "synthetic-client",
      fetch: async () => Response.json({ keys: [jwk] }),
      getUser: async sub => { lookups++; return cognito.send(new AdminGetUserCommand({ UserPoolId: "synthetic-pool", Username: sub })); } });
    const token = (sub, email, emailVerified = true) => {
      const enc = x => Buffer.from(JSON.stringify(x)).toString("base64url");
      const body = `${enc({ alg: "RS256", kid: jwk.kid })}.${enc({ sub, iss: "https://cognito-idp.us-east-1.amazonaws.com/synthetic-pool", aud: "synthetic-client", token_use: "id", exp: Math.floor(Date.now() / 1000) + 3600, ...(email ? { email, email_verified: emailVerified } : {}) })}`;
      return `${body}.${createSign("RSA-SHA256").update(body).sign(keys.privateKey, "base64url")}`;
    };
    const parentToken = token("parent-a", "a@example.invalid"), otherToken = token("parent-b", "b@example.invalid"), childToken = token("child");
    const challenges = new Map();
    let statusReads = 0;
    const uuid = (prefix, n) => `${prefix}-1111-4111-8111-${String(n).padStart(12, "0")}`;
    // Offline supplier/SDK boundary only. The API, manager, auth, stores and private
    // file server below are actual product code; this is NOT real Kai acceptance.
    const sdkFlow = ({ status = "PENDING", direct = false } = {}) => {
      const n = challenges.size + 1;
      const c = { id: uuid("11111111", n), session: uuid("22222222", n), kuid: uuid("33333333", n), jurisdiction: "US", status, direct, allow: true, token: `synthetic-sdk-claim-${n}`, claimed: false };
      challenges.set(c.id, c); return c;
    };
    const provider = createKaiManager({ client: createKaiClient({ apiKey: "synthetic-offline-test-key",
      fetch: async (input, options) => {
        providerCalls++;
        const u = new URL(input); assert.equal(u.origin, "https://kai-api.test.k-id.com");
        assert.ok(u.pathname.startsWith("/api/v1/"));
        assert.equal(options.headers.Authorization, "Bearer synthetic-offline-test-key");
        assert.equal(options.redirect, "error"); assert.equal(options.cache, "no-store");
        if (u.pathname.endsWith("/client/claim")) {
          assert.equal(options.method, "POST");
          const body = JSON.parse(options.body); assert.deepEqual(Object.keys(body), ["claimToken"]);
          const c = [...challenges.values()].find(x => x.token === body.claimToken);
          if (!c) return Response.json({ error: "CLAIM_TOKEN_INVALID" }, { status: 400 });
          if (c.claimed) return Response.json({ error: "CLAIM_TOKEN_CLAIMED" }, { status: 400 });
          c.claimed = true;
          return Response.json({ type: c.direct ? "session" : "challenge", status: c.status,
            ...(!c.direct ? { challengeId: c.id } : {}), ...(c.status === "PASS" ? { sessionId: c.session } : {}) });
        }
        const c = u.pathname.includes("/session/") ? [...challenges.values()].find(x => x.session === (u.searchParams.get("sessionId") ?? JSON.parse(options.body ?? "{}").sessionId)) : challenges.get(u.searchParams.get("challengeId"));
        assert.ok(c, `unexpected provider request ${u.pathname}`);
        if (u.pathname.endsWith("/session/delete")) {
          assert.equal(options.method, "POST");
          const body = JSON.parse(options.body);
          assert.deepEqual(body, { sessionId: c.session, hardDelete: true });
          providerDeletes.push(body);
          if (failProviderDelete) { failProviderDelete = false; return Response.json({ error: "UNAVAILABLE" }, { status: 503 }); }
          c.deleted = true;
          return new Response(null, { status: 200 });
        }
        if (u.pathname.endsWith("/challenge/get-status")) {
          statusReads++;
          return Response.json({ type: "CHALLENGE_PARENTAL_CONSENT", status: c.status,
            ...(c.status === "PASS" ? { sessionId: c.session, approverEmail: "different-provider-mailbox@example.invalid" } : {}) });
        }
        assert.ok(u.pathname.endsWith("/session/get"));
        if (c.revoked || c.deleted) return Response.json({ error: "NOT_FOUND" }, { status: 400 });
        return Response.json({ status: "ACTIVE", sessionId: c.session, kuid: c.kuid, jurisdiction: c.jurisdiction,
          hasApproverEmail: true, dateOfBirth: "2016-01-01", permissions: KAI_FEATURES.map(name => ({ name, enabled: c.allow, managedBy: "GUARDIAN" })) });
      } }) });
    const notices = [];
    const blobs = createLocalBlobStore({ root: join(root, "blobs") });
    const ratings = createLocalRatingStore({ root }), picks = createLocalPickStore({ root }), usage = createLocalUsageStore({ root }), kv = createLocalKv({ root });
    let origin, consent;
    const files = createLocalPrivateFiles({ blobs, origin: () => origin });
    const friends = createFriends({ social }), graph = createFriendGraph({ social });
    const friendActivity = createFriendActivity({ social, score: async () => 1, playlistTitle: async () => null });
    const achievements = createAchievements({ social }), ghosts = createGhosts({ social, blobs, files, graph });
    const accountRemoval = createAccountRemoval({ athletes, removeIdentity: async identity => {
      assert.ok(identity.startsWith("cognito:"));
      await cognito.send(new AdminDeleteUserCommand({ UserPoolId: "synthetic-pool", Username: identity.slice(8) }));
    } });
    const accountData = createAccountData({ athletes, social, activity, ratings, picks, usage, kv, blobs, files, friends, graph, friendActivity, achievements, ghosts,
      family: { inventory: a => consent.inventory(a), beforeRemove: a => consent.beforeRemove(a), afterRemove: a => consent.afterRemove(a) },
      removeAccount: a => accountRemoval.finish(a) });
    consent = createChildConsent({ social, provider, athletes, activity, exportChild: a => accountData.export(a), removeChild: a => accountData.remove(a), eraseProviderData: binding => provider.deleteConsentData(binding), noticeVersion: "synthetic-notice-v1", sendNotice: async n => notices.push(n),
      bootstrapChild: async ({ verifiedIdentity, enrollmentId, parentAthleteId }) => { created++; return athletes.createChildByIdentity(verifiedIdentity.identity, { enrollmentId, parentAthleteId }); } });
    const sessions = createSessionTokens("synthetic-local-device-signing-key");
    const accounts = createAccounts({ athletes, identity, sessionTokens: sessions, authorizeChild: async a => {
      const p = await athletes.get(a.prefs.managingParentId);
      return !!p && !p.deleting && await consent.authorizeChild(p.athleteId, a.prefs.childEnrollmentId, a.athleteId);
    } });
    const api = createApi({ pipeline: {}, ...accounts, childConsent: consent, verifyChildIdentity: identity, accountData, activity, ratings, friends, graph, friendActivity, achievements, ghosts });
    const nightly = async () => ({ childEnrollments: await consent.expire(), accountRemovals: await accountRemoval.resume() });
    server = createServer(async (req, res) => {
      try {
        if (await files.handle(req, res)) return;
        const chunks = []; for await (const part of req) chunks.push(part);
        const raw = Buffer.concat(chunks).toString("utf8");
        const result = await api.handle({ method: req.method, path: req.url, headers: req.headers, ...(raw ? { body: JSON.parse(raw) } : {}) });
        res.writeHead(result.status, { "content-type": "application/json", ...result.headers }); res.end(JSON.stringify(result.body));
      } catch (error) { res.writeHead(500); res.end(JSON.stringify({ error: error.message })); }
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
    const request = async (method, path, bearer, body) => {
      const r = await fetch(origin + path, { method, headers: { ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: r.status, body: await r.json(), cache: r.headers.get("cache-control") };
    };
    const base = "/v1/parental-consent/enrollments";
    const started = await request("POST", base, childToken, { parentEmail: "a@example.invalid", ageYears: 10, country: "US", residenceConfirmed: true, noticeVersion: "synthetic-notice-v1", parentApproved: true, identity: "forged" });
    assert.equal(started.status, 201); assert.equal(started.cache, "private, no-store");
    assert.equal(lookups, 0, "guest start must not verify/bootstrap its unused bearer");
    assert.equal(created, 0); assert.equal(notices.length, 1);
    assert.equal(providerCalls, 0, "limited enrollment does not start a supplier age gate");
    assert.ok(JSON.stringify(started.body).includes("https://kai-api.test.k-id.com/fapi/v1"));
    assert.ok(JSON.stringify(started.body).includes("https://www.aerobeat-workouts.com/favicon.ico"));
    assert.ok(!JSON.stringify(started.body).includes("synthetic-offline-test-key"));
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
    const current = sdkFlow();
    const callsBeforeForeignClaim = providerCalls;
    assert.equal((await request("POST", `${path}/claim`, otherToken, { claimToken: current.token })).status, 404);
    assert.equal(providerCalls, callsBeforeForeignClaim, "foreign parent never reaches the secret-bearing supplier");
    const claimed = await request("POST", `${path}/claim`, parentToken, { claimToken: current.token, sessionId: uuid("99999999", 1), status: "PASS" });
    assert.equal(claimed.status, 200, JSON.stringify(claimed)); assert.equal(claimed.body.status, "pending");
    assert.equal(statusReads, 0, "claim does not poll its pending challenge");
    current.status = "PASS";
    const signalled = await request("POST", `${path}/session`, parentToken, { sessionId: uuid("99999999", 2), status: "FAIL" });
    assert.equal(signalled.status, 200, JSON.stringify(signalled)); assert.equal(signalled.body.status, "approved");
    assert.equal(statusReads, 1, "one SDK session signal reads only the server-stored challenge once");
    assert.equal((await request("GET", path, parentToken)).body.status, "approved");
    assert.equal(statusReads, 1, "normal reads refresh the bound session, not the challenge");
    const persisted = JSON.stringify(await social.query("parental-consent", id));
    assert.ok(!persisted.includes(current.token)); assert.ok(!persisted.includes("2016-01-01"));
    assert.ok(!persisted.includes("different-provider-mailbox@example.invalid"));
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
    for (const auth of [childToken, device]) assert.equal((await request("GET", "/v1/me", auth)).status, 200, "denying all four optional features does not revoke a valid private account");
    current.revoked = true;
    for (const auth of [childToken, device]) assert.equal((await request("GET", "/v1/me", auth)).status, 401);
    current.revoked = false; current.allow = true;
    const before = providerCalls;
    for (const auth of [childToken, device]) assert.equal((await request("GET", "/v1/me", auth)).status, 401, "stale provider approval cannot undo local revocation");
    assert.equal(providerCalls, before); assert.equal(created, 1);
    assert.equal((await readFile(join(root, "athletes.json"), "utf8")).includes(childToken), false);
    const refused = await request("POST", base, undefined, { parentEmail: "a@example.invalid", ageYears: 10, country: "US", residenceConfirmed: true, noticeVersion: "synthetic-notice-v1" });
    const refusedFlow = sdkFlow({ status: "FAIL" });
    assert.equal((await request("POST", `${base}/${refused.body.enrollmentId}/claim`, parentToken, { claimToken: refusedFlow.token })).body.status, "refused");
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

    // Populate actual durable legacy data directly; current child upload APIs stay
    // denied. These bytes are exported/downloaded/deleted, not simulated inventories.
    const seedOwned = async (athleteId, label, digit) => {
      const sha = digit.repeat(64), payload = new TextEncoder().encode(`private-owned-${label}`);
      await social.putProfile(athleteId, { ageBand: digit === "a" || digit === "b" ? "adult" : "under13", enabled: false });
      await activity.add({ athleteId, id: `legacy-${label}`, at: new Date().toISOString(), kind: "song_play", song: "beatsaver:legacy", durationSec: 123 });
      await ratings.put(athleteId, { score: 42, history: [{ rating: 42 }] });
      await picks.add(athleteId, "beatsaver:legacy", "pick"); await usage.charge(athleteId, { cold: 1, youtube: 0 });
      await kv.put(`device#${athleteId}`, { athleteId, userCode: `private-code-${label}` }, 600);
      await social.put(`achievements#${athleteId}`, "award#legacy", { workouts: 1 });
      await social.put(`ath#${athleteId}`, "inbox#legacy", { body: `private-${label}`, token: "must-not-export" });
      await social.put(`ath#${athleteId}`, `music#${sha}`, { sha, objectKey: `library-audio/${athleteId}/${sha}.wav` });
      await social.put(`ghost#${sha}`, "meta", { ghostId: sha, owner: athleteId, pendingKey: `ghosts/pending/${sha}.gz`, objectKey: `ghosts/published/${sha}.gz` });
      await social.put(`ath#${athleteId}`, `ghost#${sha}`, { ghostId: sha });
      const keys = [`captures/${athleteId}/legacy.gz`, `library-audio/${athleteId}/${sha}.wav`, `ghosts/pending/${sha}.gz`, `ghosts/published/${sha}.gz`];
      for (const key of keys) await blobs.put(key, payload);
      return { keys, payload, sha };
    };
    const aId = (await request("GET", "/v1/me", parentToken)).body.athleteId;
    const bId = (await request("GET", "/v1/me", otherToken)).body.athleteId;
    const parentDevice = sessions.issue(aId, "id", Date.now());
    const ownedA = await seedOwned(aId, "parent-a", "a"), ownedB = await seedOwned(bId, "parent-b", "b");
    const beforeA = await athletes.get(aId), beforeB = await athletes.get(bId), profileB = await social.getProfile(bId);
    const enrollChild = async sub => {
      users.set(sub, true);
      const signed = token(sub);
      const result = await request("POST", base, undefined, { parentEmail: "a@example.invalid", ageYears: 10, country: "US", residenceConfirmed: true, noticeVersion: "synthetic-notice-v1" });
      assert.equal(result.status, 201);
      const enrollmentId = result.body.enrollmentId, endpoint = `${base}/${enrollmentId}`;
      const c = sdkFlow({ status: "PASS", direct: true }), previousStatusReads = statusReads;
      const claimed = await request("POST", `${endpoint}/claim`, parentToken, { claimToken: c.token, sessionId: uuid("99999999", 99) });
      assert.equal(claimed.status, 200, JSON.stringify(claimed)); assert.equal(claimed.body.status, "approved");
      assert.equal(statusReads, previousStatusReads, "direct claimed session needs no challenge lookup");
      assert.equal((await request("GET", endpoint, parentToken)).body.status, "approved");
      const boot = await request("POST", `${endpoint}/bootstrap`, parentToken, { childToken: signed });
      assert.equal(boot.status, 200, JSON.stringify(boot));
      const childAthleteId = boot.body.childAthleteId, device = sessions.issue(childAthleteId, "id", Date.now());
      for (const bearer of [signed, device]) assert.equal((await request("GET", "/v1/me", bearer)).status, 200);
      return { enrollmentId, endpoint, childAthleteId, signed, device, challenge: c, sub };
    };
    const ownedChild = await enrollChild("rights-child");
    const populated = await seedOwned(ownedChild.childAthleteId, "child", "c");
    const listed = await request("GET", base, parentToken);
    assert.equal(listed.status, 200); assert.ok(listed.body.children.some(c => c.enrollmentId === ownedChild.enrollmentId));
    assert.equal((await request("GET", `${ownedChild.endpoint}/account`, parentToken)).body.status, "active");
    assert.equal((await request("POST", `${ownedChild.endpoint}/retain`, parentToken)).body.retained, true);
    const exported = await request("GET", `${ownedChild.endpoint}/data`, parentToken);
    assert.equal(exported.status, 200); assert.equal(exported.cache, "private, no-store");
    assert.equal(exported.body.account.athleteId, ownedChild.childAthleteId);
    assert.ok(exported.body.activity.some(e => e.id === "legacy-child"));
    assert.equal(exported.body.rating.score, 42); assert.equal(exported.body.picks.length, 1); assert.equal(exported.body.usage.cold, 1);
    assert.equal(exported.body.files.length, 4);
    let downloadedBytes = 0;
    for (const file of exported.body.files) {
      assert.ok(populated.keys.includes(file.key));
      const response = await fetch(file.downloadUrl); assert.equal(response.status, 200);
      const actual = new Uint8Array(await response.arrayBuffer()); assert.deepEqual(actual, populated.payload); downloadedBytes += actual.byteLength;
    }
    assert.ok(!JSON.stringify({ ...exported.body, files: [] }).includes("must-not-export"));
    for (const auth of [otherToken, unverifiedToken, parentDevice, unverifiedDevice]) {
      const expected = auth === otherToken ? 404 : 401;
      for (const [method, suffix] of [["GET", "/account"], ["GET", "/data"], ["DELETE", "/account"], ["POST", "/retain"], ["POST", "/revoke"]]) assert.equal((await request(method, ownedChild.endpoint + suffix, auth)).status, expected);
    }
    const removed = await request("DELETE", `${ownedChild.endpoint}/account`, parentToken);
    assert.equal(removed.status, 200, JSON.stringify(removed)); assert.equal(removed.body.deleted, true);
    assert.equal(removed.body.providerErasureScope, "session-and-embedded-consent", "never claim global/KUID/challenge/adult/log/backup erasure");
    assert.equal(await athletes.get(ownedChild.childAthleteId), null); assert.equal(users.has(ownedChild.sub), false);
    for (const key of populated.keys) assert.equal(await blobs.has(key), false, key);
    assert.deepEqual(await activity.recent(ownedChild.childAthleteId, ""), []);
    assert.equal(await ratings.get(ownedChild.childAthleteId), null); assert.deepEqual(await picks.list(ownedChild.childAthleteId), []);
    assert.deepEqual(await kv.get(`device#${ownedChild.childAthleteId}`), null);
    assert.deepEqual(await social.query(`achievements#${ownedChild.childAthleteId}`, ""), []);
    for (const bearer of [ownedChild.signed, ownedChild.device]) assert.equal((await request("GET", "/v1/me", bearer)).status, 401);
    assert.equal((await social.query("parental-consent", ownedChild.enrollmentId)).length, 0);
    assert.ok(cognitoCommands.some(c => c instanceof AdminDeleteUserCommand && c.input.Username === ownedChild.sub));

    // A real failed provider transport must return202 after local deletion, retain
    // retry references and let existing nightly finish without a deleted bearer.
    const retryChild = await enrollChild("retry-child");
    const retryFiles = await seedOwned(retryChild.childAthleteId, "retry-child", "d");
    const originalDelete = blobs.delete;
    let deniedBeforeDeletion = false;
    blobs.delete = async key => {
      if (retryFiles.keys.includes(key) && !deniedBeforeDeletion) {
        assert.ok(await athletes.get(retryChild.childAthleteId), "identity still present when cleanup begins");
        for (const bearer of [retryChild.signed, retryChild.device]) assert.equal((await request("GET", "/v1/me", bearer)).status, 401, "withdrawal denies both actual HTTP token paths before bytes/identity deletion");
        deniedBeforeDeletion = true;
      }
      return originalDelete(key);
    };
    failProviderDelete = true;
    const partial = await request("POST", `${retryChild.endpoint}/revoke`, parentToken);
    assert.equal(partial.status, 202, JSON.stringify(partial)); assert.equal(partial.body.deletionPending, true); assert.equal(partial.body.deleted, false);
    assert.equal(deniedBeforeDeletion, true);
    assert.equal(await athletes.get(retryChild.childAthleteId), null); assert.equal(users.has(retryChild.sub), false);
    for (const key of retryFiles.keys) assert.equal(await blobs.has(key), false);
    const minimal = await social.get("parental-consent", retryChild.enrollmentId);
    assert.equal(minimal.parentEmail, undefined); assert.equal(minimal.verificationUrl, undefined);
    assert.ok(await social.get("parental-consent", `${retryChild.enrollmentId}:proof`));
    for (const bearer of [retryChild.signed, retryChild.device]) assert.equal((await request("GET", "/v1/me", bearer)).status, 401);
    const swept = await nightly();
    assert.equal(swept.childEnrollments.failed, 0, JSON.stringify(swept));
    assert.equal((await social.query("parental-consent", retryChild.enrollmentId)).length, 0);
    assert.equal(providerDeletes.filter(p => p.sessionId === retryChild.challenge.session).length, 2, "one failed transport and one successful documented hard delete");
    assert.equal(retryChild.challenge.deleted, true);
    assert.deepEqual(await athletes.get(aId), beforeA); assert.deepEqual(await athletes.get(bId), beforeB); assert.deepEqual(await social.getProfile(bId), profileB);
    for (const f of [ownedA, ownedB]) for (const key of f.keys) assert.deepEqual(await blobs.get(key), f.payload, "unrelated A/B owned bytes survive");
    assert.equal((await request("GET", "/v1/me/data", otherToken)).status, 200);
    console.log(`Actual child rights HTTP: ${downloadedBytes} private bytes downloaded across4 real grants; parent isolation/current-email checks; both signed/device tokens denied before deletion; actual local data+C9 identity erased; Kai session-only failure202 and bearerless nightly retry passed. Offline transports only; challenge/KUID/global/adult/log/backup erasure not attested.`);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});
