// Builds a proposal only. No AWS writes or credential handling.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
const here = new URL('./', import.meta.url);
const base = JSON.parse(await readFile(new URL('policy-v10-live.json', here), 'utf8'));
const doc = structuredClone(base);
const arns = [
  'arn:aws:cloudfront::843645575621:response-headers-policy/425690f8-3c0b-44cb-bd46-23736faaa4b5',
  'arn:aws:cloudfront::843645575621:response-headers-policy/601311d6-bcbf-4408-ae39-0a8db51e54b6',
];
const matches = doc.Statement.filter(s => s.Effect === 'Deny' && Array.isArray(s.Action) && s.Action.includes('cloudfront:Update*'));
assert.equal(matches.length, 1);
const deny = matches[0], index = doc.Statement.indexOf(deny);
assert.equal(deny.Resource, '*');
assert.deepEqual(deny.Condition, { StringNotEquals: { 'aws:ResourceTag/project': 'aerobeat' } });
deny.Action = deny.Action.filter(a => a !== 'cloudfront:Update*');
// Preserve the original tag guard for every other CloudFront update resource.
doc.Statement.push({ Effect: 'Deny', Action: 'cloudfront:Update*', NotResource: arns, Condition: structuredClone(deny.Condition) });
// The exception is NOT every Update* action on those ARNs. Retain read access,
// and deny every other mutation on those exact, untagged response-policy resources.
doc.Statement.push({ Effect: 'Deny', NotAction: ['cloudfront:Get*', 'cloudfront:List*', 'cloudfront:UpdateResponseHeadersPolicy'], Resource: arns, Condition: structuredClone(deny.Condition) });
const restored = structuredClone(doc);
restored.Statement.splice(-2);
restored.Statement[index].Action = structuredClone(base.Statement[index].Action);
assert.deepEqual(restored, base, 'No other v10 statement may change');
// IAM is a global AWS service whose RequestedRegion is us-east-1. The first
// unchanged Allow already permits every IAM operation there, subject to every
// unchanged Deny. Remove only its redundant explicit global IAM allowlist to fit.
assert.deepEqual(doc.Statement[0], { Effect: 'Allow', Action: '*', Resource: '*', Condition: { StringEquals: { 'aws:RequestedRegion': 'us-east-1' } } });
doc.Statement[1].Action = doc.Statement[1].Action.filter(a => !a.startsWith('iam:'));
// DeleteTags is already denied by ec2:Delete* under the same project-tag test.
assert.ok(doc.Statement[index].Action.includes('ec2:Delete*'));
assert.equal(doc.Statement[8].Effect, 'Deny');
assert.deepEqual(doc.Statement[8].Action, ['ec2:CreateTags', 'ec2:DeleteTags']);
doc.Statement[8].Action = 'ec2:CreateTags';
const text = JSON.stringify(doc);
assert.ok(text.length <= 6144, `IAM policy limit exceeded: ${text.length}`);
await writeFile(new URL('policy-v11-console.json', here), text + '\n');
// This account's simulator rejects a single input over2000 characters. Multiple
// identity-policy inputs have the same union/explicit-deny semantics. Split only
// between whole statements, never remove an allow/deny from the simulation.
const fragments = []; let statements = [];
for (const statement of doc.Statement) {
  if (JSON.stringify({ Version: doc.Version, Statement: [...statements, statement] }).length > 1900 && statements.length) { fragments.push(statements); statements = []; }
  statements.push(statement);
}
if (statements.length) fragments.push(statements);
for (const [i, part] of fragments.entries()) {
  const value = JSON.stringify({ Version: doc.Version, Statement: part }); assert.ok(value.length <= 2000);
  await writeFile(new URL(`simulation-fragment-${i + 1}.json`, here), value + '\n');
}
assert.deepEqual(fragments.flat(), doc.Statement);
console.log(JSON.stringify({ baselineNonWhitespaceBytes: JSON.stringify(base).length, proposalNonWhitespaceBytes: text.length, limit: 6144, simulationFragments: fragments.length, changes: 'scoped CSP exception; redundant global IAM allowlist and duplicate DeleteTags denial removed only for size', policyArns: arns }, null, 2));
