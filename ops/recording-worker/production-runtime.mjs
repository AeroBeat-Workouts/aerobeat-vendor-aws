#!/usr/bin/env node
// Offline source transform only. No SDK, credential provider or child process.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const ACCOUNT = '843645575621';
export const REGION = 'us-east-1';
export const NAME = 'aerobeat-recording-analysis';
export const MEDIA_ORIGIN = `https://aerobeat-recordings-${ACCOUNT}.s3.${REGION}.amazonaws.com`;
const arn = (service, resource) => `arn:aws:${service}:${REGION}:${ACCOUNT}:${resource}`;
const allow = (Sid, Action, Resource, Condition) => ({ Sid, Effect: 'Allow', Action, Resource, ...(Condition ? { Condition } : {}) });
const projectRequest = { StringEquals: { 'aws:RequestTag/project': 'aerobeat' } };

export function stackOutputs(input) {
  const rows = input?.Stacks?.[0]?.Outputs ?? input;
  const out = Array.isArray(rows) ? Object.fromEntries(rows.map(r => [r.OutputKey, r.OutputValue])) : rows;
  const expected = {
    Bucket: `aerobeat-recordings-${ACCOUNT}`,
    AnalyzeQueue: arn('batch', `job-queue/${NAME}`),
    AnalyzeJobDefinition: arn('batch', `job-definition/${NAME}:1`),
    FinalizeQueue: arn('batch', 'job-queue/aerobeat-recording-finalize'),
    FinalizeJobDefinition: arn('batch', 'job-definition/aerobeat-recording-finalize:1'),
    ScheduleGroup: NAME,
    DeadlineRoleArn: `arn:aws:iam::${ACCOUNT}:role/${NAME}-deadline`,
    CleanupRoleArn: `arn:aws:iam::${ACCOUNT}:role/${NAME}-cleanup`,
    TaskRole: `arn:aws:iam::${ACCOUNT}:role/${NAME}-task`,
    ExecutionRole: `arn:aws:iam::${ACCOUNT}:role/${NAME}-execution`,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (out?.[key] !== value) throw new Error(`Unexpected current stack output: ${key}`);
  }
  return out;
}

export function runtimeEnvironment(outputs) {
  const o = stackOutputs(outputs);
  return {
    RECORDINGS_BUCKET: o.Bucket,
    RECORDINGS_ANALYZE_QUEUE_ARN: o.AnalyzeQueue,
    RECORDINGS_ANALYZE_JOB_DEFINITION_ARN: o.AnalyzeJobDefinition,
    RECORDINGS_FINALIZE_QUEUE_ARN: o.FinalizeQueue,
    RECORDINGS_FINALIZE_JOB_DEFINITION_ARN: o.FinalizeJobDefinition,
    RECORDINGS_SCHEDULE_GROUP: o.ScheduleGroup,
    RECORDINGS_DEADLINE_ROLE_ARN: o.DeadlineRoleArn,
    RECORDINGS_CLEANUP_ROLE_ARN: o.CleanupRoleArn,
    RECORDINGS_STATE_PREFIX: 'workout-recording-state/',
  };
}

export function renderRuntime(template, outputs, ecsClusterArn) {
  const o = stackOutputs(outputs);
  const clusterPrefix = arn('ecs', 'cluster/');
  if (typeof ecsClusterArn !== 'string' || !ecsClusterArn.startsWith(clusterPrefix) ||
      !/^[A-Za-z0-9_-]+$/.test(ecsClusterArn.slice(clusterPrefix.length))) {
    throw new Error('Require actual own-region ECS cluster ARN from current Batch compute environment');
  }
  if (!template?.Resources || Array.isArray(template.Resources)) throw new Error('Require current JSON CloudFormation template');
  const queueDefinitions = [o.AnalyzeQueue, o.AnalyzeJobDefinition, o.FinalizeQueue, o.FinalizeJobDefinition];
  const lambdaArn = arn('lambda', 'function:aerobeat-api');
  const ruleArn = arn('events', `rule/${NAME}-terminal`);
  const additions = {
    RecordingApiRuntimePolicy: {
      Type: 'AWS::IAM::Policy',
      Properties: {
        PolicyName: 'aerobeat-recording-production-runtime',
        Roles: ['aerobeat-api'],
        PolicyDocument: { Version: '2012-10-17', Statement: [
          allow('RecordingList', 's3:ListBucket', `arn:aws:s3:::${o.Bucket}`, {
            StringLike: { 's3:prefix': ['workout-recordings/*', 'workout-recording-state/*'] },
          }),
          allow('RecordingObjects', ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
            [`arn:aws:s3:::${o.Bucket}/workout-recordings/*`, `arn:aws:s3:::${o.Bucket}/workout-recording-state/*`]),
          // Same resource-specific tagged-submit authorization as actual417 cleanup.
          allow('RecordingSubmit', 'batch:SubmitJob', queueDefinitions),
          allow('RecordingTaggedSubmit', ['batch:SubmitJob', 'batch:TagResource'],
            [...queueDefinitions, arn('batch', 'job/*')], projectRequest),
          allow('RecordingTerminate', 'batch:TerminateJob', arn('batch', 'job/*'), {
            StringEquals: { 'aws:ResourceTag/project': 'aerobeat' },
          }),
          // Neither read supports resource-level IAM authorization. ListJobs is
          // one exact-name/own-queue recovery read after an uncertain SubmitJob,
          // never a generic poller or permission to resubmit. Validate actual facts.
          allow('RecordingJobFacts', ['batch:DescribeJobs', 'batch:ListJobs'], '*'),
          allow('RecordingTaskFacts', 'ecs:DescribeTasks',
            arn('ecs', `task/${ecsClusterArn.slice(clusterPrefix.length)}/*`), {
              ArnEquals: { 'ecs:cluster': ecsClusterArn },
            }),
          allow('RecordingSchedules', ['scheduler:CreateSchedule', 'scheduler:GetSchedule',
            'scheduler:DeleteSchedule', 'scheduler:UpdateSchedule'], arn('scheduler', `schedule/${o.ScheduleGroup}/*`)),
          allow('RecordingScheduleRoles', 'iam:PassRole', [o.DeadlineRoleArn, o.CleanupRoleArn], {
            StringEquals: { 'iam:PassedToService': 'scheduler.amazonaws.com' },
          }),
        ] },
      },
    },
    RecordingBatchTerminalRule: {
      Type: 'AWS::Events::Rule',
      Properties: {
        Name: `${NAME}-terminal`,
        Description: 'Own recording Batch terminal facts to existing API runtime',
        State: 'ENABLED',
        EventPattern: {
          source: ['aws.batch'], 'detail-type': ['Batch Job State Change'],
          account: [ACCOUNT], region: [REGION],
          detail: { status: ['SUCCEEDED', 'FAILED'], jobQueue: [o.AnalyzeQueue, o.FinalizeQueue],
            jobDefinition: [o.AnalyzeJobDefinition, o.FinalizeJobDefinition] },
        },
        Targets: [{ Id: 'RecordingApi', Arn: lambdaArn }],
      },
    },
    RecordingBatchTerminalPermission: {
      Type: 'AWS::Lambda::Permission',
      Properties: { Action: 'lambda:InvokeFunction', FunctionName: lambdaArn,
        Principal: 'events.amazonaws.com', SourceAccount: ACCOUNT, SourceArn: ruleArn },
    },
  };
  // This is an additive transform, never a fresh stack renderer. A conflicting
  // logical ID must be reviewed instead of overwriting an operator's resource.
  const result = structuredClone(template);
  for (const [id, resource] of Object.entries(additions)) {
    if (Object.hasOwn(result.Resources, id) && JSON.stringify(result.Resources[id]) !== JSON.stringify(resource)) {
      throw new Error(`Existing resource differs: ${id}`);
    }
    result.Resources[id] = resource;
  }
  return result;
}

export function recordingCsp(current) {
  if (typeof current !== 'string' || !current.trim()) throw new Error('Require current CSP string');
  // Keep all directive text, whitespace and origins, including BeatSaver CDNs.
  // Missing or duplicate target directives require explicit parent review.
  const parts = current.split(';');
  for (const directive of ['connect-src', 'media-src']) {
    const indices = parts.map((s, i) => s.trim().split(/\s+/)[0] === directive ? i : -1).filter(i => i >= 0);
    if (indices.length !== 1) throw new Error(`Require exactly one ${directive} directive`);
    const i = indices[0];
    const tokens = parts[i].trim().split(/\s+/);
    if (tokens.includes("'none'")) throw new Error(`Review ${directive} 'none' before adding origin`);
    if (!tokens.includes(MEDIA_ORIGIN)) parts[i] = parts[i].replace(/\s*$/, tail => ` ${MEDIA_ORIGIN}${tail}`);
  }
  return parts.join(';');
}

const HELP = `Offline only; no credentials/network or AWS mutation.\nUsage:\n  node ops/recording-worker/production-runtime.mjs --help\n  node ops/recording-worker/production-runtime.mjs --render --template CURRENT.json --outputs OUTPUTS.json --ecs-cluster-arn ACTUAL_ARN\n  node ops/recording-worker/production-runtime.mjs --env --outputs OUTPUTS.json\n  node ops/recording-worker/production-runtime.mjs --csp CURRENT-CSP.txt\nRender prints the additive CURRENT template; env prints a merge delta (not a full Lambda config).\nCSP prints only the preserving private-origin delta. No apply mode exists.\n`;
export function main(args) {
  if (!args.length || (args.length === 1 && ['--help', '-h'].includes(args[0]))) return HELP;
  const [mode, ...rest] = args;
  const json = path => JSON.parse(readFileSync(path, 'utf8'));
  if (mode === '--csp' && rest.length === 1) return recordingCsp(readFileSync(rest[0], 'utf8'));
  const allowed = mode === '--render' ? ['--template', '--outputs', '--ecs-cluster-arn'] : mode === '--env' ? ['--outputs'] : [];
  if (!allowed.length) throw new Error('Unknown mode; use --help');
  const options = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (!allowed.includes(rest[i]) || !rest[i + 1] || rest[i + 1].startsWith('--') || Object.hasOwn(options, rest[i])) throw new Error('Unknown, duplicate or missing option');
    options[rest[i]] = rest[i + 1];
  }
  if (allowed.some(k => !options[k])) throw new Error('Missing required option');
  const outputs = json(options['--outputs']);
  return JSON.stringify(mode === '--env' ? runtimeEnvironment(outputs) :
    renderRuntime(json(options['--template']), outputs, options['--ecs-cluster-arn']), null, 2) + '\n';
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { process.stdout.write(main(process.argv.slice(2))); }
  catch (error) { console.error(error.message); process.exitCode = 2; }
}
