#!/usr/bin/env bash
# SOURCE helper: no AWS call without explicit --provision. Never submits work.
set -euo pipefail
usage() {
  printf '%s\n' 'Usage: bash ops/deploy-recording-analysis.sh --help' \
    '       bash ops/deploy-recording-analysis.sh --render|--provision [required options]' \
    '  --account 12_DIGITS --bucket aerobeat-recordings-ACCOUNT' \
    '  --image ACCOUNT.dkr.ecr.us-east-1.amazonaws.com/aerobeat-recording-analysis@sha256:DIGEST' \
    '  --job-timeout-seconds N --analysis-timeout-ms N --finalize-timeout-seconds N' \
    '  --budget-email EXISTING_REGISTERED_BUSINESS_CONTACT' \
    'The image URI names an EXISTING tagged immutable repository; parent bootstraps' \
    'that repo and pushes the final measured adaptive image before provisioning.' \
    'Budget email must be the existing account registered business contact.' \
    'Render is offline. Provision uses existing agent identity/boundary, default VPC' \
    'public subnets, and Batch service-linked role (parent may create if authorized).' \
    'Timeouts have no default: use the complete adaptive benchmark and priced budget.' \
    'Neither mode pushes an image, submits a job, enables an API, or creates dispatch.'
}
case "${1:-}" in ''|--help|-h) usage; exit 0;; --render|--provision) mode=$1; shift;; *) usage >&2; exit 2;; esac
# Validate all inputs and construct JSON before touching credentials/network.
work=$(mktemp -d); trap 'rm -rf -- "$work"' EXIT
node --input-type=module - "$@" > "$work/template.json" <<'NODE'
const args = process.argv.slice(2), v = {};
const fail = m => { console.error(m); process.exit(2); };
const flags = new Set(['--account','--bucket','--image','--job-timeout-seconds','--analysis-timeout-ms','--finalize-timeout-seconds','--budget-email']);
for (let i=0;i<args.length;i++) {
  const k=args[i];
  if (Object.hasOwn(v,k)) fail('Duplicate option: '+k);
  if(flags.has(k) && args[i+1] && !args[i+1].startsWith('--')) v[k]=args[++i];
  else fail('Unknown or missing option: '+k);
}
for(const k of flags) if(!v[k]) fail('Required option: '+k);
const account=v['--account'], bucket=v['--bucket'], image=v['--image'];
if(!/^\d{12}$/.test(account)) fail('Invalid account');
if(bucket!==`aerobeat-recordings-${account}`) fail('Bucket must be the exact dedicated account-scoped project name');
if(!new RegExp(`^${account}\\.dkr\\.ecr\\.us-east-1\\.amazonaws\\.com/aerobeat-recording-analysis@sha256:[a-f0-9]{64}$`).test(image)) fail('Require immutable image in the dedicated own-account ECR repository');
const integer=(k,min,max)=>{ if(!/^[1-9]\d*$/.test(v[k])) fail('Invalid integer '+k); const n=Number(v[k]); if(!Number.isSafeInteger(n)||n<min||n>max) fail('Out of bounds '+k); return n; };
const timeout=integer('--job-timeout-seconds',60,86400), analyzer=integer('--analysis-timeout-ms',1,2147483647);
const finalizeTimeout=integer('--finalize-timeout-seconds',60,86400);
if(analyzer>=timeout*1000) fail('Analyzer timeout must be below total job timeout, leaving measured startup/assembly allowance');
if(!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(v['--budget-email'])) fail('Invalid budget notification email');
const name='aerobeat-recording-analysis', region='us-east-1';
const arn=(service,resource)=>`arn:aws:${service}:${region}:${account}:${resource}`;
const tags=[{Key:'project',Value:'aerobeat'},{Key:'component',Value:'recording-analysis'}];
const ref=Ref=>({Ref}), att=(r,k)=>({'Fn::GetAtt':[r,k]});
const policy=Statement=>({Version:'2012-10-17',Statement});
const allow=(Action,Resource)=>({Effect:'Allow',Action,Resource});
const role=(suffix,statements)=>({Type:'AWS::IAM::Role',Properties:{RoleName:`${name}-${suffix}`,PermissionsBoundary:`arn:aws:iam::${account}:policy/aerobeat-agent-admin`,AssumeRolePolicyDocument:policy([{Effect:'Allow',Principal:{Service:'ecs-tasks.amazonaws.com'},Action:'sts:AssumeRole',Condition:{StringEquals:{'aws:SourceAccount':account},ArnLike:{'aws:SourceArn':arn('ecs','*')}}}]),Policies:[{PolicyName:`${name}-${suffix}`,PolicyDocument:policy(statements)}],Tags:tags}});
const R={
  MediaBucket:{Type:'AWS::S3::Bucket',DeletionPolicy:'Retain',UpdateReplacePolicy:'Retain',Properties:{BucketName:bucket,OwnershipControls:{Rules:[{ObjectOwnership:'BucketOwnerEnforced'}]},PublicAccessBlockConfiguration:{BlockPublicAcls:true,IgnorePublicAcls:true,BlockPublicPolicy:true,RestrictPublicBuckets:true},BucketEncryption:{ServerSideEncryptionConfiguration:[{ServerSideEncryptionByDefault:{SSEAlgorithm:'AES256'}}]},CorsConfiguration:{CorsRules:[{AllowedOrigins:['https://aerobeat-workouts.com','https://www.aerobeat-workouts.com','http://localhost:5173'],AllowedMethods:['GET','PUT'],AllowedHeaders:['content-type','if-match','if-none-match'],ExposedHeaders:['ETag'],MaxAge:3600}]},Tags:tags}},
  MediaTLS:{Type:'AWS::S3::BucketPolicy',Properties:{Bucket:ref('MediaBucket'),PolicyDocument:policy([{Effect:'Deny',Principal:'*',Action:'s3:*',Resource:[`arn:aws:s3:::${bucket}`,`arn:aws:s3:::${bucket}/*`],Condition:{Bool:{'aws:SecureTransport':'false'}}}])}},
  Logs:{Type:'AWS::Logs::LogGroup',DeletionPolicy:'Retain',UpdateReplacePolicy:'Retain',Properties:{LogGroupName:`/aws/batch/${name}`,RetentionInDays:14,Tags:tags}},
  WorkerRole:role('task',[allow('s3:ListBucket',`arn:aws:s3:::${bucket}`),allow(['s3:GetObject','s3:PutObject','s3:DeleteObject'],[`arn:aws:s3:::${bucket}/workout-recordings/*`,`arn:aws:s3:::${bucket}/workout-recording-state/*`])]),
  ExecutionRole:role('execution',[allow('ecr:GetAuthorizationToken','*'),allow(['ecr:BatchCheckLayerAvailability','ecr:GetDownloadUrlForLayer','ecr:BatchGetImage'],arn('ecr',`repository/${name}`)),allow(['logs:CreateLogStream','logs:PutLogEvents'],arn('logs',`log-group:/aws/batch/${name}:*`))]),
  Network:{Type:'AWS::EC2::SecurityGroup',Properties:{GroupName:name,GroupDescription:'One-shot recording CPU task; no ingress; outbound TLS only',VpcId:ref('VpcId'),SecurityGroupIngress:[],SecurityGroupEgress:[{IpProtocol:'tcp',FromPort:443,ToPort:443,CidrIp:'0.0.0.0/0',Description:'S3, ECR and logs over TLS'}],Tags:tags}},
  Compute:{Type:'AWS::Batch::ComputeEnvironment',Properties:{ComputeEnvironmentName:name,Type:'MANAGED',State:'ENABLED',ServiceRole:`arn:aws:iam::${account}:role/aws-service-role/batch.amazonaws.com/AWSServiceRoleForBatch`,ComputeResources:{Type:'FARGATE',MaxvCpus:3,Subnets:ref('SubnetIds'),SecurityGroupIds:[att('Network','GroupId')]},Tags:{project:'aerobeat',component:'recording-analysis'}}},
  Queue:{Type:'AWS::Batch::JobQueue',Properties:{JobQueueName:name,State:'ENABLED',Priority:1,ComputeEnvironmentOrder:[{Order:1,ComputeEnvironment:ref('Compute')}],Tags:{project:'aerobeat',component:'recording-analysis'}}},
  Job:{Type:'AWS::Batch::JobDefinition',Properties:{JobDefinitionName:name,Type:'container',PlatformCapabilities:['FARGATE'],RetryStrategy:{Attempts:1},Timeout:{AttemptDurationSeconds:timeout},PropagateTags:true,Tags:{project:'aerobeat',component:'recording-analysis'},ContainerProperties:{Image:image,ExecutionRoleArn:att('ExecutionRole','Arn'),JobRoleArn:att('WorkerRole','Arn'),ResourceRequirements:[{Type:'VCPU',Value:'2'},{Type:'MEMORY',Value:'4096'}],RuntimePlatform:{CpuArchitecture:'X86_64',OperatingSystemFamily:'LINUX'},FargatePlatformConfiguration:{PlatformVersion:'1.4.0'},NetworkConfiguration:{AssignPublicIp:'ENABLED'},Environment:[{Name:'BUCKET',Value:bucket},{Name:'AWS_REGION',Value:region},{Name:'AEROBEAT_RECORDING_ANALYSIS_TIMEOUT_MS',Value:String(analyzer)}],Command:['/bin/sh','-c','test -n "$AEROBEAT_RECORDING_MANIFEST" && printf \'%s\' "$AEROBEAT_RECORDING_MANIFEST" | node /app/aerobeat-vendor-aws/src/recording-worker.js'],LogConfiguration:{LogDriver:'awslogs',Options:{'awslogs-group':ref('Logs'),'awslogs-region':region,'awslogs-stream-prefix':'worker'}}}}},
  ComputeBudget:{Type:'AWS::Budgets::Budget',Properties:{Budget:{BudgetName:name,BudgetType:'COST',TimeUnit:'MONTHLY',BudgetLimit:{Amount:10,Unit:'USD'},CostTypes:{IncludeCredit:false,IncludeRefund:false,IncludeTax:false,IncludeSupport:false,IncludeSubscription:false,UseAmortized:false,UseBlended:false},CostFilters:{Service:['Amazon Elastic Container Service'],UsageType:['USE1-Fargate-vCPU-Hours:perCPU','USE1-Fargate-GB-Hours'],TagKeyValue:['user:cost_scope$recording-analysis']}},NotificationsWithSubscribers:[{Notification:{NotificationType:'ACTUAL',ComparisonOperator:'GREATER_THAN',Threshold:80,ThresholdType:'PERCENTAGE'},Subscribers:[{SubscriptionType:'EMAIL',Address:v['--budget-email']}]},{Notification:{NotificationType:'FORECASTED',ComparisonOperator:'GREATER_THAN',Threshold:100,ThresholdType:'PERCENTAGE'},Subscribers:[{SubscriptionType:'EMAIL',Address:v['--budget-email']}]}]}}
};
// Root ruling: model analysis may pause at its cap; playable-video finalization and
// cleanup remain available outside that budget. Same final image, distinct queues
// and cost scopes. 2+1 fits; two model jobs (2+2) cannot fit the shared max3.
R.Job.Properties.Tags.cost_scope='recording-analysis';
R.Queue.Properties.Tags.cost_scope='recording-analysis';
R.FinalizeQueue=structuredClone(R.Queue);
R.FinalizeQueue.Properties.JobQueueName='aerobeat-recording-finalize';
R.FinalizeQueue.Properties.Priority=100;
R.FinalizeQueue.Properties.Tags.cost_scope='recording-finalize';
R.FinalizeJob=structuredClone(R.Job);
R.FinalizeJob.Properties.JobDefinitionName='aerobeat-recording-finalize';
R.FinalizeJob.Properties.Timeout.AttemptDurationSeconds=finalizeTimeout;
R.FinalizeJob.Properties.Tags.cost_scope='recording-finalize';
R.FinalizeJob.Properties.ContainerProperties.ResourceRequirements=[{Type:'VCPU',Value:'1'},{Type:'MEMORY',Value:'2048'}];
R.FinalizeJob.Properties.ContainerProperties.Environment=R.FinalizeJob.Properties.ContainerProperties.Environment.filter(e=>e.Name!=='AEROBEAT_RECORDING_ANALYSIS_TIMEOUT_MS');
// Only the group and narrowly bounded Scheduler target roles are provisioned.
// The opt-in runtime creates/deletes individual one-time schedules, never here.
R.ScheduleGroup={Type:'AWS::Scheduler::ScheduleGroup',Properties:{Name:name,Tags:tags}};
R.DeadlineRole=role('deadline',[{...allow('batch:TerminateJob',arn('batch','job/*')),Condition:{StringEquals:{'aws:ResourceTag/project':'aerobeat'}}}]);
R.CleanupRole=role('cleanup',[
  allow('batch:SubmitJob',[ref('FinalizeQueue'),ref('FinalizeJob')]),
  {...allow(['batch:SubmitJob','batch:TagResource'],[ref('FinalizeQueue'),ref('FinalizeJob'),arn('batch','job/*')]),Condition:{StringEquals:{'aws:RequestTag/project':'aerobeat'}}},
]);
for(const id of ['DeadlineRole','CleanupRole']) {
  R[id].Properties.AssumeRolePolicyDocument=policy([{Effect:'Allow',Principal:{Service:'scheduler.amazonaws.com'},Action:'sts:AssumeRole',Condition:{StringEquals:{'aws:SourceAccount':account},ArnEquals:{'aws:SourceArn':att('ScheduleGroup','Arn')}}}]);
}
console.log(JSON.stringify({AWSTemplateFormatVersion:'2010-09-09',Description:'Provision only: private AeroBeat recording CPU runtime; no dispatch or monthly admission',Parameters:{VpcId:{Type:'AWS::EC2::VPC::Id'},SubnetIds:{Type:'List<AWS::EC2::Subnet::Id>'}},Resources:R,Outputs:{Bucket:{Value:ref('MediaBucket')},MediaOrigin:{Value:`https://${bucket}.s3.${region}.amazonaws.com`},AnalyzeQueue:{Value:ref('Queue')},AnalyzeJobDefinition:{Value:ref('Job')},FinalizeQueue:{Value:ref('FinalizeQueue')},FinalizeJobDefinition:{Value:ref('FinalizeJob')},TaskRole:{Value:att('WorkerRole','Arn')},ExecutionRole:{Value:att('ExecutionRole','Arn')},ScheduleGroup:{Value:ref('ScheduleGroup')},DeadlineRoleArn:{Value:att('DeadlineRole','Arn')},CleanupRoleArn:{Value:att('CleanupRole','Arn')}}},null,2));
NODE
if [[ "$mode" == --render ]]; then cat "$work/template.json"; exit 0; fi

# Only this explicit branch invokes AWS. No profile/role override or alternate identity.
export AWS_REGION=us-east-1 AWS_DEFAULT_REGION=us-east-1 AWS_PAGER=""
AWS="${AWS:-aws}"
name=aerobeat-recording-analysis
account=$(node -e 'const t=require(process.argv[1]); console.log(t.Resources.WorkerRole.Properties.PermissionsBoundary.split(":")[4])' "$work/template.json")
actual=$($AWS sts get-caller-identity --query Account --output text)
[[ "$actual" == "$account" ]] || { echo 'Wrong AWS account; no provisioning attempted.' >&2; exit 1; }
# Never create/alter the agent boundary. Parent may inspect/create the Batch
# service-linked role through its actual authorized APIs before running this helper.
$AWS iam get-policy --policy-arn "arn:aws:iam::$account:policy/aerobeat-agent-admin" >/dev/null
$AWS iam get-role --role-name AWSServiceRoleForBatch >/dev/null

# Refuse a same-name foreign stack. CloudFormation itself refuses to adopt named
# resources outside this stack; never import, delete, or retag such resources.
if stack=$($AWS cloudformation describe-stacks --stack-name "$name" --output json 2>"$work/error"); then
  printf '%s' "$stack" | node --input-type=module -e '
    let s=""; for await(const c of process.stdin)s+=c;
    const t=Object.fromEntries(JSON.parse(s).Stacks[0].Tags.map(x=>[x.Key,x.Value]));
    if(t.project!=="aerobeat"||t.component!=="recording-analysis")process.exit(1);
  ' || { echo 'Foreign stack tags: refusing update.' >&2; exit 1; }
else
  if ! node -e 'const s=require("fs").readFileSync(process.argv[1],"utf8");process.exit(s.includes("ValidationError")&&s.includes("does not exist")?0:1)' "$work/error"; then cat "$work/error" >&2; exit 1; fi
fi
# --image refers to an EXISTING image/repository, not a resource of this stack.
# Parent bootstraps the exact tagged immutable repo, then pushes the measured final
# image before this step. Never register a job definition with a dummy/old image.
repo=$($AWS ecr describe-repositories --repository-names "$name" --output json)
repoarn=$(printf '%s' "$repo" | node --input-type=module -e 'let s="";for await(const c of process.stdin)s+=c;const r=JSON.parse(s).repositories[0];if(r.imageTagMutability!=="IMMUTABLE")process.exit(1);console.log(r.repositoryArn)')
$AWS ecr list-tags-for-resource --resource-arn "$repoarn" --output json | node --input-type=module -e 'let s="";for await(const c of process.stdin)s+=c;const t=Object.fromEntries(JSON.parse(s).tags.map(x=>[x.Key,x.Value]));if(t.project!=="aerobeat"||t.component!=="recording-analysis")process.exit(1);'
digest=$(node -e 'console.log(require(process.argv[1]).Resources.Job.Properties.ContainerProperties.Image.split("@")[1])' "$work/template.json")
$AWS ecr describe-images --repository-name "$name" --image-ids "imageDigest=$digest" >/dev/null
vpc=$($AWS ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId' --output text)
[[ "$vpc" =~ ^vpc-[a-f0-9]+$ ]] || { echo 'Existing default VPC required; no VPC/NAT provisioned.' >&2; exit 1; }
# Default public subnets only, with their default route verified before deployment.
$AWS ec2 describe-subnets --filters "Name=vpc-id,Values=$vpc" Name=default-for-az,Values=true --output json > "$work/subnets.json"
subnets=$(node -e 'const a=require(process.argv[1]).Subnets;if(!a.length||a.some(s=>!s.MapPublicIpOnLaunch))process.exit(1);console.log(a.map(s=>s.SubnetId).join(","))' "$work/subnets.json")
$AWS ec2 describe-route-tables --filters "Name=vpc-id,Values=$vpc" --output json > "$work/routes.json"
node - "$work/subnets.json" "$work/routes.json" <<'NODE'
const fs=require('fs'), sub=JSON.parse(fs.readFileSync(process.argv[2])).Subnets, tables=JSON.parse(fs.readFileSync(process.argv[3])).RouteTables;
for(const s of sub){const t=tables.find(t=>t.Associations.some(a=>a.SubnetId===s.SubnetId))??tables.find(t=>t.Associations.some(a=>a.Main));if(!t?.Routes.some(r=>r.DestinationCidrBlock==='0.0.0.0/0'&&r.State==='active'&&r.GatewayId?.startsWith('igw-')))throw Error('Default subnet lacks active Internet Gateway route');}
NODE
$AWS cloudformation deploy --stack-name "$name" --template-file "$work/template.json" \
  --capabilities CAPABILITY_NAMED_IAM --parameter-overrides "VpcId=$vpc" "SubnetIds=$subnets" \
  --tags project=aerobeat component=recording-analysis --no-fail-on-empty-changeset
$AWS cloudformation describe-stacks --stack-name "$name" --query 'Stacks[0].Outputs' --output json
printf '%s\n' 'Provisioned only. No job submitted; no image pushed; no API/dispatch activated.' \
  'Parent must verify final digest, VALID compute environment, budget tag activation/pricing,' \
  'analysis-only admission/accounting and retained nonmodel cleanup scheduling.' \
  'Finalize/cleanup bypass the analysis cap; publish playable video even when analysis pauses.'
