#!/usr/bin/env node
// Application data only. Never inspect local credentials, process environment values,
// Secrets Manager, Cognito, Lambda configuration, or machine configuration.
import { mkdir, open, rename, stat, readFile, link, readdir } from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { createHash, randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { join, resolve, isAbsolute, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { homedir } from 'node:os';
import { S3Client, ListObjectsV2Command, GetObjectCommand, PutObjectCommand, CreateMultipartUploadCommand, UploadPartCommand, CompleteMultipartUploadCommand, AbortMultipartUploadCommand } from '@aws-sdk/client-s3';
import { DynamoDBClient, ScanCommand, PutItemCommand } from '@aws-sdk/client-dynamodb';

export const TABLES = ['catalog', 'queue', 'takedowns', 'usage', 'athletes', 'meta', 'activity', 'social'];
// Raw DynamoDB AttributeValue JSON preserves numbers exactly (including >2^53).
function encode(value) {
  if (value instanceof Uint8Array) return { $binary: Buffer.from(value).toString('base64') };
  if (Array.isArray(value)) return value.map(encode);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, encode(v)]));
  return value;
}
const stringify = (x) => JSON.stringify(encode(x));
const parse = (x) => JSON.parse(x, (_k, v) => v && typeof v === 'object' && Object.keys(v).length === 1 && typeof v.$binary === 'string' ? Buffer.from(v.$binary, 'base64') : v);

/** Inspected storage: meta/settings.values, meta/kv# (device auth),
 * social/smspending (SMS verification), social/invite# (bearer invites).
 * Settings are extensible; export only numeric/boolean knobs, never private
 * notify settings or unreviewed string/object values that could contain keys. */
export function sanitizeItem(table, item) {
  if (table === 'meta' && item.pk?.S?.startsWith('kv#')) return null;
  if (table === 'social' && (item.sk?.S === 'smspending' || item.pk?.S?.startsWith('invite#') || item.sk?.S?.startsWith('invite#'))) return null;
  if (table === 'meta' && item.pk?.S === 'settings') {
    const values = Object.fromEntries(Object.entries(item.values?.M ?? {}).filter(([k, v]) =>
      !/^notify\./i.test(k) && !/secret|token|password|credential|private|api.?key/i.test(k) && ('N' in v || 'BOOL' in v)));
    return { pk: item.pk, values: { M: values }, ...(item.updatedAt ? { updatedAt: item.updatedAt } : {}) };
  }
  return item;
}

async function* lines(file, partial = false) {
  const input = createReadStream(file);
  const reader = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of reader) {
      if (!line) continue;
      let row;
      try { row = parse(line); } catch (error) { if (partial) continue; throw error; }
      yield row;
    }
  } finally { reader.close(); input.destroy(); }
}
async function jsonLine(handle, row) { await handle.writeFile(stringify(row) + '\n'); }
async function jsonFile(file, row) {
  const output = await open(file, 'wx', 0o600);
  try { await jsonLine(output, row); } finally { await output.close(); }
}

// S3 single PUT is limited to 5 GiB. Use ranged file streams for larger objects;
// no object is loaded into memory and a failed multipart upload is aborted.
export async function uploadObject(s3, input, file, size, singlePutLimit = 5 * 1024 ** 3) {
  if (size <= singlePutLimit) return s3.send(new PutObjectCommand({ ...input, Body: createReadStream(file), ContentLength: size }));
  const { UploadId } = await s3.send(new CreateMultipartUploadCommand(input));
  const parts = [], partSize = Math.max(64 * 1024 ** 2, Math.ceil(size / 10000));
  try {
    for (let start = 0; start < size; start += partSize) {
      const end = Math.min(start + partSize, size) - 1, PartNumber = parts.length + 1;
      const { ETag } = await s3.send(new UploadPartCommand({ Bucket: input.Bucket, Key: input.Key, UploadId, PartNumber, Body: createReadStream(file, { start, end }), ContentLength: end - start + 1 }));
      parts.push({ PartNumber, ETag });
    }
    await s3.send(new CompleteMultipartUploadCommand({ Bucket: input.Bucket, Key: input.Key, UploadId, MultipartUpload: { Parts: parts } }));
  } catch (error) {
    await s3.send(new AbortMultipartUploadCommand({ Bucket: input.Bucket, Key: input.Key, UploadId })).catch(() => {});
    throw error;
  }
}
const hashKey = (key) => createHash('sha256').update(key).digest('hex');
const objectIdentity = (key, etag, lastModified, size) => JSON.stringify([key, etag, lastModified, size]);

async function reusableObjects(root, previous, bucket, prefix) {
  const directories = (await readdir(root, { withFileTypes: true }))
    .filter(d => d.isDirectory() && /^(?:\.partial-)?\d{4}-/.test(d.name))
    .map(d => d.name).sort((a, b) => b.replace(/^\.partial-/, '').localeCompare(a.replace(/^\.partial-/, '')))
    .map(name => join(root, name));
  if (previous) directories.unshift(resolve(previous));
  const objects = new Map();
  for (const directory of new Set(directories)) {
    const explicit = previous && resolve(directory) === resolve(previous);
    let manifest;
    try { manifest = parse(await readFile(join(directory, 'manifest.json'), 'utf8')); }
    catch (error) { if (explicit) throw error; continue; }
    if (manifest.format !== 1 || manifest.bucket !== bucket || manifest.prefix !== prefix) {
      if (explicit) throw new Error('Previous snapshot must match bucket and table prefix');
      continue;
    }
    const partial = !manifest.completedAt;
    if (partial && !basename(directory).startsWith('.partial-')) continue;
    try {
      for await (const object of lines(join(directory, 'objects.jsonl'), partial)) {
        // A fully indexed object has a final hashed filename, never a .part file.
        if (!object || typeof object.key !== 'string' || object.file !== hashKey(object.key) ||
          typeof object.etag !== 'string' || !object.etag || typeof object.lastModified !== 'string' ||
          typeof object.size !== 'number' || typeof object.sha256 !== 'string') continue;
        const identity = objectIdentity(object.key, object.etag, object.lastModified, object.size);
        if (!objects.has(identity)) objects.set(identity, { object, source: join(directory, 'objects', object.file) });
      }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return objects;
}

export async function backup({ root = join(homedir(), 'aerobeat-backup'), bucket, prefix = 'aerobeat-', previous, s3, ddb }) {
  if (!isAbsolute(root) || !(await stat(root)).isDirectory()) throw new Error('Backup root must be an existing absolute directory on the Coordinator-verified internal disk');
  const previousObjects = await reusableObjects(root, previous, bucket, prefix);
  const id = new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID();
  const partial = join(root, `.partial-${id}`), destination = join(root, id);
  await mkdir(partial, { mode: 0o700 });
  await mkdir(join(partial, 'objects'), { mode: 0o700 });
  const manifest = { format: 1, bucket, prefix, tables: TABLES, startedAt: new Date().toISOString(), objects: 0, reusedObjects: 0, rows: {}, excludedRows: {} };
  // Identify interrupted runs for reuse, but restore still requires completedAt.
  await jsonFile(join(partial, 'manifest.json'), manifest);
  const objectIndex = await open(join(partial, 'objects.jsonl'), 'wx', 0o600);
  try {
    let token;
    do {
      const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }));
      for (const object of page.Contents ?? []) {
        const lastModified = object.LastModified?.toISOString();
        const cached = previousObjects.get(objectIdentity(object.Key, object.ETag, lastModified, object.Size));
        if (cached) {
          const { object: prior, source } = cached;
          try {
            const info = await stat(source);
            if (info.isFile() && info.size === prior.size) {
              // Indexed final objects are immutable, even inside interrupted runs.
              await link(source, join(partial, 'objects', prior.file));
              await jsonLine(objectIndex, prior);
              manifest.objects++; manifest.reusedObjects++;
              continue;
            }
          } catch (error) {
            // Missing prior bytes or a different filesystem simply require a GET.
            if (!['ENOENT', 'EXDEV'].includes(error.code)) throw error;
          }
        }
        const result = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: object.Key, IfMatch: object.ETag }));
        const file = hashKey(object.Key), hash = createHash('sha256');
        let size = 0;
        const temporary = join(partial, 'objects', `${file}.part`);
        await pipeline(result.Body, new Transform({ transform(chunk, _encoding, cb) { hash.update(chunk); size += chunk.length; cb(null, chunk); } }), createWriteStream(temporary, { flags: 'wx', mode: 0o600 }));
        if (size !== result.ContentLength) throw new Error('Object length changed during backup');
        await rename(temporary, join(partial, 'objects', file));
        await jsonLine(objectIndex, { key: object.Key, etag: object.ETag, lastModified, file, size, sha256: hash.digest('hex'), contentType: result.ContentType, contentEncoding: result.ContentEncoding, cacheControl: result.CacheControl, metadata: result.Metadata });
        manifest.objects++;
      }
      token = page.NextContinuationToken;
      if (page.IsTruncated && !token) throw new Error('Missing S3 continuation token');
    } while (token);
  } finally { await objectIndex.close(); }
  for (const table of TABLES) {
    const output = await open(join(partial, `${table}.jsonl`), 'wx', 0o600);
    let key; manifest.rows[table] = 0; manifest.excludedRows[table] = 0;
    try {
      do {
        const page = await ddb.send(new ScanCommand({ TableName: prefix + table, ExclusiveStartKey: key, ConsistentRead: true }));
        for (const item of page.Items ?? []) {
          const clean = sanitizeItem(table, item);
          if (clean) { await jsonLine(output, clean); manifest.rows[table]++; }
          else manifest.excludedRows[table]++;
        }
        key = page.LastEvaluatedKey;
      } while (key && Object.keys(key).length);
    } finally { await output.close(); }
  }
  manifest.completedAt = new Date().toISOString();
  await jsonFile(join(partial, 'manifest.json.part'), manifest);
  await rename(join(partial, 'manifest.json.part'), join(partial, 'manifest.json'));
  await rename(partial, destination);
  return destination;
}

export async function restore({ snapshot, bucket, prefix, confirm = false, s3, ddb }) {
  if (basename(resolve(snapshot)).startsWith('.partial-')) throw new Error('Partial snapshots cannot be restored');
  const manifest = parse(await readFile(join(snapshot, 'manifest.json'), 'utf8'));
  if (!confirm || manifest.format !== 1 || !manifest.completedAt || !bucket || !prefix || bucket === manifest.bucket || prefix === manifest.prefix) {
    throw new Error('Restore requires a complete v1 snapshot, confirmation, and different target bucket AND table prefix');
  }
  if (JSON.stringify(manifest.tables) !== JSON.stringify(TABLES)) throw new Error('Unexpected table list');
  let objects = 0;
  for await (const object of lines(join(snapshot, 'objects.jsonl'))) {
    if (object.file !== hashKey(object.key)) throw new Error('Invalid object filename');
    const file = join(snapshot, 'objects', object.file), hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    if ((await stat(file)).size !== object.size || hash.digest('hex') !== object.sha256) throw new Error('Object checksum mismatch');
    await uploadObject(s3, { Bucket: bucket, Key: object.key, ContentType: object.contentType, ContentEncoding: object.contentEncoding, CacheControl: object.cacheControl, Metadata: object.metadata }, file, object.size);
    objects++;
  }
  if (objects !== manifest.objects) throw new Error('Object count mismatch');
  for (const table of TABLES) {
    let rows = 0;
    for await (const item of lines(join(snapshot, `${table}.jsonl`))) {
      const clean = sanitizeItem(table, item);
      if (!clean) throw new Error('Excluded credential record in snapshot');
      await ddb.send(new PutItemCommand({ TableName: prefix + table, Item: clean })); rows++;
    }
    if (rows !== manifest.rows[table]) throw new Error('Table count mismatch');
  }
  return { objects, rows: manifest.rows };
}

export async function main(argv = process.argv.slice(2)) {
  const [command, ...flags] = argv;
  const options = {};
  const allowed = new Set(command === 'backup' ? ['root', 'bucket', 'prefix', 'region', 'previous'] : ['snapshot', 'bucket', 'prefix', 'region', 'confirm-restore']);
  for (let i = 0; i < flags.length; i++) {
    const key = flags[i].slice(2);
    if (!flags[i].startsWith('--') || !allowed.has(key) || key in options) throw new Error('Unknown or duplicate option');
    if (key === 'confirm-restore') options[key] = true;
    else { const value = flags[++i]; if (!value || value.startsWith('--')) throw new Error('Missing option value'); options[key] = value; }
  }
  if (!['backup', 'restore'].includes(command) || !options.bucket || (command === 'restore' && !options.snapshot)) throw new Error('Usage: server-backup.mjs backup --bucket BUCKET [--root ABSOLUTE_ROOT (default ~/aerobeat-backup)] [--prefix aerobeat-] [--region us-east-1] [--previous COMPLETED_SNAPSHOT]; restore --snapshot SNAPSHOT --bucket NEW_BUCKET --prefix NEW_PREFIX --confirm-restore');
  const region = options.region ?? 'us-east-1';
  const clients = { s3: new S3Client({ region }), ddb: new DynamoDBClient({ region }) };
  try {
    const result = command === 'backup' ? await backup({ ...options, ...clients }) : await restore({ ...options, confirm: options['confirm-restore'], ...clients });
    console.log(typeof result === 'string' ? result : JSON.stringify(result));
  } finally { clients.s3.destroy(); clients.ddb.destroy(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch(() => { console.error('Server backup/restore failed; incomplete snapshots are not restorable. Check drive health, AWS access, and target resources.'); process.exitCode = 1; });
