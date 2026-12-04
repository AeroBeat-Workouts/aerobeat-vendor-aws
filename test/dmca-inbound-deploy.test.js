import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('setup deployment grants Raw transport only and keeps exact sender/recipient guards', () => {
  const script = readFileSync(new URL('../ops/deploy-dmca-inbound.sh', import.meta.url), 'utf8');
  const match = script.match(/^POLICY="([\s\S]*?)"\n\$AWS iam put-role-policy/m);
  assert.ok(match, 'actual deployed inline policy must remain identifiable');
  const policy = JSON.parse(match[1].replace(/\\"/g, '"'));
  const sends = policy.Statement.filter(s => typeof s.Action === 'string' && s.Action.startsWith('ses:Send'));
  assert.equal(sends.length, 1);
  assert.equal(sends[0].Action, 'ses:SendRawEmail');
  assert.equal(sends[0].Condition.StringEquals['ses:FromAddress'], 'notifications@aerobeat-workouts.com');
  assert.deepEqual(sends[0].Condition['ForAllValues:StringEquals']['ses:Recipients'], ['gambitgamesllc@gmail.com']);
  assert.equal(sends[0].Condition.Null['ses:Recipients'], 'false');
});
