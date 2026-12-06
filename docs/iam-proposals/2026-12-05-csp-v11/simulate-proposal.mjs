// READ ONLY: the only AWS operation this program executes is simulate-custom-policy.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
const here = new URL('./', import.meta.url);
const doc = JSON.parse(await readFile(new URL('policy-v11-console.json', here), 'utf8'));
const base = JSON.parse(await readFile(new URL('policy-v10-live.json', here), 'utf8'));
function inputs(p) {
  const out = []; let part = [];
  for (const s of p.Statement) {
    if (JSON.stringify({Version:p.Version,Statement:[...part,s]}).length > 1900 && part.length) { out.push(JSON.stringify({Version:p.Version,Statement:part})); part=[]; }
    part.push(s);
  }
  if (part.length) out.push(JSON.stringify({Version:p.Version,Statement:part}));
  for(const value of out) assert.ok(value.length<=2000);
  assert.deepEqual(out.flatMap(v=>JSON.parse(v).Statement),p.Statement);
  return out;
}
const r1='arn:aws:cloudfront::843645575621:response-headers-policy/425690f8-3c0b-44cb-bd46-23736faaa4b5';
const r2='arn:aws:cloudfront::843645575621:response-headers-policy/601311d6-bcbf-4408-ae39-0a8db51e54b6';
const other='arn:aws:cloudfront::843645575621:response-headers-policy/00000000-0000-0000-0000-000000000000';
const admin='arn:aws:iam::843645575621:policy/aerobeat-agent-admin';
const cases=[
 ['policy-update',doc,['cloudfront:UpdateResponseHeadersPolicy'],[r1,r2,other],['allowed','allowed','explicitDeny']],
 ['other-mutations',doc,['cloudfront:UpdateDistribution','cloudfront:DeleteResponseHeadersPolicy'],['arn:aws:cloudfront::843645575621:distribution/EUNRELATEDTEST',r1,r2],['explicitDeny','implicitDeny','implicitDeny','implicitDeny','explicitDeny','explicitDeny']],
 ['self-edit',doc,['iam:CreatePolicyVersion','iam:DeletePolicyVersion','iam:SetDefaultPolicyVersion','iam:DeletePolicy'],[admin],Array(4).fill('explicitDeny')],
 ['reads',doc,['cloudfront:GetResponseHeadersPolicy','cloudfront:GetResponseHeadersPolicyConfig'],[r1,r2],Array(4).fill('allowed')],
 ['iam-read',doc,['iam:GetPolicy','iam:GetPolicyVersion'],[admin],Array(2).fill('allowed')],
 ['existing-create-v10',base,['cloudfront:CreateResponseHeadersPolicy'],['*'],['allowed']],
 ['existing-create-v11',doc,['cloudfront:CreateResponseHeadersPolicy'],['*'],['allowed']],
];
const summary=[];
for(const [name,p,actions,resources,expected] of cases) {
 const request={PolicyInputList:inputs(p),ActionNames:actions,ResourceArns:resources,ContextEntries:[{ContextKeyName:'aws:RequestedRegion',ContextKeyValues:['us-east-1'],ContextKeyType:'string'}]};
 const text=execFileSync('aws',['--profile','aerobeat','iam','simulate-custom-policy','--cli-input-json',JSON.stringify(request),'--output','json'],{encoding:'utf8',maxBuffer:4*1024*1024});
 await writeFile(new URL(`simulate-${name}.json`,here),text);
 const response=JSON.parse(text), rows=response.EvaluationResults.flatMap(r=>r.ResourceSpecificResults?.length ? r.ResourceSpecificResults.map(v=>({action:r.EvalActionName,resource:v.EvalResourceName,decision:v.EvalResourceDecision})):[{action:r.EvalActionName,resource:r.EvalResourceName,decision:r.EvalDecision}]);
 assert.deepEqual(rows.map(r=>r.decision),expected,`Unexpected ${name} result`);
 summary.push({name,results:rows}); console.log(name+': '+rows.map(r=>r.decision).join(', '));
}
await writeFile(new URL('simulation-summary.json',here),JSON.stringify(summary,null,2)+'\n');
