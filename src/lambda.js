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
import { timingSafeEqual } from "node:crypto";
import { SecretsManagerClient, GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";
import { CognitoIdentityProviderClient, AdminUpdateUserAttributesCommand } from "@aws-sdk/client-cognito-identity-provider";
import { createCognitoIdentity, firstIdentity } from "../../aerobeat-bsgen-service/src/identity/cognito.js";
import { createStripeBilling } from "../../aerobeat-bsgen-service/src/billing/stripe.js";
import { createAwsStores } from "./index.js";
import { createPipeline } from "../../aerobeat-bsgen-service/src/pipeline/generate.js";
import { createApi } from "../../aerobeat-bsgen-service/src/api/handler.js";
import { createBeatSaverProvider } from "../../aerobeat-bsgen-service/src/providers/beatsaver.js";

const env = process.env;
const prefix = env.TABLE_PREFIX ?? "aerobeat-";

/** @type {Promise<{api: ReturnType<typeof createApi>}> | null} */
let ready = null;

async function init() {
  const stores = await createAwsStores({
    bucket: String(env.BUCKET),
    s3: env.AWS_ENDPOINT_URL_S3 ? { forcePathStyle: true } : undefined,
    tables: { catalog: `${prefix}catalog`, queue: `${prefix}queue`, takedowns: `${prefix}takedowns`, usage: `${prefix}usage` },
    ensure: false,
  });
  // ADMIN_TOKEN is for local runs only; deployed functions read Secrets Manager.
  const secret = env.ADMIN_SECRET_ARN
    ? (await new SecretsManagerClient({}).send(new GetSecretValueCommand({ SecretId: env.ADMIN_SECRET_ARN }))).SecretString ?? ""
    : env.ADMIN_TOKEN ?? "";
  const adminToken = Buffer.from(secret);
  const stripe = env.STRIPE_SECRET_ARN
    ? JSON.parse((await new SecretsManagerClient({}).send(new GetSecretValueCommand({ SecretId: env.STRIPE_SECRET_ARN }))).SecretString ?? "{}")
    : null;
  const unavailable = async () => { throw Object.assign(new Error("generation runs on GPU workers"), { code: "compute_unavailable" }); };
  const pipeline = createPipeline({
    ...stores,
    compute: { run: unavailable, capacity: async () => ({ available: false, devices: 0 }), weightsHash: async () => String(env.STABLE_WEIGHTS) },
    providers: {
      beatsaver: createBeatSaverProvider(),
      // YouTube needs the home-network downloader (spark-d); until a relay exists the
      // AWS API refuses it clearly rather than as an unknown provider.
      youtube: {
        async resolve() { throw Object.assign(new Error("YouTube songs are not available yet"), { code: "compute_unavailable" }); },
        async audio() { throw Object.assign(new Error("YouTube songs are not available yet"), { code: "compute_unavailable" }); },
      },
    },
    gate: { inspect: unavailable },
    workDir: "/tmp/aerobeat",
    converter: { converterVersion: String(env.CONVERTER_VERSION), profileHash: String(env.CONVERTER_PROFILE ?? "default") },
    versions: { stable: { version: String(env.STABLE_VERSION), weightsHash: String(env.STABLE_WEIGHTS) }, preview: null, legacy: null },
  });
  const api = createApi({
    pipeline,
    usage: stores.usage,
    resolveIdentity: firstIdentity(
      async (token) => {
        if (!token || !adminToken.length) return null;
        const t = Buffer.from(token);
        return t.length === adminToken.length && timingSafeEqual(t, adminToken) ? { subject: "admin", tier: "admin", verified: true } : null;
      },
      env.USER_POOL_ID ? createCognitoIdentity({ region: env.AWS_REGION ?? "us-east-1", userPoolId: env.USER_POOL_ID, clientId: String(env.USER_POOL_CLIENT_ID) }) : async () => null,
    ),
    billing: stripe ? createStripeBilling({ secretKey: stripe.secretKey, webhookSecret: stripe.webhookSecret, priceId: stripe.priceId }) : undefined,
    tiers: env.USER_POOL_ID ? {
      async getTier(subject) {
        const cip = new CognitoIdentityProviderClient({});
        const { ListUsersCommand } = await import("@aws-sdk/client-cognito-identity-provider");
        const u = (await cip.send(new ListUsersCommand({ UserPoolId: env.USER_POOL_ID, Filter: `sub = "${subject.replace(/"/g, "")}"`, Limit: 1 }))).Users?.[0];
        return u?.Attributes?.find((a) => a.Name === "custom:tier")?.Value ?? (u ? "free" : null);
      },
      async setTier(subject, tier) {
        // Cognito usernames for Google accounts differ from sub; look up by sub filter.
        const cip = new CognitoIdentityProviderClient({});
        const { ListUsersCommand } = await import("@aws-sdk/client-cognito-identity-provider");
        const found = await cip.send(new ListUsersCommand({ UserPoolId: env.USER_POOL_ID, Filter: `sub = "${subject.replace(/"/g, "")}"`, Limit: 1 }));
        const username = found.Users?.[0]?.Username;
        if (!username) throw Object.assign(new Error("no athlete with that id"), { code: "provider_not_found" });
        await cip.send(new AdminUpdateUserAttributesCommand({ UserPoolId: env.USER_POOL_ID, Username: username, UserAttributes: [{ Name: "custom:tier", Value: tier }] }));
      },
    } : undefined,
  });
  return { api };
}

/** @param {any} event */
export async function handler(event) {
  ready ??= init().catch((e) => { ready = null; throw e; });
  const { api } = await ready;
  const raw = event.body ? Buffer.from(event.body, event.isBase64Encoded ? "base64" : "utf8") : null;
  const type = String(event.headers?.["content-type"] ?? "");
  // Stripe webhooks are verified against the exact bytes, so they stay unparsed.
  const isWebhook = (event.rawPath ?? "").startsWith("/v1/billing/webhook");
  const body = raw && type.includes("json") && !isWebhook ? JSON.parse(raw.toString("utf8")) : raw ? new Uint8Array(raw) : undefined;
  const res = await api.handle({
    method: event.requestContext?.http?.method ?? "GET",
    path: event.rawPath ?? "/",
    query: event.queryStringParameters ?? {},
    headers: event.headers ?? {},
    body,
  });
  const headers = { ...(res.headers ?? {}) };
  let bytes;
  if (res.body instanceof Uint8Array) bytes = Buffer.from(res.body);
  else { bytes = Buffer.from(JSON.stringify(res.body ?? null)); headers["content-type"] ??= "application/json"; }
  // Lambda caps responses at 6 MB; converted bundles are ~3.5 MB raw, ~240 KB gzipped.
  const accepts = String(event.headers?.["accept-encoding"] ?? "").includes("gzip");
  if (accepts && bytes.length > 1024) { bytes = gzipSync(bytes); headers["content-encoding"] = "gzip"; }
  return { statusCode: res.status, headers, body: bytes.toString("base64"), isBase64Encoded: true };
}
