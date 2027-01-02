// @ts-check
// AWS Lambda entry point for the AeroBeat chart service API (HTTP API, payload v2).
//
// The API never generates: cold requests are queued (202) for GPU workers. So this
// function needs only the stores, the BeatSaver provider (to resolve identity), and the
// version and converter identity the workers use, so cache keys match.
//
// Auth until an account system exists: requests are guests, except a bearer token equal
// to the admin token (Secrets Manager, read once per cold start) is the admin principal.
//
// Environment: BUCKET, TABLE_PREFIX, ADMIN_SECRET_ARN, STABLE_VERSION, STABLE_WEIGHTS,
// CONVERTER_VERSION, CONVERTER_PROFILE.

import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { fetchSongInfo } from "./song-info.js";
import { createNightlySongEligibility } from "./nightly-song-eligibility.js";
import { SecretsManagerClient, GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";
import { createWorkerLauncher, countEc2EligibleQueued } from "./launcher.js";
import { sparkWaitMs } from "./worker-options.js";
import { createDynamoLaunchLease } from "./launch-lease.js";
import { createNightlyBackfill, preserveTerminalJobs, reserveNightlyAdmission, createNightlyAlert, runNightly } from "./nightly-backfill.js";
import { normalizeRecipe, generatorFingerprint, converterFingerprint, bsIntermediateKey, chartKey } from "../../aerobeat-bsgen-service/src/domain/identity.js";
import { createRelayYouTubeProvider } from "./youtube-relay.js";
import { createDeviceAuth, createSessionTokens } from "../../aerobeat-bsgen-service/src/domain/device-auth.js";
import { createPlaylists } from "../../aerobeat-bsgen-service/src/domain/playlists.js";
import { createLeaderboard } from "../../aerobeat-bsgen-service/src/domain/leaderboard.js";
import { createDmca, parseSongKey } from "../../aerobeat-bsgen-service/src/domain/dmca.js";
import { createMusic } from "../../aerobeat-bsgen-service/src/domain/music.js";
import { createAchievements } from "../../aerobeat-bsgen-service/src/domain/achievements.js";
import { createBookmarks } from "../../aerobeat-bsgen-service/src/domain/bookmarks.js";
import { createLibraryUploadProvider } from "../../aerobeat-bsgen-service/src/providers/library-upload.js";
import { createFriends } from "../../aerobeat-bsgen-service/src/domain/friends.js";
import { createGhosts } from "../../aerobeat-bsgen-service/src/domain/ghosts.js";
import { createFriendGraph } from "../../aerobeat-bsgen-service/src/domain/friend-graph.js";
import { createNotify } from "../../aerobeat-bsgen-service/src/domain/notify.js";
import { createSesEmail } from "./ses-email.js";
import { createReferrals } from "../../aerobeat-bsgen-service/src/domain/referrals.js";
import { createFriendActivity } from "../../aerobeat-bsgen-service/src/domain/friend-activity.js";
import { ratingView } from "../../aerobeat-bsgen-service/src/domain/rating.js";
import { createAccounts } from "../../aerobeat-bsgen-service/src/domain/accounts.js";
import { createAccountData } from "../../aerobeat-bsgen-service/src/domain/account-data.js";
import { createAwsAccountRemoval } from "./account-removal.js";
import { createCognitoIdentityProvider } from "../../aerobeat-vendor-cognito/src/index.js";
import { createStripeBillingProvider } from "../../aerobeat-vendor-stripe/src/index.js";
import { createAwsStores } from "./index.js";
import { createRadioStorage } from "./radio-storage.js";
import { runRadioNightly } from "./recs-job.js";
import { directRadio } from "./radio-direct.js";
import { createPipeline } from "../../aerobeat-bsgen-service/src/pipeline/generate.js";
import { createApi } from "../../aerobeat-bsgen-service/src/api/handler.js";
import { createQueueEstimator } from "../../aerobeat-bsgen-service/src/domain/queue-estimate.js";
import { createBeatSaverProvider } from "../../aerobeat-bsgen-service/src/providers/beatsaver.js";

import { createRecordingCloudRuntime } from "./recording-cloud-runtime.js";

const env = process.env;
const prefix = env.TABLE_PREFIX ?? "aerobeat-";

/** @type {Promise<{launcher: ReturnType<typeof createWorkerLauncher> | null, api: ReturnType<typeof createApi>, nightly: (options: any, remaining?: () => number) => Promise<unknown>, recordingRuntime: Awaited<ReturnType<typeof createRecordingCloudRuntime>> | undefined}> | null} */
let ready = null;

async function init() {
  const stores = await createAwsStores({
    bucket: String(env.BUCKET),
    s3: env.AWS_ENDPOINT_URL_S3 ? { forcePathStyle: true } : undefined,
    tables: { catalog: `${prefix}catalog`, queue: `${prefix}queue`, takedowns: `${prefix}takedowns`, usage: `${prefix}usage`, athletes: `${prefix}athletes`, meta: `${prefix}meta`, activity: `${prefix}activity`, social: `${prefix}social` },
    ensure: false,
  });
  // ADMIN_TOKEN is for local runs only; deployed functions read Secrets Manager.
  const secret = env.ADMIN_SECRET_ARN
    ? (await new SecretsManagerClient({}).send(new GetSecretValueCommand({ SecretId: env.ADMIN_SECRET_ARN }))).SecretString ?? ""
    : env.ADMIN_TOKEN ?? "";
  const stripe = env.STRIPE_SECRET_ARN
    ? JSON.parse((await new SecretsManagerClient({}).send(new GetSecretValueCommand({ SecretId: env.STRIPE_SECRET_ARN }))).SecretString ?? "{}")
    : null;
  const unavailable = async () => { throw Object.assign(new Error("generation runs on GPU workers"), { code: "compute_unavailable" }); };
  const pipelineDeps = {
    ...stores,
    compute: { run: unavailable, capacity: async () => ({ available: false, devices: 0 }), weightsHash: async () => String(env.STABLE_WEIGHTS) },
    providers: {
      // Allow transient recovery at 8s per attempt, but share a 20s deadline
      // across metadata, archive and backoff, below Lambda's 29s deadline.
      // GPU workers retain the long provider defaults without an overall cap.
      beatsaver: createBeatSaverProvider({ timeoutMs: 8_000, attempts: 2, resolveTimeoutMs: 20_000 }),
      // YouTube goes through the home-network relay (spark-d); see youtube-relay.js.
      youtube: createRelayYouTubeProvider({ blobs: stores.blobs, requestOnMiss: true }),
      // My Music: athletes' library songs (uploads and relayed YouTube links), by file hash.
      upload: createLibraryUploadProvider({ blobs: stores.blobs }),
    },
    gate: { inspect: unavailable },
    workDir: "/tmp/aerobeat",
    converter: { converterVersion: String(env.CONVERTER_VERSION), profileHash: String(env.CONVERTER_PROFILE ?? "default") },
    versions: { stable: { version: String(env.STABLE_VERSION), weightsHash: String(env.STABLE_WEIGHTS) }, preview: null, legacy: null },
  };
  const pipeline = createPipeline(pipelineDeps);
  const nightlyPipeline = createPipeline({ ...pipelineDeps, queue: preserveTerminalJobs(stores.queue) });
  // Vendors are composed here, the only place that names them.
  // Session-token signing key for device-code sign-in (Secrets Manager).
  const sessionKey = env.SESSION_SECRET_ARN ? String((await new SecretsManagerClient({}).send(new GetSecretValueCommand({ SecretId: env.SESSION_SECRET_ARN }))).SecretString) : null;
  const sessionTokens = sessionKey ? createSessionTokens(sessionKey) : undefined;
  const billingProvider = stripe ? createStripeBillingProvider({ secretKey: stripe.secretKey, webhookSecret: stripe.webhookSecret, priceId: stripe.priceId }) : undefined;
  // A signed ID token can outlive deletion of its Cognito user. Recheck current
  // user standing before account resolution can bootstrap an athlete.
  const { CognitoIdentityProviderClient, AdminGetUserCommand, AdminDeleteUserCommand } = await import("@aws-sdk/client-cognito-identity-provider");
  const cognito = new CognitoIdentityProviderClient({});
  const accounts = createAccounts({
    sessionTokens,
    identity: env.USER_POOL_ID
      ? createCognitoIdentityProvider({ region: env.AWS_REGION ?? "us-east-1", userPoolId: env.USER_POOL_ID, clientId: String(env.USER_POOL_CLIENT_ID).split(";"),
          getUser: username => cognito.send(new AdminGetUserCommand({ UserPoolId: env.USER_POOL_ID, Username: username })) })
      : async () => null,
    athletes: /** @type {any} */ (stores).athletes,
    billing: billingProvider,
    adminToken: secret || undefined,
  });
  // Rechecks and nightly share one pool-wide lease; background work alone never starts EC2.
  const launchLease = createDynamoLaunchLease({ table: `${prefix}meta` });
  const waitMs = sparkWaitMs(env);
  const countQueued = async () => countEc2EligibleQueued(await stores.queue.list(), { waitMs });
  const launcher = env.WORKER_LAUNCH_TEMPLATE ? createWorkerLauncher({
    launchTemplate: env.WORKER_LAUNCH_TEMPLATE, launchLease,
    minQueued: Number(env.WORKER_MIN_QUEUED ?? 1),
    countQueued,
  }) : null;
  const meta = /** @type {any} */ (stores);
  // Provider song metadata (including selected Standard Expert/Hard NPS) is
  // supplied by fetchSongInfo below; playlist checks use a fresh lookup.
  // Capture files go straight between the game and S3 through short-lived presigned URLs.
  const { S3Client, PutObjectCommand, GetObjectCommand } = await import("@aws-sdk/client-s3");
  const { getSignedUrl } = await import("@aws-sdk/s3-request-presigner");
  const s3c = new S3Client({});
  const captures = {
    // The signature covers Content-Length, so S3 refuses any upload whose size differs from
    // the declared one; the API caps the declared size, so the cap is enforced.
    /** @param {string} key @param {number} bytes */
    presignPut: (key, bytes) => getSignedUrl(s3c, new PutObjectCommand({ Bucket: String(env.BUCKET), Key: key, ContentType: "application/octet-stream", ContentLength: bytes }), { expiresIn: 3600, signableHeaders: new Set(["content-length", "content-type"]) }),
    /** @param {string} key */
    presignGet: (key) => getSignedUrl(s3c, new GetObjectCommand({ Bucket: String(env.BUCKET), Key: key }), { expiresIn: 3600 }),
  };
  // Under-13 at the age step: delete the Cognito user(s) and the athlete record; keep nothing.
  /** @param {string} athleteId */
  const removeAccount = async (athleteId) => {
    const a = await meta.athletes.get(athleteId);
    for (const ident of a?.identities ?? []) {
      if (!String(ident).startsWith("cognito:") || !env.USER_POOL_ID) continue;
      await cognito.send(new AdminDeleteUserCommand({ UserPoolId: env.USER_POOL_ID, Username: String(ident).slice(8) })).catch((e) => { if (e.name !== "UserNotFoundException") throw e; });
    }
    await meta.athletes.remove(athleteId);
  };
  const friends = meta.social ? createFriends({ social: meta.social, removeAccount }) : undefined;
  const graph = meta.social ? createFriendGraph({ social: meta.social, settings: meta.settings }) : undefined;
  const ghosts = meta.social ? createGhosts({ social: meta.social, blobs: stores.blobs, files: captures, graph }) : undefined;
  // Charted maps for the offline mirror; cached per Lambda instance for an hour.
  let catalogCache = { at: 0, rows: /** @type {any[]} */ ([]) };
  const catalogMaps = async (fresh = false) => {
    if (!fresh && Date.now() - catalogCache.at < 3_600_000) return catalogCache.rows;
    const { DynamoDBClient } = await import("@aws-sdk/client-dynamodb");
    const { DynamoDBDocumentClient, ScanCommand } = await import("@aws-sdk/lib-dynamodb");
    const d = DynamoDBDocumentClient.from(new DynamoDBClient({}));
    /** @type {any[]} */ const rows = []; let start;
    do { const r = await d.send(new ScanCommand({ TableName: `${prefix}catalog`, ProjectionExpression: "provider, mapId, inputDigest, createdAt", ExclusiveStartKey: start })); rows.push(...(r.Items ?? [])); start = r.LastEvaluatedKey; } while (start);
    catalogCache = { at: Date.now(), rows }; return rows;
  };
  // The daily fallback skips playlists with a tombstoned song (DMCA).
  const isBlocked = async (/** @type {string} */ k) => { const r = parseSongKey(k); return Boolean(await stores.takedowns.get(r.provider, r.mapId)); };
  const playlists = createPlaylists({ store: meta.playlistStore, settings: meta.settings, isBlocked });
  // SES is wired, but email still requires the explicit live switch and postal address.
  // SMS remains unwired until toll-free registration. Unsubscribe links use the session key.
  const notify = meta.social ? createNotify({ social: meta.social, athletes: meta.athletes, settings: meta.settings,
    email: createSesEmail(), unsubscribeSecret: sessionKey ?? secret }) : undefined;
  const referrals = meta.social ? createReferrals({ social: meta.social, athletes: meta.athletes, billing: billingProvider, settings: meta.settings,
    onCredited: notify ? (a) => notify.notify(a, "referral_earned") : undefined }) : undefined;
  const friendActivity = meta.social ? createFriendActivity({ social: meta.social,
    score: async (a) => { const r = await meta.ratings.get(a); return r ? ratingView(r).score : null; },
    playlistTitle: async (id) => (await meta.playlistStore.get(id))?.title ?? null }) : undefined;
  // Shared eligibility for private Save and public charts-only package reads.
  // Catalog + cached provider metadata only; never fetch or generate on admission.
  const isKnownPublicSong = async (ref) => {
    if (ref.provider !== "beatsaver" || !(await stores.catalog.hasMap(ref.provider, ref.mapId))) return false;
    const info = await meta.activity?.getSongInfo(`beatsaver:${ref.mapId}`);
    return info?.available === true && info.nsfw !== true;
  };
  // My Music: library files go browser <-> S3 through the same presigned URLs as captures.
  const music = meta.social ? createMusic({ social: meta.social, blobs: stores.blobs, files: captures, pipeline, picks: meta.picks, settings: meta.settings,
    takedowns: stores.takedowns, isKnownPublicSong, onQueued: undefined }) : undefined;
  // DMCA notices, strikes and the inbox; `library` lets a notice delete library audio and strike the uploaders.
  const dmca = meta.social ? createDmca({ social: meta.social, settings: meta.settings, playlists, takedowns: stores.takedowns, pipeline, notify,
    chartsFor: (p, m) => stores.catalog.listByMap(p, m), library: music?.forDmca }) : undefined;
  const leaderboard = meta.social ? createLeaderboard({ social: meta.social, athletes: meta.athletes, playlists }) : undefined;
  const achievements = meta.social ? createAchievements({ social: meta.social }) : undefined;
  // Account bookmarks (aerobeat-web-ui-8ok2): bookmarks#<athleteId> partition in the social table.
  const bookmarks = meta.social ? createBookmarks({ social: meta.social }) : undefined;
  const accountRemoval = meta.social ? createAwsAccountRemoval({ athletes: meta.athletes, billingProvider, cognito, userPoolId: env.USER_POOL_ID }) : undefined;
  // Never fall back to the chart bucket for private recording media.
  const recordingRuntime = env.RECORDINGS_BUCKET
    ? await createRecordingCloudRuntime({ settings: meta.settings, env })
    : undefined;
  const recordings = recordingRuntime?.recordings;
  const accountData = accountRemoval ? createAccountData({ athletes: meta.athletes, social: meta.social,
    activity: meta.activity, ratings: meta.ratings, picks: meta.picks, usage: stores.usage, kv: meta.kv,
    blobs: stores.blobs, files: captures, friends, graph, friendActivity, achievements, ghosts, recordings,
    removeAccount: async athleteId => {
      // Secure late-upload cleanup before billing and identity removal.
      if (recordings) await recordings.forget(athleteId);
      return accountRemoval.finish(athleteId);
    },
  }) : undefined;
  const queueEstimate = createQueueEstimator({ list: () => stores.queue.listSummary(), get: id => stores.queue.get(id), log: m => console.log(m) });
  const api = createApi({ radio: createRadioStorage(stores.blobs), queueEstimate, accountData, leaderboard, recordings, ghosts, achievements, bookmarks, dmca, music, pipeline, isKnownPublicSong, usage: stores.usage, ...accounts, settings: recordingRuntime?.settings ?? meta.settings, picks: meta.picks, playlists, activity: meta.activity, ratings: meta.ratings, captures, catalogMaps, friends, graph, friendActivity, referrals, notify, deviceAuth: sessionTokens ? createDeviceAuth({ store: meta.kv, tokens: sessionTokens, verificationUri: "https://www.aerobeat-workouts.com/link/" }) : undefined, fetchSongInfo, onQueued: undefined });
  // Normalize the actual bundled service default, deliberately omitting analysis overrides.
  const defaultRecipe = normalizeRecipe({ bsgenVersion: String(env.STABLE_VERSION), weightsHash: String(env.STABLE_WEIGHTS) });
  const identity = { generatorFingerprint: generatorFingerprint(defaultRecipe), converterFingerprint: converterFingerprint(pipelineDeps.converter),
    stableVersion: env.STABLE_VERSION, weightsHash: env.STABLE_WEIGHTS, converterVersion: env.CONVERTER_VERSION };
  const backfillLauncher = env.WORKER_LAUNCH_TEMPLATE ? createWorkerLauncher({ launchTemplate: env.WORKER_LAUNCH_TEMPLATE, launchLease,
    countQueued }) : null;
  const alert = createNightlyAlert({ notify });
  let admissionDoc;
  const reconcile = createNightlyBackfill({ identity,
    analyzedFingerprint: generatorFingerprint({ ...defaultRecipe, musicalAnalysisVersion: "1.0.0" }),
    reserveAdmission: async (day, cap) => {
      if (!admissionDoc) {
        const { DynamoDBClient } = await import("@aws-sdk/client-dynamodb");
        const { DynamoDBDocumentClient } = await import("@aws-sdk/lib-dynamodb");
        admissionDoc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
      }
      return reserveNightlyAdmission(admissionDoc, `${prefix}meta`, day, cap);
    },
    // Backend2 supplies these existing worker-runtime pins only after verifying its actual rollout.
    workerIdentity: { generatorFingerprint: env.WORKER_GENERATOR_FINGERPRINT, converterFingerprint: env.WORKER_CONVERTER_FINGERPRINT, minPriority: Number(env.WORKER_MIN_PRIORITY ?? 1) },
    keysFor: (ref, digest) => { const intermediateKey = bsIntermediateKey(defaultRecipe, ref, digest); return { intermediateKey, chartKey: chartKey(intermediateKey, identity.converterFingerprint) }; },
    catalogRows: () => catalogMaps(true), catalog: stores.catalog, blobs: stores.blobs, queue: stores.queue, pipeline: nightlyPipeline,
    playlists, settings: meta.settings, kv: meta.kv,
    takenDown: ref => stores.takedowns.get(ref.provider, ref.mapId),
    eligible: createNightlySongEligibility({ activity: meta.activity }),
    getJson: async (path, deadline) => {
      const response = await fetch(`${env.API_BASE_URL ?? "https://api.aerobeat-workouts.com"}${path}`, { method: "GET", redirect: "error",
        headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(Math.max(1, Math.min(20000, deadline - Date.now()))) });
      if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
      return response.json();
    },
    launch: backfillLauncher ? () => backfillLauncher.ensureWorker() : undefined,
    alert,
  });
  // Same existing nightly controller; no additional timer or service.
  const nightly = async (options, remaining) => {
    const result = await runNightly({ reconcile, alert, accountRemoval, referrals, dmca, notify }, options);
    if (!options.dryRun) {
      try {
        result.radio = await runRadioNightly({ doc: stores.doc, prefix, blobs: stores.blobs,
          recipe: defaultRecipe, converter: pipelineDeps.converter, yearFile: new URL('./radio-years.json', import.meta.url), remaining });
      } catch (error) {
        // Do not replay the other nightly jobs on a Radio failure.
        result.radio = { failed: true, reason: error.name };
      }
    }
    return result;
  };
  return { api, nightly, recordingRuntime, launcher };
}

/** @param {any} event */
export async function handler(event, context) {
  if (event.job === 'radio-only') return directRadio(event, context);
  // CORS preflight: API Gateway adds the allow headers; we only need a 2xx.
  if (event.source !== "aws.batch" && event.requestContext?.http?.method === "OPTIONS") return { statusCode: 204, headers: {}, body: "" };
  ready ??= init().catch((e) => { ready = null; throw e; });
  const { api, nightly, recordingRuntime, launcher } = await ready;
  if (!event.requestContext && event.job === "queue-recheck" && event.source !== "aws.batch") {
    return launcher ? launcher.ensureWorker() : { launched: false, disabled: true };
  }
  if (event.source === "aws.batch") return recordingRuntime ? recordingRuntime.handleEvent(event) : { handled: false };
  if (event.job === "nightly") {
    const r = await nightly({ dryRun: event.backfillDryRun === true,
      budgetMs: context?.getRemainingTimeInMillis ? Math.max(0, context.getRemainingTimeInMillis() - 25000) : 180000 },
      context?.getRemainingTimeInMillis ? () => context.getRemainingTimeInMillis() : undefined);
    if (!event.backfillDryRun) console.log(JSON.stringify({ nightly: r }));
    return r;
  }
  return handleHttp(event, api);
}

/** @param {any} event @param {any} api */
export async function handleHttp(event, api) {
  const method = event.requestContext?.http?.method;
  const route = method === "POST" && event.rawPath === "/v1/music/playlists" ? "/v1/music/playlists"
    : method === "PUT" && /^\/v1\/music\/playlists\/[^/]+$/.test(event.rawPath) ? "/v1/music/playlists/:id" : null;
  if (!route) return dispatchHttp(event, api);
  const start = performance.now();
  let status = 500;
  try {
    const response = await dispatchHttp(event, api);
    status = response.statusCode;
    return response;
  } finally {
    console.log(JSON.stringify({ method, route, status, durationMs: Math.round(performance.now() - start) }));
  }
}

/** @param {any} event @param {any} api */
async function dispatchHttp(event, api) {
  const raw = event.body ? Buffer.from(event.body, event.isBase64Encoded ? "base64" : "utf8") : null;
  const type = String(event.headers?.["content-type"] ?? "");
  // Stripe webhooks are verified against the exact bytes, so they stay unparsed.
  const isWebhook = (event.rawPath ?? "").startsWith("/v1/billing/webhook");
  let body;
  if (raw && type.includes("json") && !isWebhook) {
    // Node's SyntaxError may include private request bytes. Never log or rethrow it.
    try { body = JSON.parse(raw.toString("utf8")); }
    catch { return httpResponse(event, { status: 400, body: { error: "invalid_json" } }); }
  } else if (raw) body = new Uint8Array(raw);
  const res = await api.handle({
    method: event.requestContext?.http?.method ?? "GET",
    path: event.rawPath ?? "/",
    query: event.queryStringParameters ?? {},
    headers: event.headers ?? {},
    body,
  });
  return httpResponse(event, res);
}

/** @param {any} event @param {any} res */
export function httpResponse(event, res) {
  const headers = { ...(res.headers ?? {}) };
  let bytes;
  if (res.body instanceof Uint8Array) bytes = Buffer.from(res.body);
  else { bytes = Buffer.from(JSON.stringify(res.body ?? null)); headers["content-type"] ??= "application/json"; }
  // Lambda caps responses at 6 MB; converted bundles are ~3.5 MB raw, ~240 KB gzipped.
  const accepts = String(event.headers?.["accept-encoding"] ?? "").includes("gzip");
  // Bodies over ~4 MB would exceed the 6 MB limit once base64-encoded, so they are always
  // gzipped (every browser and HTTP library decodes it; curl needs --compressed).
  if ((accepts || bytes.length > 4_000_000) && bytes.length > 1024) { bytes = gzipSync(bytes); headers["content-encoding"] = "gzip"; }
  // Only after the service has checked availability and takedowns. Hash the
  // actual representation, not the stored archive or a different encoding.
  const publicPackage = event.requestContext?.http?.method === 'GET' &&
      /^\/v1\/maps\/beatsaver\/[0-9a-fA-F]+\/package$/.test(event.rawPath);
  // A miss can become a hit as soon as a pending chart job finishes.
  if (publicPackage && res.status >= 400) headers['cache-control'] = 'no-store';
  if (publicPackage && res.status === 200) {
    const etag = `"${createHash('sha256').update(bytes).digest('hex')}"`;
    const cache = { etag, vary: 'Origin, Accept-Encoding', 'cache-control': 'public, no-cache' };
    const condition = String(event.headers?.['if-none-match'] ?? '').trim();
    if (condition === '*' || condition.split(',').some(tag => tag.trim().replace(/^W\//, '') === etag)) {
      return { statusCode: 304, headers: cache, body: '' };
    }
    Object.assign(headers, cache);
  }
  return { statusCode: res.status, headers, body: bytes.toString("base64"), isBase64Encoded: true };
}
