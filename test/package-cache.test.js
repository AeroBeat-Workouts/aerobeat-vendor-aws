import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { httpResponse } from '../src/lambda.js';

const path = '/v1/maps/beatsaver/860/package';
const body = Buffer.from(JSON.stringify({ chart: 'a'.repeat(2048) }));
function get(headers = {}, rawPath = path, status = 200, bytes = body) {
  return httpResponse({ rawPath, headers, requestContext: { http: { method: 'GET' } } }, { status, body: bytes });
}

test('strong tags identify final bytes and revalidate without a body', () => {
  for (const encoding of ['gzip', 'identity']) {
    const headers = { 'accept-encoding': encoding };
    const response = get(headers);
    const tag = response.headers.etag;
    assert.equal(tag, `"${createHash('sha256').update(Buffer.from(response.body, 'base64')).digest('hex')}"`);
    assert.equal(response.headers.vary, 'Origin, Accept-Encoding');
    assert.equal(response.headers['cache-control'], 'public, no-cache');
    for (const condition of [tag, `"old", W/${tag}`, '*']) {
      const hit = get({ ...headers, 'if-none-match': condition });
      assert.equal(hit.statusCode, 304);
      assert.equal(hit.body, '');
      assert.equal(hit.headers.etag, tag);
    }
    assert.equal(get({ ...headers, 'if-none-match': tag }, path, 200, Buffer.from('{}')).statusCode, 200);
  }
  assert.notEqual(get().headers.etag, get({ 'accept-encoding': 'gzip' }).headers.etag);
});

test('denials, errors and non-public paths never return a package validator or 304', () => {
  for (const status of [403, 404, 410, 503]) {
    const response = get({ 'if-none-match': '*' }, path, status);
    assert.equal(response.statusCode, status);
    assert.equal(response.headers.etag, undefined);
    assert.equal(response.headers['cache-control'], 'no-store');
  }
  for (const other of [path.replace('beatsaver', 'upload'), path.replace('860', 'private'), '/v1/me']) {
    assert.equal(get({}, other).headers['cache-control'], undefined);
  }
});
