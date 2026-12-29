import test from 'node:test';
import assert from 'node:assert/strict';
import { handleHttp } from '../src/lambda.js';

const event = { rawPath: '/v1/me/weight', requestContext: { http: { method: 'PUT' } }, headers: { 'content-type': 'application/json' } };
const malformed = '{"weight":DEMO_NONPRIVATE}';
for (const isBase64Encoded of [false, true]) {
  test(`malformed private JSON returns a constant 400, base64=${isBase64Encoded}`, async () => {
    const body = isBase64Encoded ? Buffer.from(malformed).toString('base64') : malformed;
    const res = await handleHttp({ ...event, body, isBase64Encoded }, { handle: () => assert.fail('dispatched') });
    assert.equal(res.statusCode, 400);
    assert.equal(Buffer.from(res.body, 'base64').toString(), '{"error":"invalid_json"}');
  });
}
test('valid JSON dispatches while Stripe retains the original bytes', async () => {
  const seen = [];
  const api = { handle: async req => { seen.push(req.body); return { status: 200 }; } };
  await handleHttp({ ...event, body: '{"example":true}' }, api);
  await handleHttp({ ...event, rawPath: '/v1/billing/webhook', body: malformed }, api);
  assert.deepEqual(seen, [{ example: true }, new Uint8Array(Buffer.from(malformed))]);
});
test('billing checkout and portal JSON bodies reach the service, so the game can send returnPath', async () => {
  const seen = [];
  const api = { handle: async req => { seen.push([req.path, req.body]); return { status: 200 }; } };
  for (const rawPath of ['/v1/billing/checkout', '/v1/billing/portal']) {
    await handleHttp({ rawPath, requestContext: { http: { method: 'POST' } }, headers: { 'content-type': 'application/json' }, body: '{"returnPath":"/play/"}' }, api);
  }
  assert.deepEqual(seen, [['/v1/billing/checkout', { returnPath: '/play/' }], ['/v1/billing/portal', { returnPath: '/play/' }]]);
});
