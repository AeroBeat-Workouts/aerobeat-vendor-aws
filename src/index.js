// @ts-check
// AWS implementations of the aerobeat-bsgen-service vendor seams.
//
// The service never imports AWS. This package supplies BlobStore (S3), CatalogStore,
// QueueStore and TakedownStore (DynamoDB). It must pass the same contract tests the
// local implementations pass; see test/contract.test.js, which runs against local
// emulators (S3Mock, DynamoDB Local), never real AWS.
//
// The queue is the part that needs care. SQS visibility timeouts cannot fence a stale
// worker, so the lease lives in DynamoDB and every complete/fail is a conditional
// write on the exact leaseId. A worker whose lease was reissued gets `stale_lease`.

import { createHash, randomUUID } from "node:crypto";
import { readyForEc2 } from "./worker-options.js";
import { isDeepStrictEqual } from "node:util";
import { admitRestart } from "../../aerobeat-bsgen-service/src/domain/restart-limit.js";
import { canonicalMapId } from "../../aerobeat-bsgen-service/src/domain/identity.js";
import {
  S3Client, GetObjectCommand, PutObjectCommand, HeadObjectCommand,
  ListObjectsV2Command, DeleteObjectCommand, CreateBucketCommand, HeadBucketCommand, PutBucketTaggingCommand,
} from "@aws-sdk/client-s3";
import { DynamoDBClient, CreateTableCommand, DescribeTableCommand } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient, GetCommand, PutCommand, DeleteCommand, QueryCommand,
  UpdateCommand, ScanCommand, TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";

/** Everything this package creates is tagged, so it can be found and removed. */
export const PROJECT_TAG = Object.freeze({ Key: "project", Value: "aerobeat" });

/** @param {Uint8Array} b */
const sha256 = (b) => createHash("sha256").update(b).digest("hex");

/** @param {unknown} e */
const isNotFound = (e) => {
  const err = /** @type {{name?: string, $metadata?: {httpStatusCode?: number}}} */ (e);
  return err?.name === "NoSuchKey" || err?.name === "NotFound" || err?.$metadata?.httpStatusCode === 404;
};

/**
 * @param {{bucket: string, prefix?: string, client?: S3Client, s3?: import("@aws-sdk/client-s3").S3ClientConfig}} o
 */
export function createS3BlobStore({ bucket, prefix = "", client, s3 }) {
  const c = client ?? new S3Client(s3 ?? {});
  /** @param {string} key */
  const k = (key) => {
    if (typeof key !== "string" || key.length === 0 || key.split("/").includes("..")) {
      throw new Error(`blob key escapes the store root: ${key}`);
    }
    return `${prefix}${key}`;
  };
  return {
    /** @param {string} key */
    async get(key) {
      try {
        const out = await c.send(new GetObjectCommand({ Bucket: bucket, Key: k(key) }));
        return new Uint8Array(await /** @type {any} */ (out.Body).transformToByteArray());
      } catch (e) {
        if (isNotFound(e)) return null;
        throw e;
      }
    },
    /**
     * @param {string} key
     * @param {Uint8Array} body
     * @param {{ifAbsent: true, contentType: 'image/png' | 'image/ktx2' | 'application/json' | 'application/gzip'}} [options]
     */
    async put(key, body, options) {
      const target = { Bucket: bucket, Key: k(key) };
      const input = { ...target, Body: body, Tagging: `${PROJECT_TAG.Key}=${PROJECT_TAG.Value}` };
      const digest = sha256(body);
      if (options?.ifAbsent === true) {
        const { contentType } = options;
        const schedule = contentType === "application/json" && key.startsWith("stations/");
        // he4qe: score files computed on first play are immutable, create-only gzip JSON.
        const score = contentType === "application/gzip" && key.startsWith("song-scores/v1/");
        if (!schedule && !score && contentType !== "image/png" && contentType !== "image/ktx2") {
          throw new TypeError("Unsupported conditional blob content type");
        }
        const checksum = Buffer.from(digest, "hex").toString("base64");
        try {
          await c.send(new PutObjectCommand({
            ...input, IfNoneMatch: "*", ContentType: contentType,
            ChecksumAlgorithm: "SHA256", ChecksumSHA256: checksum,
          }));
        } catch (e) {
          const err = /** @type {{$metadata?: {httpStatusCode?: number}}} */ (e);
          if (err?.$metadata?.httpStatusCode !== 412) throw e;
          const stored = await c.send(new HeadObjectCommand({ ...target, ChecksumMode: "ENABLED" }));
          if (stored.ChecksumSHA256 !== checksum) {
            throw new Error(schedule ? "Existing schedule checksum mismatch" : `Existing blob SHA256 checksum mismatch: ${key}`);
          }
        }
      } else {
        await c.send(new PutObjectCommand(input));
      }
      return { key, bytes: body.byteLength, sha256: digest };
    },
    /** @param {string} key */
    async has(key) {
      try {
        await c.send(new HeadObjectCommand({ Bucket: bucket, Key: k(key) }));
        return true;
      } catch (e) {
        if (isNotFound(e)) return false;
        throw e;
      }
    },
    /** Key-only enumeration for account export/removal; no private-body downloads. @param {string} p */
    async listKeys(p) {
      const out = []; let token;
      do {
        const page = await c.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: k(p), ContinuationToken: token }));
        for (const obj of page.Contents ?? []) if (obj.Key?.startsWith(k(p))) out.push({ key: obj.Key.slice(prefix.length), bytes: obj.Size ?? 0 });
        token = page.NextContinuationToken;
      } while (token);
      return out;
    },
    /** @param {string} p */
    async list(p) {
      /** @type {{key: string, bytes: number, sha256: string}[]} */
      const out = [];
      let token;
      do {
        const page = await c.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: `${prefix}${p}`, ContinuationToken: token }));
        for (const obj of page.Contents ?? []) {
          const key = /** @type {string} */ (obj.Key).slice(prefix.length);
          const body = await this.get(key);
          out.push({ key, bytes: obj.Size ?? 0, sha256: body ? sha256(body) : "" });
        }
        token = page.NextContinuationToken;
      } while (token);
      return out;
    },
    /** @param {string} key */
    async delete(key) {
      // CDN invalidation for takedowns belongs here once CloudFront exists.
      await c.send(new DeleteObjectCommand({ Bucket: bucket, Key: k(key) }));
    },
  };
}

/**
 * Create the tables this package needs, if missing. Single-table-per-store keeps the
 * access patterns obvious; volumes here are small (tens of thousands of rows).
 * @param {DynamoDBClient} client
 * @param {{catalog: string, queue: string, takedowns: string, usage?: string, athletes?: string, meta?: string, activity?: string, social?: string}} names
 */
export async function ensureTables(client, names) {
  /** @type {Array<import("@aws-sdk/client-dynamodb").CreateTableCommandInput>} */
  const specs = [
    {
      TableName: names.catalog,
      KeySchema: [{ AttributeName: "chartKey", KeyType: "HASH" }],
      AttributeDefinitions: [
        { AttributeName: "chartKey", AttributeType: "S" },
        { AttributeName: "mapRef", AttributeType: "S" },
        { AttributeName: "intermediateKey", AttributeType: "S" },
      ],
      GlobalSecondaryIndexes: [
        { IndexName: "byMap", KeySchema: [{ AttributeName: "mapRef", KeyType: "HASH" }], Projection: { ProjectionType: "ALL" } },
        { IndexName: "byIntermediate", KeySchema: [{ AttributeName: "intermediateKey", KeyType: "HASH" }], Projection: { ProjectionType: "ALL" } },
      ],
    },
    {
      TableName: names.queue,
      KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
      AttributeDefinitions: [
        { AttributeName: "id", AttributeType: "S" },
        { AttributeName: "intermediateKey", AttributeType: "S" },
      ],
      GlobalSecondaryIndexes: [
        { IndexName: "byKey", KeySchema: [{ AttributeName: "intermediateKey", KeyType: "HASH" }], Projection: { ProjectionType: "ALL" } },
      ],
    },
    ...(names.athletes ? [{
      TableName: names.athletes,
      KeySchema: [{ AttributeName: "athleteId", KeyType: "HASH" }],
      AttributeDefinitions: [{ AttributeName: "athleteId", AttributeType: "S" }],
    }] : []),
    ...(names.meta ? [{
      TableName: names.meta,
      KeySchema: [{ AttributeName: "pk", KeyType: "HASH" }],
      AttributeDefinitions: [{ AttributeName: "pk", AttributeType: "S" }],
    }] : []),
    ...(names.activity ? [{
      TableName: names.activity,
      KeySchema: [{ AttributeName: "athleteId", KeyType: "HASH" }, { AttributeName: "sk", KeyType: "RANGE" }],
      AttributeDefinitions: [{ AttributeName: "athleteId", AttributeType: "S" }, { AttributeName: "sk", AttributeType: "S" }],
    }] : []),
    ...(names.social ? [{
      // Friends: pk "ath#<id>" | "code#<CODE>" | "handle#<name>#<n>", sk "profile" | "key" | …
      TableName: names.social,
      KeySchema: [{ AttributeName: "pk", KeyType: "HASH" }, { AttributeName: "sk", KeyType: "RANGE" }],
      AttributeDefinitions: [{ AttributeName: "pk", AttributeType: "S" }, { AttributeName: "sk", AttributeType: "S" }],
    }] : []),
    ...(names.usage ? [{
      TableName: names.usage,
      KeySchema: [{ AttributeName: "subject", KeyType: "HASH" }],
      AttributeDefinitions: [{ AttributeName: "subject", AttributeType: "S" }],
    }] : []),
    {
      TableName: names.takedowns,
      KeySchema: [{ AttributeName: "mapRef", KeyType: "HASH" }, { AttributeName: "sk", KeyType: "RANGE" }],
      AttributeDefinitions: [{ AttributeName: "mapRef", AttributeType: "S" }, { AttributeName: "sk", AttributeType: "S" }],
    },
  ];
  for (const spec of specs) {
    try {
      await client.send(new DescribeTableCommand({ TableName: spec.TableName }));
    } catch {
      await client.send(new CreateTableCommand({ ...spec, BillingMode: "PAY_PER_REQUEST", Tags: [PROJECT_TAG] }));
    }
  }
  // Real DynamoDB creates tables asynchronously; wait until each is ACTIVE.
  for (const spec of specs) {
    for (let i = 0; i < 60; i += 1) {
      const t = await client.send(new DescribeTableCommand({ TableName: spec.TableName }));
      if (t.Table?.TableStatus === "ACTIVE" && (t.Table.GlobalSecondaryIndexes ?? []).every((g) => g.IndexStatus === "ACTIVE")) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

/** @param {string} provider @param {string} mapId */
const mapRef = (provider, mapId) => `${provider}#${mapId}`;

/**
 * @param {{table: string, doc: DynamoDBDocumentClient}} o
 */
export function createDynamoCatalogStore({ table, doc }) {
  /** @param {Record<string, unknown> | undefined} item */
  const strip = (item) => {
    if (!item) return null;
    const { mapRef: _m, ...record } = item;
    return /** @type {any} */ (record);
  };
  return {
    /** @param {string} chartKey */
    async getChart(chartKey) {
      return strip((await doc.send(new GetCommand({ TableName: table, Key: { chartKey }, ConsistentRead: true }))).Item);
    },
    /** @param {Record<string, any>} record */
    async putChart(record) {
      await doc.send(new PutCommand({ TableName: table, Item: { ...record, mapRef: mapRef(record.provider, canonicalMapId(record.provider, record.mapId)) } }));
    },
    /** @param {string} chartKey @param {{inputDigest: string, sourceVersionHash: string, sourceDownloadUrl: string, sourceVersionVerifiedAt: string}} association */
    async associateSourceVersion(chartKey, { inputDigest, sourceVersionHash, sourceDownloadUrl, sourceVersionVerifiedAt }) {
      try {
        const out = await doc.send(new UpdateCommand({
          TableName: table, Key: { chartKey },
          UpdateExpression: "SET sourceVersionHash = :hash, sourceDownloadUrl = :url, sourceVersionVerifiedAt = :at",
          ConditionExpression: "attribute_exists(chartKey) AND inputDigest = :digest",
          ExpressionAttributeValues: { ":digest": inputDigest, ":hash": sourceVersionHash, ":url": sourceDownloadUrl, ":at": sourceVersionVerifiedAt },
          ReturnValues: "ALL_NEW",
        }));
        return strip(out.Attributes);
      } catch (error) {
        if (/** @type {{name?: string}} */ (error)?.name === "ConditionalCheckFailedException") return null;
        throw error;
      }
    },
    /** @param {string} intermediateKey */
    async listByIntermediate(intermediateKey) {
      const records = []; let start;
      do {
        const out = await doc.send(new QueryCommand({ TableName: table, IndexName: "byIntermediate", KeyConditionExpression: "intermediateKey = :k", ExpressionAttributeValues: { ":k": intermediateKey }, ExclusiveStartKey: start }));
        records.push(...(out.Items ?? []).map(strip)); start = out.LastEvaluatedKey;
      } while (start);
      return records;
    },
    /** @param {string} provider @param {string} mapId */
    async hasMap(provider, mapId) {
      const canonical = canonicalMapId(provider, mapId);
      const ids = [canonical];
      // Older BeatSaver rows may use uppercase. Arbitrary mixed case needs backfill.
      if (provider === "beatsaver" && /^[0-9a-f]+$/.test(canonical) && canonical !== canonical.toUpperCase()) {
        ids.push(canonical.toUpperCase());
      }
      for (const id of ids) {
        const out = await doc.send(new QueryCommand({
          TableName: table, IndexName: "byMap", KeyConditionExpression: "mapRef = :m",
          ExpressionAttributeValues: { ":m": mapRef(provider, id) }, Limit: 1, ProjectionExpression: "chartKey",
        }));
        if (out.Items?.length) return true;
      }
      return false;
    },
    // Exact index-key read permits caller-owned original/upper/lower legacy probes.
    /** @param {string} provider @param {string} mapId */
    async listByMap(provider, mapId) {
      const records = []; let start;
      do {
        const out = await doc.send(new QueryCommand({ TableName: table, IndexName: "byMap", KeyConditionExpression: "mapRef = :m", ExpressionAttributeValues: { ":m": mapRef(provider, mapId) }, ExclusiveStartKey: start }));
        records.push(...(out.Items ?? []).map(strip)); start = out.LastEvaluatedKey;
      } while (start);
      return records;
    },
    /** @param {string} chartKey */
    async deleteChart(chartKey) {
      await doc.send(new DeleteCommand({ TableName: table, Key: { chartKey } }));
    },
  };
}

/**
 * Leased work queue on DynamoDB. Semantics match the local queue exactly:
 * idempotent enqueue on intermediateKey, priority-then-age claim, fenced
 * complete/fail, heartbeat that never resurrects a lapsed lease.
 *
 * Claim scans for eligible items and wins one with a conditional update; losing the
 * race just tries the next candidate. Fine at this volume (one worker per GPU). A
 * large fleet would add SQS as a wake-up signal in front of the same table.
 *
 * @param {{table: string, doc: DynamoDBDocumentClient, defaultLeaseMs?: number}} o
 */
export function createDynamoQueueStore({ table, doc, defaultLeaseMs = 120_000 }) {
  /** @param {string} intermediateKey */
  async function findByKey(intermediateKey) {
    const out = await doc.send(new QueryCommand({ TableName: table, IndexName: "byKey", KeyConditionExpression: "intermediateKey = :k", ExpressionAttributeValues: { ":k": intermediateKey } }));
    const item = (out.Items ?? [])[0];
    return item ? /** @type {any} */ (await get(String(item.id))) : null;
  }
  /** @param {string} id */
  async function get(id) {
    return (await doc.send(new GetCommand({ TableName: table, Key: { id }, ConsistentRead: true }))).Item ?? null;
  }
  /** @param {unknown} e */
  const conditionFailed = (e) => /** @type {{name?: string}} */ (e)?.name === "ConditionalCheckFailedException";
  /** @param {string} id */
  const stale = (id) => Object.assign(new Error(`stale lease for work item ${id}; ownership was reassigned`), { code: "stale_lease" });

  // An athlete may promote waiting or running background work, never overwrite its
  // recipe or touch a worker's lease. A leased row is promoted so that, if its worker
  // dies, the athlete pools can reclaim it once the lease expires. Never re-enqueues:
  // after a lost race it returns the current row, which may be done, failed or null.
  /** @param {any} existing @param {number} priority @returns {Promise<any>} */
  async function joinLive(existing, priority) {
    const joinable = existing.state === "leased" || (existing.state === "queued" && existing.leaseId == null);
    if (!joinable || priority <= existing.priority) return existing;
    try {
      const out = await doc.send(new UpdateCommand({
        TableName: table, Key: { id: existing.id },
        UpdateExpression: "SET priority = :p",
        ConditionExpression: "priority < :p AND (#s = :l OR (#s = :q AND (attribute_not_exists(leaseId) OR leaseId = :nil)))",
        ExpressionAttributeNames: { "#s": "state" },
        ExpressionAttributeValues: { ":q": "queued", ":l": "leased", ":p": priority, ":nil": null },
        ReturnValues: "ALL_NEW",
      }));
      return out.Attributes;
    } catch (error) {
      if (conditionFailed(error)) return get(existing.id);
      throw error;
    }
  }

  // A player starts a finished row again. The write holds only if the restart
  // history is still the one we counted, so simultaneous presses cannot pass the
  // limit; whoever loses the race re-reads, and joins if the job is now live.
  /** @param {any} existing @param {any} spec @param {number} limit @returns {Promise<any>} */
  async function restart(existing, spec, limit) {
    for (let tries = 0; existing && tries < 5; tries += 1) {
      if (existing.state === "queued" || existing.state === "leased") return joinLive(existing, spec.priority);
      const restarts = admitRestart(existing, limit);
      try {
        const out = await doc.send(new UpdateCommand({
          TableName: table, Key: { id: existing.id },
          UpdateExpression: "SET #s = :q, leaseId = :n, leaseExpiresAt = :z, priority = :p, inputDigest = :d, lastError = :n, payload = :pl, restarts = :new REMOVE lastErrorCode, reclaims",
          ConditionExpression: `#s IN (:done, :failed) AND ${existing.restarts ? "restarts = :old" : "attribute_not_exists(restarts)"}`,
          ExpressionAttributeNames: { "#s": "state" },
          ExpressionAttributeValues: { ":q": "queued", ":n": null, ":z": 0, ":p": spec.priority, ":d": spec.inputDigest, ":pl": spec.payload ?? existing.payload ?? null, ":done": "done", ":failed": "failed", ":new": restarts, ...(existing.restarts ? { ":old": existing.restarts } : {}) },
          ReturnValues: "ALL_NEW",
        }));
        return out.Attributes;
      } catch (error) {
        if (!conditionFailed(error)) throw error;
        existing = await get(existing.id);
      }
    }
    throw Object.assign(new Error("this song is busy; try again"), { code: "compute_unavailable" });
  }

  return {
    /** @param {{intermediateKey: string, provider: string, mapId: string, inputDigest: string, priority: number, payload?: Record<string, unknown>, restartLimit?: () => Promise<number>}} spec */
    async enqueue(spec) {
      const existing = await findByKey(spec.intermediateKey);
      if (existing && (existing.state === "queued" || existing.state === "leased")) return joinLive(existing, spec.priority);
      if (existing && spec.restartLimit) return restart(existing, spec, await spec.restartLimit());
      if (existing) {
        const out = await doc.send(new UpdateCommand({
          TableName: table, Key: { id: existing.id },
          UpdateExpression: "SET #s = :q, leaseId = :n, leaseExpiresAt = :z, priority = :p, inputDigest = :d, lastError = :n, payload = :pl REMOVE lastErrorCode, reclaims",
          ConditionExpression: "#s IN (:done, :failed)",
          ExpressionAttributeNames: { "#s": "state" },
          ExpressionAttributeValues: { ":q": "queued", ":n": null, ":z": 0, ":p": spec.priority, ":d": spec.inputDigest, ":pl": spec.payload ?? existing.payload ?? null, ":done": "done", ":failed": "failed" },
          ReturnValues: "ALL_NEW",
        })).catch(async (e) => { if (conditionFailed(e)) return { Attributes: await get(existing.id) }; throw e; });
        return /** @type {any} */ (out.Attributes);
      }
      const item = {
        id: randomUUID(), intermediateKey: spec.intermediateKey, provider: spec.provider, mapId: spec.mapId,
        inputDigest: spec.inputDigest, priority: spec.priority, state: "queued", attempts: 0,
        leaseId: null, leaseExpiresAt: 0, enqueuedAt: new Date().toISOString(), lastError: null,
        ...(spec.payload ? { payload: spec.payload } : {}),
      };
      await doc.send(new PutCommand({ TableName: table, Item: item }));
      // Two racing enqueues can both insert; keep the oldest and drop ours if we lost.
      const winner = await findByKey(spec.intermediateKey);
      if (winner && winner.id !== item.id) {
        await doc.send(new DeleteCommand({ TableName: table, Key: { id: item.id } }));
        return joinLive(winner, spec.priority);
      }
      return item;
    },

    /** @param {{leaseMs?: number, now?: number, minPriority?: number, maxPriority?: number, provider?: string, purpose?: string, waitMs?: number}} [o] */
    async claim({ leaseMs = defaultLeaseMs, now = Date.now(), minPriority = -Infinity, maxPriority = Infinity, provider, purpose, waitMs = 0 } = {}) {
      // Repeat ALL eligibility filters in the atomic write: a Spark scan racing an
      // athlete's priority promotion must not claim the now-EC2 work.
      const predicates = ["((#s = :q) OR (#s = :l AND leaseExpiresAt <= :now))"];
      const names = { "#s": "state" };
      const values = { ":q": "queued", ":l": "leased", ":now": now };
      if (Number.isFinite(minPriority)) { predicates.push("priority >= :minp"); values[":minp"] = minPriority; }
      if (Number.isFinite(maxPriority)) { predicates.push("priority <= :maxp"); values[":maxp"] = maxPriority; }
      if (provider !== undefined) { predicates.push("#provider = :provider"); names["#provider"] = "provider"; values[":provider"] = provider; }
      if (purpose !== undefined) { predicates.push("#payload.#purpose = :purpose"); names["#payload"] = "payload"; names["#purpose"] = "purpose"; values[":purpose"] = purpose; }
      if (waitMs) {
        names["#provider"] = "provider";
        values[":publicProvider"] = "beatsaver";
        values[":cutoff"] = new Date(now - waitMs).toISOString();
        predicates.push("(#s = :l OR attribute_not_exists(#provider) OR #provider <> :publicProvider OR attribute_not_exists(enqueuedAt) OR enqueuedAt <= :cutoff)");
      }
      const eligible = predicates.join(" AND ");
      // One Scan page is at most 1 MB; eligible work can sit on a later page.
      /** @type {any[]} */ const items = []; let start;
      do {
        const out = await doc.send(new ScanCommand({
          TableName: table, ConsistentRead: true, ExclusiveStartKey: start,
          FilterExpression: eligible, ExpressionAttributeNames: names, ExpressionAttributeValues: values,
        }));
        items.push(...(out.Items ?? [])); start = out.LastEvaluatedKey;
      } while (start);
      const candidates = items
        .filter((c) => readyForEc2(c, now, waitMs) &&
          (c.priority ?? 0) >= minPriority && (c.priority ?? 0) <= maxPriority &&
          (provider === undefined || c.provider === provider) && (purpose === undefined || c.payload?.purpose === purpose))
        .sort((a, b) => b.priority - a.priority || String(a.enqueuedAt).localeCompare(String(b.enqueuedAt)));
      for (const c of candidates) {
        const leaseId = randomUUID();
        try {
          const res = await doc.send(new UpdateCommand({
            TableName: table, Key: { id: c.id },
            UpdateExpression: "SET #s = :l, leaseId = :lid, leaseExpiresAt = :exp, leasedAt = :now ADD attempts :one",
            ConditionExpression: eligible,
            ExpressionAttributeNames: names,
            ExpressionAttributeValues: { ...values, ":lid": leaseId, ":exp": now + leaseMs, ":one": 1 },
            ReturnValues: "ALL_NEW",
          }));
          return /** @type {any} */ (res.Attributes);
        } catch (e) {
          if (!conditionFailed(e)) throw e;
        }
      }
      return null;
    },

    /** @param {string} id @param {string} leaseId */
    async complete(id, leaseId) {
      if (!(await get(id))) throw new Error(`no such work item: ${id}`);
      try {
        await doc.send(new UpdateCommand({
          TableName: table, Key: { id },
          UpdateExpression: "SET #s = :done, leaseId = :n, leaseExpiresAt = :z, doneAt = :at",
          ConditionExpression: "leaseId = :mine",
          ExpressionAttributeNames: { "#s": "state" },
          ExpressionAttributeValues: { ":done": "done", ":n": null, ":z": 0, ":mine": leaseId, ":at": Date.now() },
        }));
      } catch (e) {
        if (conditionFailed(e)) throw stale(id);
        throw e;
      }
    },

    /** @param {string} id @param {string} leaseId @param {string} error */
    async fail(id, leaseId, error) {
      if (!(await get(id))) throw new Error(`no such work item: ${id}`);
      try {
        await doc.send(new UpdateCommand({
          TableName: table, Key: { id },
          UpdateExpression: "SET #s = :f, leaseId = :n, leaseExpiresAt = :z, lastError = :e",
          ConditionExpression: "leaseId = :mine",
          ExpressionAttributeNames: { "#s": "state" },
          ExpressionAttributeValues: { ":f": "failed", ":n": null, ":z": 0, ":e": error, ":mine": leaseId },
        }));
      } catch (e) {
        if (conditionFailed(e)) throw stale(id);
        throw e;
      }
    },

    /** @param {string} id @param {number} [leaseMs] @param {number} [now] */
    async heartbeat(id, leaseMs = defaultLeaseMs, now = Date.now()) {
      try {
        const res = await doc.send(new UpdateCommand({
          TableName: table, Key: { id },
          UpdateExpression: "SET leaseExpiresAt = :exp",
          ConditionExpression: "#s = :l AND leaseExpiresAt > :now",
          ExpressionAttributeNames: { "#s": "state" },
          ExpressionAttributeValues: { ":l": "leased", ":exp": now + leaseMs, ":now": now },
          ReturnValues: "ALL_NEW",
        }));
        return /** @type {any} */ (res.Attributes);
      } catch (e) {
        if (conditionFailed(e)) return null;
        throw e;
      }
    },

    findByKey,
    joinLive,
    /** Forget a job's restarts, e.g. after an outage. Does not start it. @param {string} id */
    async resetRestarts(id) {
      try {
        const out = await doc.send(new UpdateCommand({ TableName: table, Key: { id }, UpdateExpression: "REMOVE restarts", ConditionExpression: "attribute_exists(id)", ReturnValues: "ALL_NEW" }));
        return /** @type {any} */ (out.Attributes);
      } catch (error) {
        if (conditionFailed(error)) return null;
        throw error;
      }
    },
    /** @param {string} id */
    async get(id) { return /** @type {any} */ (await get(id)); },
    async list() {
      /** @type {any[]} */ const items = []; let start;
      do { const out = await doc.send(new ScanCommand({ TableName: table, ConsistentRead: true, ExclusiveStartKey: start })); items.push(...(out.Items ?? [])); start = out.LastEvaluatedKey; } while (start);
      return items;
    },
    /** Small rows for the API's cached queue estimate (no payloads). Eventually consistent. */
    async listSummary() {
      /** @type {any[]} */ const items = []; let start;
      do {
        const out = await doc.send(new ScanCommand({ TableName: table, ExclusiveStartKey: start,
          ProjectionExpression: "id, #s, #p, priority, enqueuedAt, leaseExpiresAt, leasedAt, doneAt", ExpressionAttributeNames: { "#s": "state", "#p": "provider" } }));
        items.push(...(out.Items ?? [])); start = out.LastEvaluatedKey;
      } while (start);
      return items;
    },
  };
}

/**
 * Tombstones plus an append-only audit trail in one table: sk "tombstone" is the live
 * marker; sk "audit#<iso>#<uuid>" rows are the log.
 * @param {{table: string, doc: DynamoDBDocumentClient}} o
 */
export function createDynamoTakedownStore({ table, doc }) {
  /** @param {string} ref @param {Record<string, unknown>} event */
  const log = (ref, event) => doc.send(new PutCommand({
    TableName: table, Item: { mapRef: ref, sk: `audit#${new Date().toISOString()}#${randomUUID()}`, at: new Date().toISOString(), ...event },
  }));
  return {
    /** @param {string} provider @param {string} mapId */
    async get(provider, mapId) {
      const item = (await doc.send(new GetCommand({ TableName: table, Key: { mapRef: mapRef(provider, mapId), sk: "tombstone" }, ConsistentRead: true }))).Item;
      if (!item) return null;
      const { mapRef: _m, sk: _s, ...stone } = item;
      return /** @type {any} */ (stone);
    },
    /** @param {{provider: string, mapId: string, reason: string, actor: string, createdAt: string}} stone @param {Record<string, unknown>} [details] */
    async put(stone, details = {}) {
      const ref = mapRef(stone.provider, stone.mapId);
      await doc.send(new PutCommand({ TableName: table, Item: { mapRef: ref, sk: "tombstone", ...stone } }));
      await log(ref, { action: "takedown", ...stone, ...details });
    },
    /** @param {string} provider @param {string} mapId @param {string} actor @param {string} reason */
    async lift(provider, mapId, actor, reason) {
      const ref = mapRef(provider, mapId);
      const res = await doc.send(new DeleteCommand({ TableName: table, Key: { mapRef: ref, sk: "tombstone" }, ReturnValues: "ALL_OLD" }));
      if (!res.Attributes) return false;
      await log(ref, { action: "lift", provider, mapId, actor, reason });
      return true;
    },
    async auditLog() {
      const out = await doc.send(new ScanCommand({ TableName: table, ConsistentRead: true, FilterExpression: "begins_with(sk, :a)", ExpressionAttributeValues: { ":a": "audit#" } }));
      return (out.Items ?? []).sort((a, b) => String(a.sk).localeCompare(String(b.sk))).map(({ mapRef: _m, sk: _s, ...e }) => e);
    },
  };
}

/**
 * Per-athlete usage. One row per subject: the UTC day, cold count for that day, and
 * recent YouTube timestamps. Same semantics as the service's local usage store.
 * @param {{table: string, doc: DynamoDBDocumentClient, now?: () => number}} o
 */
export function createDynamoUsageStore({ table, doc, now = Date.now }) {
  const day = (/** @type {number} */ t) => new Date(t).toISOString().slice(0, 10);
  /** @param {string} subject */
  async function row(subject) {
    const t = now();
    const item = (await doc.send(new GetCommand({ TableName: table, Key: { subject }, ConsistentRead: true }))).Item;
    return { t, cold: item?.day === day(t) ? Number(item.cold) : 0, youtube: (/** @type {number[]} */ (item?.youtube ?? [])).filter((x) => t - x < 3_600_000) };
  }
  return {
    /** @param {string} subject */
    async read(subject) {
      const r = await row(subject);
      return { coldToday: r.cold, youtubeThisHour: r.youtube.length };
    },
    /** @param {string} subject */
    async export(subject) { const r = (await doc.send(new GetCommand({ TableName: table, Key: { subject }, ConsistentRead: true }))).Item; if (!r) return null; const { subject: _s, ...data } = r; return data; },
    /** @param {string} subject */
    async remove(subject) { await doc.send(new DeleteCommand({ TableName: table, Key: { subject } })); },
    /** @param {string} subject @param {{cold: number, youtube: number}} cost */
    async charge(subject, cost) {
      const r = await row(subject);
      const youtube = [...r.youtube, ...Array.from({ length: cost.youtube }, () => r.t)];
      await doc.send(new PutCommand({ TableName: table, Item: { subject, day: day(r.t), cold: r.cold + cost.cold, youtube } }));
    },
  };
}

/**
 * Canonical athlete records (AthleteStore seam). Key athleteId; identities are kept in
 * a separate item per identity ("ident#<identity>") so lookup by sign-in is one GetItem.
 * @param {{table: string, doc: DynamoDBDocumentClient, now?: () => number}} o
 */
export function createDynamoAthleteStore({ table, doc, now = Date.now }) {
  const iso = () => new Date(now()).toISOString();
  /** @param {string} id */
  const get = async (id) => {
    const it = (await doc.send(new GetCommand({ TableName: table, Key: { athleteId: id }, ConsistentRead: true }))).Item;
    if (!it || it.kind !== "athlete") return null;
    const { kind: _k, ...a } = it;
    return /** @type {any} */ (a);
  };
  /** @param {string} id @param {string} expr @param {Record<string, unknown>} values */
  const update = async (id, expr, values, names = undefined) => {
    await doc.send(new UpdateCommand({ TableName: table, Key: { athleteId: id }, UpdateExpression: `SET ${expr}, updatedAt = :u`,
      ConditionExpression: "attribute_exists(athleteId) AND (attribute_not_exists(deleting) OR deleting = :notDeleting)", ExpressionAttributeValues: { ...values, ":u": iso(), ":notDeleting": false }, ...(names ? { ExpressionAttributeNames: names } : {}) }))
      .catch((e) => { if (e.name === "ConditionalCheckFailedException") throw Object.assign(new Error("no such athlete"), { code: "provider_not_found" }); throw e; });
  };
  // Alias writes/deletes must never seize another account's lookup key.
  const deleteAlias = async (key, id) => {
    try { await doc.send(new DeleteCommand({ TableName: table, Key: { athleteId: key }, ConditionExpression: "attribute_not_exists(athleteId) OR #target = :id", ExpressionAttributeNames: { "#target": "target" }, ExpressionAttributeValues: { ":id": id } })); }
    catch (e) { if (e.name !== "ConditionalCheckFailedException") throw e; }
  };
  return {
    /** @param {string} identity @param {string} [email] */
    async findOrCreateByIdentity(identity, email) {
      const link = (await doc.send(new GetCommand({ TableName: table, Key: { athleteId: `ident#${identity}` }, ConsistentRead: true }))).Item;
      if (link) return /** @type {any} */ (await get(link.target));
      const a = { athleteId: randomUUID(), tier: "free", identities: [identity], ...(email ? { email: email.toLowerCase() } : {}), createdAt: iso(), updatedAt: iso() };
      try {
        // Claim the identity first; a concurrent first sign-in loses and reads the winner.
        await doc.send(new PutCommand({ TableName: table, Item: { athleteId: `ident#${identity}`, kind: "identity", target: a.athleteId }, ConditionExpression: "attribute_not_exists(athleteId)" }));
      } catch (e) {
        if (/** @type {any} */ (e).name !== "ConditionalCheckFailedException") throw e;
        return this.findOrCreateByIdentity(identity, email);
      }
      await doc.send(new PutCommand({ TableName: table, Item: { ...a, kind: "athlete" } }));
      if (a.email) await doc.send(new PutCommand({ TableName: table, Item: { athleteId: `email#${a.email}`, kind: "email", target: a.athleteId } }));
      return /** @type {any} */ (a);
    },
    get,
    /** @param {string} id @param {string} tier */
    async setTier(id, tier) { await update(id, "tier = :t", { ":t": tier }); },
    /** @param {string} id @param {Record<string, unknown>} prefs */
    async setPrefs(id, prefs) { const cur = (await get(id))?.prefs ?? {}; await update(id, "prefs = :p", { ":p": { ...cur, ...prefs } }); },
    /** @param {string} id @param {string[]} roles */
    async setRoles(id, roles) { await update(id, "#r = :r", { ":r": roles }, { "#r": "roles" }); },
    /** @param {string} id @param {string} ref */
    async setBillingRef(id, ref) { await update(id, "billingRef = :b", { ":b": ref }); },
    /** Payment-webhook subscription facts (ids stay server-side). @param {string} id @param {Record<string, unknown>} facts */
    async setSubscription(id, facts) { await update(id, "#sub = :s", { ":s": facts }, { "#sub": "subscription" }); },
    /** @param {string} email */
    async findByEmail(email) {
      const link = (await doc.send(new GetCommand({ TableName: table, Key: { athleteId: `email#${email.toLowerCase()}` } }))).Item;
      return link ? get(link.target) : null;
    },
    /** Minimize the row and remove its email alias atomically. Identity aliases
     * remain until provider removal succeeds, so auth can see the deleting flag. */
    async prepareRemoval(id) {
      const a = await get(id); if (!a || a.deleting) return a;
      const t = iso();
      const marker = { athleteId: id, kind: "athlete", tier: "free", identities: a.identities, deleting: true, deletionRequestedAt: t, updatedAt: t };
      const items = [{ Put: { TableName: table, Item: marker, ConditionExpression: "attribute_exists(athleteId) AND (attribute_not_exists(deleting) OR deleting = :no) AND identities = :ids", ExpressionAttributeValues: { ":no": false, ":ids": a.identities } } }];
      if (a.email) {
        const key = `email#${a.email.toLowerCase()}`;
        const alias = (await doc.send(new GetCommand({ TableName: table, Key: { athleteId: key }, ConsistentRead: true }))).Item;
        if (alias?.target === id) items.push({ Delete: { TableName: table, Key: { athleteId: key }, ConditionExpression: "#target = :id", ExpressionAttributeNames: { "#target": "target" }, ExpressionAttributeValues: { ":id": id } } });
      }
      await doc.send(new TransactWriteCommand({ TransactItems: items }));
      const { kind: _k, ...out } = marker; return out;
    },
    /** IDs only, including every scan page; no sensitive data in retry reports. */
    async pendingRemovals() {
      const out = []; let start;
      do {
        const page = await doc.send(new ScanCommand({ TableName: table, ConsistentRead: true, FilterExpression: "#kind = :kind AND deleting = :yes", ExpressionAttributeNames: { "#kind": "kind" }, ExpressionAttributeValues: { ":kind": "athlete", ":yes": true }, ProjectionExpression: "athleteId", ExclusiveStartKey: start }));
        out.push(...(page.Items ?? []).map(a => a.athleteId)); start = page.LastEvaluatedKey;
      } while (start);
      return out;
    },
    /** Remove an athlete and only aliases still targeting this athlete. Under-13
     * keeps its existing ordering; ordinary removal calls prepareRemoval first. */
    async remove(id) {
      const a = await get(id);
      if (!a) return;
      for (const ident of a.identities ?? []) await deleteAlias(`ident#${ident}`, id);
      if (a.email) await deleteAlias(`email#${a.email.toLowerCase()}`, id);
      await doc.send(new DeleteCommand({ TableName: table, Key: { athleteId: id }, ConditionExpression: "identities = :ids", ExpressionAttributeValues: { ":ids": a.identities } }));
    },
    /** Linking is an athlete mutation too: atomically guard the deletion flag and
     * keep the saved identity list complete for a later provider-removal retry. */
    async linkIdentity(id, identity) {
      const a = await get(id);
      if (!a || a.deleting) throw Object.assign(new Error("no active athlete"), { code: "provider_not_found" });
      const identities = [...new Set([...a.identities, identity])];
      await doc.send(new TransactWriteCommand({ TransactItems: [
        { Update: { TableName: table, Key: { athleteId: id }, UpdateExpression: "SET identities = :ids, updatedAt = :u", ConditionExpression: "attribute_exists(athleteId) AND (attribute_not_exists(deleting) OR deleting = :no) AND identities = :old", ExpressionAttributeValues: { ":ids": identities, ":u": iso(), ":no": false, ":old": a.identities } } },
        { Put: { TableName: table, Item: { athleteId: `ident#${identity}`, kind: "identity", target: id }, ConditionExpression: "attribute_not_exists(athleteId) OR #target = :id", ExpressionAttributeNames: { "#target": "target" }, ExpressionAttributeValues: { ":id": id } } },
      ] }));
    },
  };
}

/**
 * Settings (one item per key) and picks (athlete#song). Table `aerobeat-meta`, key `pk`.
 * @param {{table: string, doc: DynamoDBDocumentClient, now?: () => number}} o
 */
export function createDynamoMetaStores({ table, doc, now = Date.now }) {
  // Same day boundary as the daily playlist (05:00 UTC = midnight ET).
  const day = (/** @type {number} */ t) => new Date(t - 5 * 3_600_000).toISOString().slice(0, 10);
  const settings = {
    async all() {
      const { DEFAULT_SETTINGS } = await import("../../aerobeat-bsgen-service/src/local/settings-picks.js");
      const r = await doc.send(new GetCommand({ TableName: table, Key: { pk: "settings" }, ConsistentRead: true }));
      return { ...DEFAULT_SETTINGS, ...(r.Item?.values ?? {}) };
    },
    /** @param {Record<string, unknown>} changes */
    async set(changes) {
      const cur = (await doc.send(new GetCommand({ TableName: table, Key: { pk: "settings" }, ConsistentRead: true }))).Item?.values ?? {};
      await doc.send(new PutCommand({ TableName: table, Item: { pk: "settings", values: { ...cur, ...changes }, updatedAt: new Date(now()).toISOString() } }));
    },
  };
  const picks = {
    /** @param {string} a @param {string} song */
    async has(a, song) { return Boolean((await doc.send(new GetCommand({ TableName: table, Key: { pk: `pick#${a}#${song}` } }))).Item); },
    /** @param {string} a @param {string} song @param {string} via */
    async add(a, song, via) {
      try {
        await doc.send(new PutCommand({ TableName: table, Item: { pk: `pick#${a}#${song}`, at: now(), via }, ConditionExpression: "attribute_not_exists(pk)" }));
      } catch (e) { if (/** @type {any} */ (e)?.name === "ConditionalCheckFailedException") return false; throw e; }
      if (via === "pick") {
        await doc.send(new UpdateCommand({ TableName: table, Key: { pk: `count#${a}#${day(now())}` }, UpdateExpression: "ADD n :one SET expiresAt = :x",
          ExpressionAttributeValues: { ":one": 1, ":x": Math.floor(now() / 1000) + 3 * 86400 } }));
      }
      return true;
    },
    /** @param {string} a */
    async list(a) {
      /** @type {any[]} */ const out = []; let start;
      do {
        const r = await doc.send(new ScanCommand({ TableName: table, ConsistentRead: true, FilterExpression: "begins_with(pk, :p)", ExpressionAttributeValues: { ":p": `pick#${a}#` }, ExclusiveStartKey: start }));
        out.push(...(r.Items ?? [])); start = r.LastEvaluatedKey;
      } while (start);
      return out.map((i) => ({ song: String(i.pk).slice(`pick#${a}#`.length), addedAt: new Date(i.at).toISOString(), via: i.via }));
    },
    /** Remove picks and every retained daily counter, never settings or playlists. @param {string} a */
    async remove(a) {
      let start;
      do {
        const r = await doc.send(new ScanCommand({ TableName: table, ConsistentRead: true, FilterExpression: "begins_with(pk, :p) OR begins_with(pk, :c)", ExpressionAttributeValues: { ":p": `pick#${a}#`, ":c": `count#${a}#` }, ExclusiveStartKey: start }));
        for (const i of r.Items ?? []) await doc.send(new DeleteCommand({ TableName: table, Key: { pk: i.pk } }));
        start = r.LastEvaluatedKey;
      } while (start);
    },
    /** @param {string} a */
    async countedToday(a) { return Number((await doc.send(new GetCommand({ TableName: table, Key: { pk: `count#${a}#${day(now())}` }, ConsistentRead: true }))).Item?.n ?? 0); },
  };
  const playlistStore = {
    /** @param {any} p */
    async put(p) { await doc.send(new PutCommand({ TableName: table, Item: { ...p, pk: `playlist#${p.id}` } })); },
    /** @param {string} id */
    async get(id) { const i = (await doc.send(new GetCommand({ TableName: table, Key: { pk: `playlist#${id}` }, ConsistentRead: true }))).Item; if (!i) return null; const { pk: _pk, ...p } = i; return /** @type {any} */ (p); },
    async all() {
      /** @type {any[]} */ const out = []; let start;
      do {
        const r = await doc.send(new ScanCommand({ TableName: table, ConsistentRead: true, FilterExpression: "begins_with(pk, :p)", ExpressionAttributeValues: { ":p": "playlist#" }, ExclusiveStartKey: start }));
        out.push(...(r.Items ?? [])); start = r.LastEvaluatedKey;
      } while (start);
      return out.map(({ pk: _pk, ...p }) => p);
    },
    /** Replace a validated future daily without overwriting content or concurrent review.
     * @param {{candidate: any, original: any, scheduled: any, archived: any, date: string}} change */
    async atomicReplace({ candidate, original, scheduled, archived, date }) {
      const invalid = () => Object.assign(new Error("playlist revision changed; reload and review before retrying"), { code: "invalid_request" });
      if (!candidate?.id || !original?.id || candidate.id === original.id ||
          candidate.status !== "derrick_pending" || original.status !== "scheduled" ||
          candidate.revises !== original.id || candidate.date !== date || original.date !== date ||
          scheduled?.id !== candidate.id || scheduled.status !== "scheduled" || scheduled.date !== date ||
          archived?.id !== original.id || archived.status !== "archived" || archived.date !== date || archived.replacedBy !== candidate.id) throw invalid();
      // Compare every observed field, and absence of optional domain fields. An appended
      // check/log or a draft edit after preflight must invalidate the approval snapshot.
      const update = (before, after, archive) => {
        if (!Array.isArray(before.log) || !Array.isArray(after.log) || after.log.length !== before.log.length + 1 ||
            !isDeepStrictEqual(after.log.slice(0, -1), before.log)) throw invalid();
        const names = { "#pk": "pk", "#status": "status", "#log": "log" };
        const values = { ":status": after.status, ":append": after.log.slice(-1) };
        const conditions = ["attribute_exists(#pk)"];
        const fields = new Set([...Object.keys(before), "id", "status", "date", "revises", "replacedBy", "songs", "checks", "log", "title", "theme", "themeId", "celebration", "removed"]);
        let n = 0;
        for (const field of fields) {
          if (field === "pk") continue;
          const name = `#s${n}`, value = `:s${n++}`;
          names[name] = field;
          if (before[field] === undefined) conditions.push(`attribute_not_exists(${name})`);
          else { conditions.push(`${name} = ${value}`); values[value] = before[field]; }
        }
        let expression = "SET #status = :status, #log = list_append(#log, :append)";
        if (archive) { names["#replacedBy"] = "replacedBy"; values[":replacedBy"] = candidate.id; expression += ", #replacedBy = :replacedBy"; }
        return { Update: { TableName: table, Key: { pk: `playlist#${before.id}` },
          UpdateExpression: expression, ConditionExpression: conditions.join(" AND "),
          ExpressionAttributeNames: names, ExpressionAttributeValues: values } };
      };
      const items = [update(candidate, scheduled, false), update(original, archived, true), {
        Update: { TableName: table, Key: { pk: `daily#${date}` },
          UpdateExpression: "SET #playlistId = :candidate",
          ConditionExpression: "attribute_exists(#pk) AND #playlistId = :original",
          ExpressionAttributeNames: { "#pk": "pk", "#playlistId": "playlistId" },
          ExpressionAttributeValues: { ":original": original.id, ":candidate": candidate.id } },
      }];
      try { await doc.send(new TransactWriteCommand({ TransactItems: items })); }
      catch (e) {
        const error = /** @type {any} */ (e);
        if (error?.name === "ConditionalCheckFailedException" ||
            (error?.name === "TransactionCanceledException" && error.CancellationReasons?.some((r) => r.Code === "ConditionalCheckFailed"))) throw invalid();
        throw e;
      }
    },
    /** @param {string} date @param {string | null} id */
    async setDay(date, id) {
      if (id) await doc.send(new PutCommand({ TableName: table, Item: { pk: `daily#${date}`, playlistId: id } }));
      else await doc.send(new DeleteCommand({ TableName: table, Key: { pk: `daily#${date}` } }));
    },
    /** @param {string} date */
    async getDay(date) { return (await doc.send(new GetCommand({ TableName: table, Key: { pk: `daily#${date}` }, ConsistentRead: true }))).Item?.playlistId ?? null; },
  };
  const ratings = {
    /** @param {string} a */
    async get(a) { return (await doc.send(new GetCommand({ TableName: table, Key: { pk: `rating#${a}` }, ConsistentRead: true }))).Item?.rec ?? null; },
    /** @param {string} a @param {any} rec */
    async put(a, rec) { await doc.send(new PutCommand({ TableName: table, Item: { pk: `rating#${a}`, rec } })); },
    /** @param {string} a */
    async remove(a) { await doc.send(new DeleteCommand({ TableName: table, Key: { pk: `rating#${a}` } })); },
  };
  const kv = {
    /** @param {string} k */
    async get(k) { const i = (await doc.send(new GetCommand({ TableName: table, Key: { pk: `kv#${k}` }, ConsistentRead: true }))).Item; return i && i.exp > Date.now() ? i.v : null; },
    /** @param {string} k @param {any} v @param {number} ttl */
    async put(k, v, ttl) { await doc.send(new PutCommand({ TableName: table, Item: { pk: `kv#${k}`, v, exp: Date.now() + ttl * 1000 } })); },
    /** @param {string} k */
    async del(k) { await doc.send(new DeleteCommand({ TableName: table, Key: { pk: `kv#${k}` } })); },
    /** Remove approved device grants without returning their secrets. @param {string} a */
    async removeAccount(a) {
      let start;
      do {
        const r = await doc.send(new ScanCommand({ TableName: table, ConsistentRead: true, FilterExpression: "begins_with(pk, :p) AND v.athleteId = :a", ExpressionAttributeValues: { ":p": "kv#device#", ":a": a }, ExclusiveStartKey: start }));
        for (const i of r.Items ?? []) {
          if (i.v?.userCode) await this.del(`usercode#${i.v.userCode}`);
          await doc.send(new DeleteCommand({ TableName: table, Key: { pk: i.pk } }));
        }
        start = r.LastEvaluatedKey;
      } while (start);
    },
  };
  return { settings, picks, playlistStore, ratings, kv };
}

/** @param {any} profile */
function handleKeys(profile) {
  if (!profile?.handle) return [];
  const base = profile.handle.toLowerCase();
  return [`name#${base}`, `handle#${base}#${profile.number}`];
}

/**
 * Friends social store. Table `aerobeat-social` (pk, sk). Profiles are `ath#<id>`/`profile`;
 * unique keys (friend codes, handles) are `<key>`/`key`, claimed with a condition.
 * @param {{table: string, doc: DynamoDBDocumentClient}} o
 */
export function createDynamoSocialStore({ table, doc }) {
  return {
    /** @param {string} a */
    async getProfile(a) { return (await doc.send(new GetCommand({ TableName: table, Key: { pk: `ath#${a}`, sk: "profile" }, ConsistentRead: true }))).Item?.p ?? null; },
    /** @param {string} a @param {any} p @param {any} [expected] Prior profile, null for creation, omitted for unconditional fixtures. */
    async putProfile(a, p, expected) {
      const check = expected === undefined ? {}
        : expected === null ? { ConditionExpression: "attribute_not_exists(pk)" }
        : { ConditionExpression: "p = :expected", ExpressionAttributeValues: { ":expected": expected } };
      try {
        await doc.send(new PutCommand({ TableName: table, Item: { pk: `ath#${a}`, sk: "profile", p }, ...check }));
        return true;
      } catch (e) {
        if (/** @type {any} */ (e).name === "ConditionalCheckFailedException") return false;
        throw e;
      }
    },
    /** @param {string} a */
    async deleteProfile(a) { await doc.send(new DeleteCommand({ TableName: table, Key: { pk: `ath#${a}`, sk: "profile" } })); },
    /** @param {string} a @param {any} cur @param {any} next @returns {Promise<'saved'|'taken'|'stale'>} */
    async saveHandle(a, cur, next) {
      const profile = { pk: `ath#${a}`, sk: "profile" };
      const check = cur == null ? { ConditionExpression: "attribute_not_exists(pk)" }
        : { ConditionExpression: "p = :cur", ExpressionAttributeValues: { ":cur": cur } };
      const oldKeys = handleKeys(cur), newKeys = handleKeys(next);
      // Shared bases are permanent. A guarded same-value Update checks the sentinel
      // with existing UpdateItem permission (the API role lacks ConditionCheckItem).
      const base = { pk: oldKeys[0], sk: "key" };
      const reserved = base.pk && (await doc.send(new GetCommand({
        TableName: table, Key: base, ConsistentRead: true,
      }))).Item?.legacyReserved === true;
      if (reserved) {
        oldKeys.shift();
        if (newKeys[0] === base.pk) newKeys.shift();
      }
      const ownedOrAbsent = {
        ConditionExpression: "attribute_not_exists(pk) OR athleteId = :owner",
        ExpressionAttributeValues: { ":owner": a },
      };
      // DynamoDB permits only one operation per item, including case-only renames.
      const items = [
        next === null ? { Delete: { TableName: table, Key: profile, ...check } }
          : { Put: { TableName: table, Item: { ...profile, p: next }, ...check } },
        ...newKeys.map(pk => ({ Put: { TableName: table, Item: { pk, sk: "key", athleteId: a },
          ...(oldKeys.includes(pk) ? ownedOrAbsent : { ConditionExpression: "attribute_not_exists(pk)" }) } })),
        ...oldKeys.filter(pk => !newKeys.includes(pk)).map(pk => ({ Delete: {
          TableName: table, Key: { pk, sk: "key" }, ...ownedOrAbsent,
        } })),
        ...(reserved ? [{ Update: {
          TableName: table, Key: base, UpdateExpression: "SET legacyReserved = :yes",
          ConditionExpression: "legacyReserved = :yes AND attribute_not_exists(athleteId)",
          ExpressionAttributeValues: { ":yes": true },
        } }] : []),
      ];
      try {
        await doc.send(new TransactWriteCommand({ TransactItems: items }));
        return "saved";
      } catch (e) {
        const error = /** @type {any} */ (e);
        if (error.name !== "TransactionCanceledException") throw e;
        const reasons = error.CancellationReasons ?? [];
        for (const [i, reason] of reasons.entries()) {
          if (reason.Code === "ConditionalCheckFailed") return i > 0 && i <= newKeys.length ? "taken" : "stale";
        }
        if (reasons.some(r => r.Code === "TransactionConflict")) return "stale";
        throw e;
      }
    },
    /** @param {string} k @param {string} a */
    async claim(k, a) {
      try { await doc.send(new PutCommand({ TableName: table, Item: { pk: k, sk: "key", athleteId: a }, ConditionExpression: "attribute_not_exists(pk)" })); return true; }
      catch (e) { if (/** @type {any} */ (e).name === "ConditionalCheckFailedException") return false; throw e; }
    },
    /** @param {string} k */
    async release(k) { await doc.send(new DeleteCommand({ TableName: table, Key: { pk: k, sk: "key" } })); },
    /** @param {string} k */
    async owner(k) { return (await doc.send(new GetCommand({ TableName: table, Key: { pk: k, sk: "key" }, ConsistentRead: true }))).Item?.athleteId ?? null; },
    // Friend graph items: data in `d`, optional expiry `exp` (epoch seconds; DynamoDB TTL
    // removes them eventually, and reads ignore expired ones meanwhile).
    /** @param {string} pk @param {string} sk @param {any} d @param {number} [exp] */
    async put(pk, sk, d, exp) { await doc.send(new PutCommand({ TableName: table, Item: { pk, sk, d, ...(exp ? { exp } : {}) } })); },
    /** @param {string} board @param {string} athleteId @param {string} completionId @param {number} points @param {string} epoch */
    async recordGlobal(board, athleteId, completionId, points, epoch) {
      // The finish row keeps what this run wrote, so a history removal can rebuild the board (bfbg.50).
      const finish = { Put: { TableName: table, Item: { pk: `global-finish#${athleteId}`, sk: completionId, d: { board, points, epoch } },
        ConditionExpression: "attribute_not_exists(pk)" } };
      const best = { Put: { TableName: table,
        Item: { pk: board, sk: `best#${athleteId}#${epoch}`, d: { athleteId, points, epoch } },
        ConditionExpression: "attribute_not_exists(pk) OR d.#points < :points",
        ExpressionAttributeNames: { "#points": "points" }, ExpressionAttributeValues: { ":points": points },
      } };
      let improve = true;
      for (let attempt = 0; ; attempt++) {
        try {
          await doc.send(new TransactWriteCommand({ TransactItems: improve ? [finish, best] : [finish] }));
          return improve;
        } catch (e) {
          const error = /** @type {any} */ (e);
          if (error.name !== "TransactionCanceledException") throw e;
          const reasons = error.CancellationReasons ?? [];
          if (reasons[0]?.Code === "ConditionalCheckFailed") return false;
          if (attempt >= 5) throw e;
          // Within an epoch the best only increases. A tie or loss still spends this finish.
          if (reasons[1]?.Code === "ConditionalCheckFailed") improve = false;
          else if (reasons.some(r => r.Code === "TransactionConflict")) {
            await new Promise(resolve => setTimeout(resolve, 10 * 2 ** attempt));
          } else throw e;
        }
      }
    },
    /** @param {string} key @param {string} athleteId @param {string} completionId
     * @param {number} points @param {string} achievedAt @param {string|null} epoch
     * @param {{grade?:string,accuracy?:number,feverKept?:boolean}} [details] */
    async recordSong(key, athleteId, completionId, points, achievedAt, epoch, details = {}) {
      const finish = { Put: { TableName: table,
        Item: { pk: `song-finish#${athleteId}`, sk: completionId, d: { board: key, points, achievedAt, epoch, ...details } },
        ConditionExpression: "attribute_not_exists(pk)" } };
      const score = { athleteId, points, achievedAt, epoch };
      const best = `best#${athleteId}`, latest = `latest#${athleteId}`, global = `global#${athleteId}`;
      for (let attempt = 0; ; attempt++) {
        const [personal, recent, published] = await Promise.all([
          this.get(key, best), this.get(key, latest), epoch == null ? null : this.get(key, global),
        ]);
        /** @type {NonNullable<import('@aws-sdk/lib-dynamodb').TransactWriteCommandInput['TransactItems']>} */
        const items = [finish];
        /** @param {string} sk @param {any} prior */
        function replace(sk, prior) {
          items.push({ Put: { TableName: table, Item: { pk: key, sk, d: { ...score, sk, ...(sk === best ? details : {}) } },
            ...(prior == null ? { ConditionExpression: "attribute_not_exists(pk)" }
              : { ConditionExpression: "d = :prior", ExpressionAttributeValues: { ":prior": prior } }) } });
        }
        if (!personal || points > personal.points) replace(best, personal);
        const newest = !recent || Date.parse(achievedAt) > Date.parse(recent.achievedAt);
        if (newest) replace(latest, recent);
        // The latest timestamp, unlike the winning score's, never moves backwards.
        if (epoch != null && (published?.epoch === epoch ? points > published.points : newest)) {
          replace(global, published);
        }
        try {
          await doc.send(new TransactWriteCommand({ TransactItems: items }));
          return true;
        } catch (e) {
          const error = /** @type {any} */ (e);
          if (error.name !== "TransactionCanceledException") throw e;
          const reasons = error.CancellationReasons ?? [];
          if (reasons[0]?.Code === "ConditionalCheckFailed") return false;
          if (attempt >= 5 || !reasons.some(r => ["ConditionalCheckFailed", "TransactionConflict"].includes(r.Code))) throw e;
          await new Promise(resolve => setTimeout(resolve, 10 * 2 ** attempt));
        }
      }
    },
    /** Leaderboard finishes of one athlete (bfbg.50 history removal). Older rows have only the id.
     * @param {"song"|"global"} kind @param {string} athleteId */
    async listFinishes(kind, athleteId) {
      /** @type {any[]} */ const out = []; let start;
      do {
        const r = await doc.send(new QueryCommand({ TableName: table, ConsistentRead: true, KeyConditionExpression: "pk = :p",
          ExpressionAttributeValues: { ":p": `${kind}-finish#${athleteId}` }, ExclusiveStartKey: start }));
        for (const i of r.Items ?? []) out.push({ ...(i.d ?? {}), completionId: i.sk });
        start = r.LastEvaluatedKey;
      } while (start);
      return out;
    },
    /** @param {"song"|"global"} kind @param {string} athleteId @param {string} completionId */
    async removeFinish(kind, athleteId, completionId) {
      await doc.send(new DeleteCommand({ TableName: table, Key: { pk: `${kind}-finish#${athleteId}`, sk: completionId } }));
    },
    /** Atomic first-write-wins insert for retry-stable account completions. */
    async putIfAbsent(pk, sk, d) {
      try { await doc.send(new PutCommand({ TableName: table, Item: { pk, sk, d }, ConditionExpression: "attribute_not_exists(pk)" })); return true; }
      catch (e) { if (/** @type {any} */ (e).name === "ConditionalCheckFailedException") return false; throw e; }
    },
    /** @param {string} pk @param {string} sk */
    async get(pk, sk) { const i = (await doc.send(new GetCommand({ TableName: table, Key: { pk, sk }, ConsistentRead: true }))).Item; return i && (!i.exp || i.exp * 1000 > Date.now()) ? i.d : null; },
    /** @param {string} pk @param {string} sk */
    async del(pk, sk) { await doc.send(new DeleteCommand({ TableName: table, Key: { pk, sk } })); },
    /** @param {string} pk @param {string} prefix */
    async query(pk, prefix, { includeExpired = false } = {}) {
      /** @type {any[]} */ const out = []; let start;
      do {
        const r = await doc.send(new QueryCommand({ TableName: table, ConsistentRead: true, // An empty prefix means the whole partition (begins_with refuses "").
          ...(prefix ? { KeyConditionExpression: "pk = :p AND begins_with(sk, :s)", ExpressionAttributeValues: { ":p": pk, ":s": prefix } } : { KeyConditionExpression: "pk = :p", ExpressionAttributeValues: { ":p": pk } }), ExclusiveStartKey: start }));
        for (const i of r.Items ?? []) if (includeExpired || !i.exp || i.exp * 1000 > Date.now()) out.push({ sk: i.sk, ...i.d, ...(i.exp ? { exp: i.exp } : {}) });
        start = r.LastEvaluatedKey;
      } while (start);
      return out;
    },
    /** Historical reset handles and current unique keys owned by this account. @param {string} a */
    async keysFor(a) {
      const out = []; let start;
      do {
        const r = await doc.send(new ScanCommand({ TableName: table, ConsistentRead: true, FilterExpression: "sk = :key", ExpressionAttributeValues: { ":key": "key" }, ExclusiveStartKey: start }));
        for (const i of r.Items ?? []) {
          let owned = i.athleteId === a || String(i.pk).startsWith(`moderation-strike#${a}#`);
          if (String(i.pk).startsWith("moderation-report#")) { const decision = JSON.parse(i.athleteId); owned ||= decision.target === a || decision.reporter === a; }
          if (owned) out.push(String(i.pk));
        }
        start = r.LastEvaluatedKey;
      } while (start);
      return out;
    },
    /** Admin lists (reports): a filtered scan, fine at current scale. @param {string} prefix */
    async scan(prefix) {
      /** @type {any[]} */ const out = []; let start;
      do {
        const r = await doc.send(new ScanCommand({ TableName: table, ConsistentRead: true, FilterExpression: "begins_with(pk, :p)", ExpressionAttributeValues: { ":p": prefix }, ExclusiveStartKey: start }));
        for (const i of r.Items ?? []) out.push({ pk: i.pk, sk: i.sk, ...i.d });
        start = r.LastEvaluatedKey;
      } while (start);
      return out;
    },
    /** Clear only account-specific ephemeral rate-limit counters. @param {string} a */
    async clearCounters(a) {
      for (const prefix of ["report", "reacts", "smsstart", "smsday", "look", "req"]) {
        let start;
        do {
          const r = await doc.send(new ScanCommand({ TableName: table, ConsistentRead: true, FilterExpression: "begins_with(pk, :p) AND sk = :s", ExpressionAttributeValues: { ":p": `${prefix}#${a}#`, ":s": "count" }, ExclusiveStartKey: start }));
          for (const i of r.Items ?? []) await doc.send(new DeleteCommand({ TableName: table, Key: { pk: i.pk, sk: i.sk } }));
          start = r.LastEvaluatedKey;
        } while (start);
      }
    },
    /** Count within a window (rate limits). @param {string} k @param {number} ttlSec */
    async bump(k, ttlSec) {
      const r = await doc.send(new UpdateCommand({ TableName: table, Key: { pk: k, sk: "count" }, UpdateExpression: "ADD n :one SET exp = if_not_exists(exp, :x)",
        ExpressionAttributeValues: { ":one": 1, ":x": Math.floor(Date.now() / 1000) + ttlSec }, ReturnValues: "UPDATED_NEW" }));
      return Number(r.Attributes?.n ?? 1);
    },
  };
}

/**
 * Athlete activity profile. Table `aerobeat-activity`: pk athleteId, sk event id (time#rand).
 * Popularity and song-info caches live in the meta table.
 * @param {{table: string, meta: string, doc: DynamoDBDocumentClient}} o
 */
export function createDynamoActivityStore({ table, meta, doc }) {
  return {
    /** @param {any} e */
    async add(e) { await doc.send(new PutCommand({ TableName: table, Item: { ...e, sk: e.id } })); },
    /** @param {string} a @param {string} since */
    async recent(a, since) {
      /** @type {any[]} */ const out = []; let start;
      do {
        const r = await doc.send(new QueryCommand({ TableName: table, ConsistentRead: true, ...(since ? { KeyConditionExpression: "athleteId = :a AND sk >= :s", ExpressionAttributeValues: { ":a": a, ":s": since } } : { KeyConditionExpression: "athleteId = :a", ExpressionAttributeValues: { ":a": a } }), ExclusiveStartKey: start }));
        out.push(...(r.Items ?? [])); start = r.LastEvaluatedKey;
      } while (start);
      return out;
    },
    /** Delete only the account partition, including old events. @param {string} a */
    async remove(a) {
      let start;
      do {
        const r = await doc.send(new QueryCommand({ TableName: table, ConsistentRead: true, KeyConditionExpression: "athleteId = :a", ExpressionAttributeValues: { ":a": a }, ExclusiveStartKey: start }));
        for (const i of r.Items ?? []) await doc.send(new DeleteCommand({ TableName: table, Key: { athleteId: a, sk: i.sk } }));
        start = r.LastEvaluatedKey;
      } while (start);
    },
    /** One workout-history run (bfbg.50): delete exactly these event keys of this athlete. One
     * DeleteItem each (a run is a few dozen events): the API role has no BatchWriteItem permission.
     * @param {string} a @param {string[]} ids */
    async removeEvents(a, ids) {
      for (const sk of ids) await doc.send(new DeleteCommand({ TableName: table, Key: { athleteId: a, sk } }));
    },
    // Removed-run tombstones (bfbg.50) live in the athlete's partition, sorted before every dated
    // event (like "!for-you"), so account deletion and export cover them and dated reads skip them.
    /** @param {string} a @param {string} completionId */
    async forgetRunId(a, completionId) {
      await doc.send(new PutCommand({ TableName: table, Item: { athleteId: a, sk: `!deleted-run#${completionId}`, at: new Date().toISOString() } }));
    },
    /** @param {string} a @param {string} completionId */
    async isRunForgotten(a, completionId) {
      return Boolean((await doc.send(new GetCommand({ TableName: table, Key: { athleteId: a, sk: `!deleted-run#${completionId}` }, ConsistentRead: true }))).Item);
    },
    /** All athletes' events since a time (nightly popularity; a scan is fine at current scale). @param {string} since */
    async since(since) {
      /** @type {any[]} */ const out = []; let start;
      do {
        const r = await doc.send(new ScanCommand({ TableName: table, FilterExpression: "sk >= :s", ExpressionAttributeValues: { ":s": since }, ExclusiveStartKey: start }));
        out.push(...(r.Items ?? [])); start = r.LastEvaluatedKey;
      } while (start);
      return out;
    },
    /** @param {string} w @param {any[]} rows */
    async putPopularity(w, rows) { await doc.send(new PutCommand({ TableName: meta, Item: { pk: `pop#${w}`, at: new Date().toISOString(), rows } })); },
    /** @param {string} w */
    async getPopularity(w) { const i = (await doc.send(new GetCommand({ TableName: meta, Key: { pk: `pop#${w}` } }))).Item; return i ? { at: i.at, rows: i.rows } : null; },
    /** @param {string} song */
    async getSongInfo(song) { return (await doc.send(new GetCommand({ TableName: meta, Key: { pk: `songinfo#${song}` } }))).Item?.info ?? null; },
    /** @param {string} song @param {any} info */
    async putSongInfo(song, info) { await doc.send(new PutCommand({ TableName: meta, Item: { pk: `songinfo#${song}`, info } })); },
    /** @param {string} athlete */
    async getMixes(athlete) {
      // Keep mixes in account exports and deletion, before '0' and dated event queries.
      const result = await doc.send(new QueryCommand({ TableName: table, ConsistentRead: true,
        KeyConditionExpression: 'athleteId = :a AND sk = :mix',
        ExpressionAttributeValues: { ':a': athlete, ':mix': '!for-you' } }));
      return result.Items?.[0]?.mixes ?? [];
    },
    /** @param {string} athlete @param {any[]} mixes @param {string | undefined} previous */
    async saveMixes(athlete, mixes, previous) {
      try {
        await doc.send(new PutCommand({ TableName: table, Item: { athleteId: athlete, sk: '!for-you', mixes, latestDay: mixes[0].date },
          ...(previous ? { ConditionExpression: 'latestDay = :previous', ExpressionAttributeValues: { ':previous': previous } }
            : { ConditionExpression: 'attribute_not_exists(sk)' }) }));
        return true;
      } catch (error) {
        if (error instanceof Error && error.name === 'ConditionalCheckFailedException') return false;
        throw error;
      }
    },
  };
}

/**
 * Create the bucket if missing. For emulators and first-time setup; production
 * buckets are normally created by infrastructure code.
 * @param {string} bucket @param {import("@aws-sdk/client-s3").S3ClientConfig} [s3]
 */
export async function ensureBucket(bucket, s3) {
  const c = new S3Client(s3 ?? {});
  try {
    await c.send(new HeadBucketCommand({ Bucket: bucket }));
  } catch {
    await c.send(new CreateBucketCommand({ Bucket: bucket }));
  }
  // Emulators may not implement tagging; real S3 must carry the project tag.
  await c.send(new PutBucketTaggingCommand({ Bucket: bucket, Tagging: { TagSet: [PROJECT_TAG] } })).catch((e) => { if (!s3?.endpoint) throw e; });
}

/**
 * Convenience: all stores for one deployment.
 * @param {{bucket: string, tables: {catalog: string, queue: string, takedowns: string, usage?: string, athletes?: string, meta?: string, activity?: string}, s3?: import("@aws-sdk/client-s3").S3ClientConfig, dynamo?: import("@aws-sdk/client-dynamodb").DynamoDBClientConfig, createBucket?: boolean, ensure?: boolean}} o
 */
export async function createAwsStores({ bucket, tables, s3, dynamo, createBucket = false, ensure = true }) {
  if (createBucket) await ensureBucket(bucket, s3);
  const ddb = new DynamoDBClient(dynamo ?? {});
  if (ensure) await ensureTables(ddb, tables);
  const doc = DynamoDBDocumentClient.from(ddb, { marshallOptions: { removeUndefinedValues: true } });
  return {
    doc,
    blobs: createS3BlobStore({ bucket, s3 }),
    catalog: createDynamoCatalogStore({ table: tables.catalog, doc }),
    queue: createDynamoQueueStore({ table: tables.queue, doc }),
    takedowns: createDynamoTakedownStore({ table: tables.takedowns, doc }),
    ...(tables.usage ? { usage: createDynamoUsageStore({ table: tables.usage, doc }) } : {}),
    ...(tables.athletes ? { athletes: createDynamoAthleteStore({ table: tables.athletes, doc }) } : {}),
    ...(tables.meta ? createDynamoMetaStores({ table: tables.meta, doc }) : {}),
    ...(tables.social ? { social: createDynamoSocialStore({ table: tables.social, doc }) } : {}),
    ...(tables.activity && tables.meta ? { activity: createDynamoActivityStore({ table: tables.activity, meta: tables.meta, doc }) } : {}),
  };
}
