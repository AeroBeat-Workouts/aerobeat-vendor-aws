import test from 'node:test';
import assert from 'node:assert/strict';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { createDynamoQueueStore } from '../src/index.js';
import { workerProcessOptions, workerQueue } from '../src/worker-options.js';

test('one-shot Spark: lost lease response does not retry or lease candidate B', async t => {
  const previous = process.env.AWS_MAX_ATTEMPTS;
  process.env.AWS_MAX_ATTEMPTS = '1';
  t.after(() => {
    if (previous === undefined) delete process.env.AWS_MAX_ATTEMPTS;
    else process.env.AWS_MAX_ATTEMPTS = previous;
  });
  const writes = [];
  const client = new DynamoDBClient({ region:'us-east-1', credentials:{accessKeyId:'offline',secretAccessKey:'offline'},
    requestHandler: { async handle(request) {
      const input = JSON.parse(Buffer.from(request.body).toString());
      if (input.UpdateExpression) {
        writes.push(input.Key.id.S);
        throw Object.assign(Error('lost response after commit'), {code:'ECONNRESET'});
      }
      const Items = ['A','B'].map(id => ({ id:{S:id}, state:{S:'queued'}, priority:{N:'0'},
        provider:{S:'beatsaver'}, payload:{M:{purpose:{S:'backfill'}}} }));
      return {response:{statusCode:200,headers:{},body:Buffer.from(JSON.stringify({Items}))}};
    } },
  });
  t.after(() => client.destroy());
  assert.equal(await client.config.maxAttempts(), 1);
  const queue = createDynamoQueueStore({table:'offline',doc:DynamoDBDocumentClient.from(client)});
  await assert.rejects(workerQueue(queue,'spark',0).claim(workerProcessOptions({WORKER_POOL:'spark'})), /lost response/);
  assert.deepEqual(writes,['A']);
});
