import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, readdir, readFile, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { spawnSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { backup, restore, sanitizeItem, uploadObject, TABLES } from '../ops/server-backup.mjs';

function stores() {
  const calls = [], restored = new Map(), objects = new Map();
  const settings = { pk: { S: 'settings' }, values: { M: {
    'daily.size': { N: '4' }, 'daily.enabled': { BOOL: true },
    'notify.postalAddress': { S: 'DO-NOT-COPY-POSTAL' },
    'notify.email.enabled': { BOOL: true },
    'apiKey': { S: 'DO-NOT-COPY-KEY' }, 'future': { M: { secret: { S: 'DO-NOT-COPY-NESTED' } } },
    'secretNumber': { N: '123456' },
  } } };
  const binary = { pk: { S: 'binary' }, n: { N: '9007199254740993' }, b: { B: Buffer.from([0, 255, 8]) } };
  const s3 = { async send(command) {
    calls.push(command);
    const i = command.input;
    switch (command.constructor.name) {
      case 'ListObjectsV2Command': return i.ContinuationToken ? { Contents: [{ Key: '../audio.mp3', ETag: 'two', Size: 11, LastModified: new Date('2026-12-01T00:00:00Z') }] } : { Contents: [{ Key: 'charts/one.zip', ETag: 'one', Size: 11, LastModified: new Date('2026-12-01T00:00:00Z') }], IsTruncated: true, NextContinuationToken: 'next' };
      case 'GetObjectCommand': {
        assert.ok(i.IfMatch);
        const body = Buffer.from(i.Key === 'charts/one.zip' ? 'chart bytes' : 'audio bytes');
        return { Body: Readable.from([body]), ContentLength: body.length, ContentType: 'application/octet-stream', Metadata: { project: 'aerobeat' } };
      }
      case 'PutObjectCommand': {
        const chunks = []; for await (const b of i.Body) chunks.push(b);
        objects.set(i.Key, { body: Buffer.concat(chunks), metadata: i.Metadata }); return {};
      }
      default: throw new Error('Unexpected S3 call');
    }
  } };
  const ddb = { async send(command) {
    calls.push(command); const i = command.input;
    if (command.constructor.name === 'ScanCommand') {
      assert.equal(i.ConsistentRead, true);
      const table = i.TableName.replace('aerobeat-', '');
      if (!i.ExclusiveStartKey) return { Items: table === 'meta' ? [settings, { pk: { S: 'kv#device#DO-NOT-COPY-DEVICE' } }] : table === 'social' ? [{ pk: { S: 'ath#one' }, sk: { S: 'smspending' }, d: { M: { code: { S: 'DO-NOT-COPY-SMS' } } } }, { pk: { S: 'invite#DO-NOT-COPY-INVITE' }, sk: { S: 'invite' } }, { pk: { S: 'ath#one' }, sk: { S: 'invite#DO-NOT-COPY-REVERSE' } }] : [], LastEvaluatedKey: { pk: { S: 'page' } } };
      return { Items: [binary] };
    }
    assert.equal(command.constructor.name, 'PutItemCommand');
    const rows = restored.get(i.TableName) ?? new Map(); rows.set(i.Item.pk.S, i.Item); restored.set(i.TableName, rows); return {};
  } };
  return { s3, ddb, calls, restored, objects, settings, binary };
}
async function scratch(t) {
  const root = await mkdtemp(join(tmpdir(), 'aerobeat-backup-'));
  t.after(() => rm(root, { recursive: true, force: true })); return root;
}

test('default root is existing ~/aerobeat-backup, never the project/work-volume path', async (t) => {
  const home = await scratch(t), previousHome = process.env.HOME;
  process.env.HOME = home;
  try {
    await assert.rejects(backup({ bucket: 'source', ...stores() }), /ENOENT/);
    const root = join(home, 'aerobeat-backup'); await mkdir(root);
    const snapshot = await backup({ bucket: 'source', ...stores() });
    assert.ok(snapshot.startsWith(root + '/'));
    assert.ok(!(await readdir(home)).includes('.dsh'));
  } finally {
    if (previousHome === undefined) delete process.env.HOME; else process.env.HOME = previousHome;
  }
});

test('paginated backup excludes credentials; restores exact bytes/raw DynamoDB values and reruns safely', async (t) => {
  const root = await scratch(t), fake = stores();
  const snapshot = await backup({ root, bucket: 'source', ...fake });
  assert.equal((await stat(snapshot)).mode & 0o777, 0o700);
  const manifest = JSON.parse(await readFile(join(snapshot, 'manifest.json'), 'utf8'));
  assert.equal(manifest.objects, 2); assert.equal(manifest.rows.meta, 2); assert.equal(manifest.excludedRows.meta, 1); assert.equal(manifest.excludedRows.social, 3);
  for (const table of TABLES) assert.ok(!(await readFile(join(snapshot, `${table}.jsonl`), 'utf8')).includes('DO-NOT-COPY'));
  assert.equal(fake.calls.filter(c => c.constructor.name === 'ScanCommand').length, TABLES.length * 2);
  assert.equal(fake.calls.filter(c => c.constructor.name === 'ListObjectsV2Command').length, 2);
  for (let n = 0; n < 2; n++) await restore({ snapshot, bucket: 'recovery', prefix: 'recovery-', confirm: true, ...fake });
  assert.equal(fake.objects.get('../audio.mp3').body.toString(), 'audio bytes');
  assert.deepEqual(fake.objects.get('charts/one.zip').metadata, { project: 'aerobeat' });
  assert.deepEqual(fake.restored.get('recovery-meta').get('settings').values.M, { 'daily.size': { N: '4' }, 'daily.enabled': { BOOL: true } });
  assert.deepEqual(fake.restored.get('recovery-catalog').get('binary'), fake.binary);
  assert.equal(fake.restored.get('recovery-meta').size, 2);
  const next = await backup({ root, bucket: 'source', ...stores() });
  assert.notEqual(snapshot, next); assert.equal((await readdir(root)).length, 2);
  assert.ok(fake.calls.every(c => !/Secret|Cognito|Delete/.test(c.constructor.name)));
});

test('previous snapshot reuses unchanged inodes without GETs; changed objects replace only new bytes and tables stay fresh', async (t) => {
  const root = await scratch(t);
  const first = await backup({ root, bucket: 'source', ...stores() });
  const index = (await readFile(join(first, 'objects.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(index[0].etag, 'one');
  assert.equal(index[0].lastModified, '2026-12-01T00:00:00.000Z');
  const unchanged = stores();
  const second = await backup({ root, bucket: 'source', ...unchanged });
  assert.equal(unchanged.calls.filter(c => c.constructor.name === 'GetObjectCommand').length, 0);
  assert.equal(unchanged.calls.filter(c => c.constructor.name === 'ScanCommand').length, TABLES.length * 2);
  assert.equal(JSON.parse(await readFile(join(second, 'manifest.json'))).reusedObjects, 2);
  for (const object of index) {
    assert.equal((await stat(join(first, 'objects', object.file))).ino, (await stat(join(second, 'objects', object.file))).ino);
  }
  const changed = stores(), originalSend = changed.s3.send;
  changed.s3.send = async command => {
    if (command.constructor.name === 'GetObjectCommand' && command.input.Key === 'charts/one.zip') {
      changed.calls.push(command); assert.equal(command.input.IfMatch, 'new-etag');
      return { Body: Readable.from([Buffer.from('CHART BYTES')]), ContentLength: 11 };
    }
    const response = await originalSend(command);
    if (command.constructor.name === 'ListObjectsV2Command') {
      for (const object of response.Contents) if (object.Key === 'charts/one.zip') object.ETag = 'new-etag';
    }
    return response;
  };
  const third = await backup({ root, bucket: 'source', previous: second, ...changed });
  assert.equal(changed.calls.filter(c => c.constructor.name === 'GetObjectCommand').length, 1);
  assert.equal(changed.calls.filter(c => c.constructor.name === 'ScanCommand').length, TABLES.length * 2);
  assert.equal(JSON.parse(await readFile(join(third, 'manifest.json'))).reusedObjects, 1);
  const [chart, audio] = index;
  assert.notEqual((await stat(join(second, 'objects', chart.file))).ino, (await stat(join(third, 'objects', chart.file))).ino);
  assert.equal((await stat(join(second, 'objects', audio.file))).ino, (await stat(join(third, 'objects', audio.file))).ino);
  assert.equal(await readFile(join(first, 'objects', chart.file), 'utf8'), 'chart bytes');
  assert.equal(await readFile(join(second, 'objects', chart.file), 'utf8'), 'chart bytes');
  assert.equal(await readFile(join(third, 'objects', chart.file), 'utf8'), 'CHART BYTES');
  const metadataChanged = stores(), send = metadataChanged.s3.send;
  metadataChanged.s3.send = async command => {
    const response = await send(command);
    if (command.constructor.name === 'ListObjectsV2Command') {
      for (const object of response.Contents) if (object.Key === 'charts/one.zip') object.LastModified = new Date('2026-12-02T00:00:00Z');
    }
    return response;
  };
  await backup({ root, bucket: 'source', ...metadataChanged });
  assert.equal(metadataChanged.calls.filter(c => c.constructor.name === 'GetObjectCommand').length, 1, 'LastModified change must not reuse same ETag+size');
  await assert.rejects(backup({ root, bucket: 'different', previous: first, ...stores() }), /match bucket/);
  await assert.rejects(backup({ root, bucket: 'source', prefix: 'different-', previous: first, ...stores() }), /match bucket/);
});

test('interrupted export reuses only finalized indexed objects, not a still-partial download, and refreshes tables', async (t) => {
  const root = await scratch(t), interrupted = stores(), originalSend = interrupted.s3.send;
  interrupted.s3.send = async command => {
    if (command.constructor.name === 'GetObjectCommand' && command.input.Key === '../audio.mp3') {
      return { ContentLength: 11, Body: Readable.from((async function* () {
        yield Buffer.from('audio'); throw new Error('interrupted download');
      })()) };
    }
    return originalSend(command);
  };
  await assert.rejects(backup({ root, bucket: 'source', ...interrupted }), /interrupted download/);
  const partial = join(root, (await readdir(root)).find(f => f.startsWith('.partial-')));
  assert.ok(!JSON.parse(await readFile(join(partial, 'manifest.json'))).completedAt);
  const indexText = await readFile(join(partial, 'objects.jsonl'), 'utf8');
  const indexed = indexText.trim().split('\n').map(JSON.parse);
  assert.equal(indexed.length, 1); assert.equal(indexed[0].key, 'charts/one.zip');
  const partialFile = (await readdir(join(partial, 'objects'))).find(f => f.endsWith('.part'));
  assert.ok(partialFile, 'failed body stays under temporary name, never indexed');
  // A process may stop halfway through its last index write; complete rows still work.
  await writeFile(join(partial, 'objects.jsonl'), indexText + '{"key":');
  const orphan = join(root, '.partial-2020-01-01-before-index');
  await mkdir(orphan);
  await writeFile(join(orphan, 'manifest.json'), JSON.stringify({ format: 1, bucket: 'source', prefix: 'aerobeat-' }));
  const resumed = stores();
  const complete = await backup({ root, bucket: 'source', ...resumed });
  const gets = resumed.calls.filter(c => c.constructor.name === 'GetObjectCommand');
  assert.deepEqual(gets.map(c => c.input.Key), ['../audio.mp3']);
  assert.equal((await stat(join(partial, 'objects', indexed[0].file))).ino, (await stat(join(complete, 'objects', indexed[0].file))).ino);
  assert.notEqual((await stat(join(partial, 'objects', partialFile))).ino, (await stat(join(complete, 'objects', partialFile.replace(/\.part$/, '')))).ino);
  assert.equal(resumed.calls.filter(c => c.constructor.name === 'ScanCommand').length, TABLES.length * 2);
  assert.equal(JSON.parse(await readFile(join(complete, 'manifest.json'))).reusedObjects, 1);
  await restore({ snapshot: complete, bucket: 'recovery', prefix: 'recovery-', confirm: true, ...resumed });
  assert.equal(resumed.objects.get('../audio.mp3').body.toString(), 'audio bytes');
  await assert.rejects(restore({ snapshot: partial, bucket: 'recovery', prefix: 'recovery-', confirm: true, ...resumed }), /Partial snapshots/);
});

test('failed backup stays partial and cannot replace a previous complete snapshot', async (t) => {
  const root = await scratch(t), fake = stores();
  const good = await backup({ root, bucket: 'source', ...fake });
  await assert.rejects(backup({ root, bucket: 'source', s3: { send() { throw new Error('drive/network failure'); } }, ddb: fake.ddb }));
  assert.ok(JSON.parse(await readFile(join(good, 'manifest.json'))).completedAt);
  const partial = (await readdir(root)).find(f => f.startsWith('.partial-'));
  await assert.rejects(restore({ snapshot: join(root, partial), bucket: 'recovery', prefix: 'recovery-', confirm: true, ...fake }));
});

test('restore requires explicit isolated target and refuses corrupt object before uploading it', async (t) => {
  const root = await scratch(t), fake = stores();
  const snapshot = await backup({ root, bucket: 'source', ...fake });
  for (const options of [{}, { confirm: true, bucket: 'source' }, { confirm: true, prefix: 'aerobeat-' }]) {
    await assert.rejects(restore({ snapshot, bucket: 'recovery', prefix: 'recovery-', ...options, ...fake }));
  }
  const [file] = await readdir(join(snapshot, 'objects'));
  await writeFile(join(snapshot, 'objects', file), 'corrupt');
  await assert.rejects(restore({ snapshot, bucket: 'recovery', prefix: 'recovery-', confirm: true, ...fake }), /checksum/);
});

test('multipart restore streams parts and aborts failed uploads', async (t) => {
  const root = await scratch(t), file = join(root, 'body');
  await writeFile(file, 'test-body');
  const calls = [];
  const s3 = { async send(command) {
    calls.push(command.constructor.name);
    if (command.constructor.name === 'CreateMultipartUploadCommand') return { UploadId: 'synthetic-upload' };
    if (command.constructor.name === 'UploadPartCommand') {
      const chunks = []; for await (const b of command.input.Body) chunks.push(b);
      assert.equal(Buffer.concat(chunks).toString(), 'test-body'); return { ETag: 'part-etag' };
    }
    if (command.constructor.name === 'CompleteMultipartUploadCommand') assert.deepEqual(command.input.MultipartUpload.Parts, [{ PartNumber: 1, ETag: 'part-etag' }]);
    return {};
  } };
  await uploadObject(s3, { Bucket: 'target', Key: 'object' }, file, 9, 0);
  assert.deepEqual(calls, ['CreateMultipartUploadCommand', 'UploadPartCommand', 'CompleteMultipartUploadCommand']);
  const failed = [];
  await assert.rejects(uploadObject({ async send(c) {
    failed.push(c.constructor.name);
    if (c.constructor.name === 'CreateMultipartUploadCommand') return { UploadId: 'failed' };
    if (c.constructor.name === 'UploadPartCommand') { c.input.Body.destroy(); throw new Error('upload failed'); }
    return {};
  } }, { Bucket: 'target', Key: 'object' }, file, 9, 0), /upload failed/);
  assert.equal(failed.at(-1), 'AbortMultipartUploadCommand');
});

test('actual restore CLI sends SDK requests to local synthetic AWS protocol server', async (t) => {
  const root = await scratch(t), fake = stores();
  const snapshot = await backup({ root, bucket: 'source', ...fake });
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const b of req) chunks.push(b);
    requests.push({ url: req.url, target: req.headers['x-amz-target'], body: Buffer.concat(chunks).toString() });
    res.setHeader('content-type', 'application/x-amz-json-1.0');
    res.setHeader('etag', 'synthetic-etag'); res.end('{}');
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const endpoint = `http://127.0.0.1:${server.address().port}`;
  const child = spawn(process.execPath, ['ops/server-backup.mjs', 'restore', '--snapshot', snapshot, '--bucket', 'recovery', '--prefix', 'recovery-', '--confirm-restore'], {
    env: { ...process.env, AWS_ACCESS_KEY_ID: 'synthetic-test-only', AWS_SECRET_ACCESS_KEY: 'synthetic-test-only', AWS_SESSION_TOKEN: '', AWS_ENDPOINT_URL: endpoint, AWS_EC2_METADATA_DISABLED: 'true', AWS_MAX_ATTEMPTS: '1', NO_PROXY: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '', errors = ''; child.stdout.on('data', b => output += b); child.stderr.on('data', b => errors += b);
  const [code] = await once(child, 'close');
  assert.equal(code, 0, errors); assert.equal(JSON.parse(output).objects, 2);
  const writes = requests.filter(r => r.target?.endsWith('.PutItem'));
  assert.equal(writes.length, TABLES.length + 1);
  assert.ok(writes.every(r => JSON.parse(r.body).TableName.startsWith('recovery-')));
  assert.ok(requests.some(r => !r.target && r.body.includes('audio bytes')));
  assert.ok(!requests.some(r => r.body.includes('DO-NOT-COPY')));
});

test('non-settings application records are retained and CLI fails closed on bad arguments', () => {
  const profile = { pk: { S: 'ath#one' }, sk: { S: 'profile' }, p: { M: { email: { S: 'synthetic@example.test' } } } };
  assert.deepEqual(sanitizeItem('social', profile), profile);
  const result = spawnSync(process.execPath, ['ops/server-backup.mjs', 'backup', '--unknown', 'x'], { encoding: 'utf8' });
  assert.equal(result.status, 1); assert.match(result.stderr, /failed/);
});
