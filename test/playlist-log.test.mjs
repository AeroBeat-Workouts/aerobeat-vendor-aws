import test from 'node:test';
import assert from 'node:assert/strict';
import { handleHttp } from '../src/lambda.js';

test('playlist saves log only fixed templates, method, status and elapsed time', async t => {
  const logs = [];
  t.mock.method(console, 'log', (...args) => logs.push(args));
  const base = '/v1/music/playlists';
  const event = (method, rawPath, body = '{}') => ({ requestContext: { http: { method } }, rawPath, body,
    headers: { authorization: 'private-token', 'content-type': 'application/json' }, queryStringParameters: { user: 'private' } });
  const api = { handle: async () => ({ status: 201, body: { id: 'private' } }) };
  await handleHttp(event('POST', base, '{"title":"private"}'), api);
  await handleHttp(event('PUT', base + '/private-id', '{private'), api);
  await assert.rejects(handleHttp(event('PUT', base + '/private-id'), { handle: async () => { throw Error('private'); } }), /private/);
  await handleHttp(event('GET', base), api);
  await handleHttp(event('POST', base + '/private-id/share'), api);
  assert.equal(logs.length, 3);
  for (const [i, args] of logs.entries()) {
    assert.equal(args.length, 1);
    const { durationMs, ...fields } = JSON.parse(args[0]);
    assert.ok(Number.isSafeInteger(durationMs) && durationMs >= 0);
    assert.deepEqual(fields, { method: i ? 'PUT' : 'POST', route: i ? base + '/:id' : base, status: [201, 400, 500][i] });
  }
});
