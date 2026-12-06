import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ACCOUNT, REGION, NAME, MEDIA_ORIGIN, stackOutputs, runtimeEnvironment,
  renderRuntime, recordingCsp, main } from './production-runtime.mjs';

const arn = (service, resource) => `arn:aws:${service}:${REGION}:${ACCOUNT}:${resource}`;
const cluster = arn('ecs', 'cluster/current-owned-batch-cluster'); // synthetic fixture, never deployment input
const out = {
  Bucket: `aerobeat-recordings-${ACCOUNT}`, AnalyzeQueue: arn('batch', `job-queue/${NAME}`),
  AnalyzeJobDefinition: arn('batch', `job-definition/${NAME}:1`),
  FinalizeQueue: arn('batch', 'job-queue/aerobeat-recording-finalize'),
  FinalizeJobDefinition: arn('batch', 'job-definition/aerobeat-recording-finalize:1'),
  ScheduleGroup: NAME, DeadlineRoleArn: `arn:aws:iam::${ACCOUNT}:role/${NAME}-deadline`,
  CleanupRoleArn: `arn:aws:iam::${ACCOUNT}:role/${NAME}-cleanup`,
  TaskRole: `arn:aws:iam::${ACCOUNT}:role/${NAME}-task`, ExecutionRole: `arn:aws:iam::${ACCOUNT}:role/${NAME}-execution`,
};
const queues = [out.AnalyzeQueue, out.AnalyzeJobDefinition, out.FinalizeQueue, out.FinalizeJobDefinition];
// Resource-specific actual417 correction: both actions cover queue/definition/job.
const cleanup417 = { Type: 'AWS::IAM::Role', Properties: { Policies: [{ PolicyName: 'existing-cleanup', PolicyDocument: {
  Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: ['batch:SubmitJob', 'batch:TagResource'],
    Resource: [out.FinalizeQueue, out.FinalizeJobDefinition, arn('batch', 'job/*')],
    Condition: { StringEquals: { 'aws:RequestTag/project': 'aerobeat' } } }],
} }] } };
const baseline = process.env.PRODUCTION_RUNTIME_BASE_TEMPLATE ?
  JSON.parse(readFileSync(process.env.PRODUCTION_RUNTIME_BASE_TEMPLATE, 'utf8')) : {
    Parameters: { VpcId: { Type: 'String' } }, Outputs: { ScheduleGroup: { Value: NAME } },
    Resources: { CleanupRole: cleanup417, ExistingAuth: { Type: 'AWS::IAM::Policy', Properties: { PolicyName: 'auth-unchanged' } },
      ComputeBudget: { Type: 'AWS::Budgets::Budget', Properties: { untouched: true } } },
  };
const rendered = () => renderRuntime(baseline, out, cluster);
const statements = () => rendered().Resources.RecordingApiRuntimePolicy.Properties.PolicyDocument.Statement;
const statement = sid => statements().find(s => s.Sid === sid);

test('additive current-template transform preserves every existing value and input; idempotent', () => {
  const before = structuredClone(baseline), result = rendered();
  assert.deepEqual(baseline, before);
  for (const [id, value] of Object.entries(before.Resources)) assert.deepEqual(result.Resources[id], value);
  for (const [key, value] of Object.entries(before)) if (key !== 'Resources') assert.deepEqual(result[key], value);
  assert.equal(Object.keys(result.Resources).length, Object.keys(before.Resources).length + 3);
  assert.deepEqual(renderRuntime(result, out, cluster), result);
  const changed = structuredClone(result); changed.Resources.RecordingApiRuntimePolicy.Properties.PolicyName = 'foreign';
  assert.throws(() => renderRuntime(changed, out, cluster), /Existing resource differs/);
});

test('actual417 correction is retained, not normalized back to job-only tagging', () => {
  const result = rendered();
  assert.deepEqual(result.Resources.CleanupRole, baseline.Resources.CleanupRole);
  const document = JSON.stringify(result.Resources.CleanupRole);
  assert.ok(document.includes('batch:TagResource'));
  assert.ok(document.includes('aws:RequestTag/project'));
  if (process.env.PRODUCTION_RUNTIME_BASE_TEMPLATE) {
    const policies = result.Resources.CleanupRole.Properties.Policies;
    const fixed = policies.flatMap(p => p.PolicyDocument.Statement).find(s => Array.isArray(s.Action) && s.Action.includes('batch:TagResource'));
    assert.ok(fixed.Resource.some(r => r.Ref === 'FinalizeQueue'));
    assert.ok(fixed.Resource.some(r => r.Ref === 'FinalizeJob'));
    assert.ok(fixed.Resource.includes(arn('batch', 'job/*')));
  }
});

test('API policy is separately named, never replaces role/auth/boundary', () => {
  const p = rendered().Resources.RecordingApiRuntimePolicy;
  assert.equal(p.Type, 'AWS::IAM::Policy');
  assert.equal(p.Properties.PolicyName, 'aerobeat-recording-production-runtime');
  assert.deepEqual(p.Properties.Roles, ['aerobeat-api']);
  assert.equal(JSON.stringify(p).includes('PermissionsBoundary'), false);
  assert.deepEqual(statement('RecordingObjects').Resource, [
    `arn:aws:s3:::${out.Bucket}/workout-recordings/*`, `arn:aws:s3:::${out.Bucket}/workout-recording-state/*`]);
  assert.deepEqual(statement('RecordingList').Condition.StringLike['s3:prefix'], ['workout-recordings/*', 'workout-recording-state/*']);
});

test('Batch mutations retain exact revision resources and required job tags', () => {
  assert.deepEqual(statement('RecordingSubmit').Resource, queues);
  assert.deepEqual(statement('RecordingTaggedSubmit').Resource, [...queues, arn('batch', 'job/*')]);
  assert.deepEqual(statement('RecordingTaggedSubmit').Condition, { StringEquals: { 'aws:RequestTag/project': 'aerobeat' } });
  assert.deepEqual(statement('RecordingTerminate').Condition, { StringEquals: { 'aws:ResourceTag/project': 'aerobeat' } });
  assert.equal(statement('RecordingTerminate').Resource, arn('batch', 'job/*'));
  // Wildcard resource is needed only by the resource-unscopable read action.
  assert.deepEqual(statements().filter(s => s.Resource === '*').map(s => s.Action), [['batch:DescribeJobs', 'batch:ListJobs']]);
  assert.ok(statements().every(s => !/DescribeComputeEnvironments|DescribeClusters/.test(JSON.stringify(s.Action))));
  assert.ok(statements().every(s => !JSON.stringify(s.Action).includes('*')));
});

test('supported metadata reads and group-only schedule mutations/PassRole', () => {
  assert.deepEqual(statement('RecordingTaskFacts').Condition, { ArnEquals: { 'ecs:cluster': cluster } });
  assert.equal(statement('RecordingTaskFacts').Resource, arn('ecs', 'task/current-owned-batch-cluster/*'));
  assert.ok(statements().every(s => !JSON.stringify(s.Action).includes('logs:')));
  assert.deepEqual(statement('RecordingSchedules').Action, ['scheduler:CreateSchedule', 'scheduler:GetSchedule', 'scheduler:DeleteSchedule', 'scheduler:UpdateSchedule']);
  assert.equal(statement('RecordingSchedules').Resource, arn('scheduler', `schedule/${NAME}/*`));
  assert.deepEqual(statement('RecordingScheduleRoles').Resource, [out.DeadlineRoleArn, out.CleanupRoleArn]);
  assert.deepEqual(statement('RecordingScheduleRoles').Condition, { StringEquals: { 'iam:PassedToService': 'scheduler.amazonaws.com' } });
});

test('terminal events constrain source, account, region, queues, revisions; exact invoke source', () => {
  const r = rendered().Resources, pattern = r.RecordingBatchTerminalRule.Properties.EventPattern;
  assert.deepEqual(pattern, { source: ['aws.batch'], 'detail-type': ['Batch Job State Change'], account: [ACCOUNT], region: [REGION],
    detail: { status: ['SUCCEEDED', 'FAILED'], jobQueue: [out.AnalyzeQueue, out.FinalizeQueue], jobDefinition: [out.AnalyzeJobDefinition, out.FinalizeJobDefinition] } });
  const permission = r.RecordingBatchTerminalPermission.Properties;
  assert.deepEqual(permission, { Action: 'lambda:InvokeFunction', FunctionName: arn('lambda', 'function:aerobeat-api'),
    Principal: 'events.amazonaws.com', SourceAccount: ACCOUNT, SourceArn: arn('events', `rule/${NAME}-terminal`) });
  assert.deepEqual(r.RecordingBatchTerminalRule.Properties.Targets, [{ Id: 'RecordingApi', Arn: permission.FunctionName }]);
});

test('CSP delta preserves ALL existing directives/origins and is idempotent', () => {
  const current = "default-src 'self'; connect-src 'self' https://api.aerobeat-workouts.com https://api.beatsaver.com https://cdn.beatsaver.com; media-src 'self' blob: https://r2cdn.beatsaver.com; img-src 'self' data:; object-src 'none';";
  const result = recordingCsp(current);
  assert.equal(result, current.replace('; media-src', ` ${MEDIA_ORIGIN}; media-src`).replace('; img-src', ` ${MEDIA_ORIGIN}; img-src`));
  assert.equal(recordingCsp(result), result);
  assert.equal(result.split(MEDIA_ORIGIN).length - 1, 2);
  assert.throws(() => recordingCsp("connect-src 'self'"), /media-src/);
  assert.throws(() => recordingCsp("connect-src 'self'; connect-src blob:; media-src 'self'"), /exactly one/);
  assert.throws(() => recordingCsp("connect-src 'none'; media-src 'self'"), /'none'/);
});

test('env is an explicit merge delta, output validation refuses wrong account/revisions/cluster', () => {
  assert.equal(runtimeEnvironment(out).RECORDINGS_BUCKET, out.Bucket);
  assert.equal(runtimeEnvironment(out).BUCKET, undefined);
  assert.equal(Object.keys(runtimeEnvironment(out)).length, 9);
  assert.deepEqual(stackOutputs(Object.entries(out).map(([OutputKey, OutputValue]) => ({ OutputKey, OutputValue }))), out);
  for (const key of Object.keys(out)) assert.throws(() => stackOutputs({ ...out, [key]: 'unexpected' }), /Unexpected/);
  for (const invalid of ['', arn('ecs', 'cluster/*'), 'arn:aws:ecs:us-west-2:843645575621:cluster/other']) assert.throws(() => renderRuntime(baseline, out, invalid), /actual own-region/);
});

test('default/help/render are local-only with empty environment and nonexistent AWS command', () => {
  const dir = mkdtempSync(join(tmpdir(), 'recording-runtime-source-'));
  try {
    const t = join(dir, 'template.json'), o = join(dir, 'outputs.json');
    writeFileSync(t, JSON.stringify(baseline)); writeFileSync(o, JSON.stringify(out));
    const file = new URL('./production-runtime.mjs', import.meta.url).pathname;
    for (const args of [[], ['--help'], ['--render', '--template', t, '--outputs', o, '--ecs-cluster-arn', cluster]]) {
      const child = spawnSync(process.execPath, [file, ...args], { encoding: 'utf8', env: { AWS: '/must-not-run', PATH: '/nonexistent' } });
      assert.equal(child.status, 0, child.stderr);
      if (args[0] === '--render') assert.deepEqual(JSON.parse(child.stdout), rendered());
    }
    const source = readFileSync(new URL('./production-runtime.mjs', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /from ['"](?:@aws-sdk|node:child_process|node:https|node:http|node:net)/);
    assert.throws(() => main(['--apply']), /Unknown mode/);
    assert.throws(() => main(['--render', '--template', t, '--template', t]), /duplicate/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
