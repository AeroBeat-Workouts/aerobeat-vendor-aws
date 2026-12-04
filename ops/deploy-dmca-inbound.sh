#!/usr/bin/env bash
# SOURCE ONLY until an owner approves deployment. --build-only uses no AWS or credentials.
# Operator: DMCA_INBOUND_SETUP_RELAY=on|off bash ops/deploy-dmca-inbound.sh [--provision-dns]
# Default is off. Rerun with off immediately after the human confirms setup.
set -euo pipefail
cd "$(dirname "$0")/.."
export AWS_REGION=us-east-1 AWS_DEFAULT_REGION=us-east-1 AWS_PAGER=""
AWS="${AWS:-aws}"
NAME=aerobeat-dmca-inbound
DOMAIN=dmca-inbound.aerobeat-workouts.com
CONFIG=aerobeat-notifications
SETUP="${DMCA_INBOUND_SETUP_RELAY:-off}"
DNS=off
case "${1:-}" in
  ''|--build-only) ;;
  --provision-dns) DNS=on ;;
  *) echo 'Usage: bash ops/deploy-dmca-inbound.sh [--build-only|--provision-dns]' >&2; exit 2 ;;
esac
[ "$#" -le 1 ] || { echo 'Too many arguments' >&2; exit 2; }
case "$SETUP" in on|off) ;; *) echo 'DMCA_INBOUND_SETUP_RELAY must be on or off' >&2; exit 2 ;; esac
mkdir -p dist/dmca-inbound
./node_modules/.bin/esbuild src/dmca-inbound.js --bundle --platform=node --target=node22 --format=esm \
  --outfile=dist/dmca-inbound/index.mjs \
  --banner:js="import{createRequire as __cr}from'module';const require=__cr(import.meta.url);" --log-level=warning
node --check dist/dmca-inbound/index.mjs
(cd dist/dmca-inbound && rm -f ../dmca-inbound.zip && zip -qX ../dmca-inbound.zip index.mjs)
if [ "${1:-}" = --build-only ]; then exit 0; fi

# Only owner runtime credentials are used beyond this point. No sends/test mail.
ACCT="$($AWS sts get-caller-identity --query Account --output text)"
[[ "$ACCT" =~ ^[0-9]{12}$ ]] || { echo 'Invalid AWS account' >&2; exit 1; }
BOUNDARY="arn:aws:iam::$ACCT:policy/aerobeat-agent-admin"
ROLE_ARN="arn:aws:iam::$ACCT:role/$NAME"
FN_ARN="arn:aws:lambda:us-east-1:$ACCT:function:$NAME"
TOPIC_ARN="arn:aws:sns:us-east-1:$ACCT:$NAME"
RULE_ARN="arn:aws:ses:us-east-1:$ACCT:receipt-rule-set/$NAME:receipt-rule/$NAME"
LOG_GROUP="/aws/lambda/$NAME"
TAG='Key=project,Value=aerobeat'
exists() {
  local missing="$1"; shift
  local output
  if output="$("$@" 2>&1)"; then return 0; fi
  if [[ "$output" == *"$missing"* ]]; then return 1; fi
  printf '%s\n' "$output" >&2; exit 1
}
# Fail BEFORE changing resources when another owner controls receiving. AWS may
# omit Metadata and Rules entirely when no rule set is active.
check_active() {
  $AWS ses describe-active-receipt-rule-set --output json | node -e '
    let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{
      const r=JSON.parse(s.trim()||"{}"), name=process.argv[1], active=r.Metadata?.Name;
      if(active && active!==name){console.error("Foreign active SES rule set: owner review required; no activation override.");process.exit(1);}
      const rules=r.Rules??[];
      if(!Array.isArray(rules))process.exit(1);
      const i=rules.findIndex(x=>x.Name===name);
      if(i>0){console.error("Project receipt rule is not first: owner review required; foreign rules will not be reordered.");process.exit(1);}
      process.stdout.write(active?"active":"absent");
    });' "$NAME"
}
ACTIVE="$(check_active)"
# Also inspect an inactive project set before activation. Never reorder its rules.
if exists RuleSetDoesNotExist "$AWS" ses describe-receipt-rule-set --rule-set-name "$NAME"; then
  $AWS ses describe-receipt-rule-set --rule-set-name "$NAME" --output json | node -e '
    let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{
      const rules=JSON.parse(s).Rules??[];
      if(!Array.isArray(rules)||rules.findIndex(x=>x.Name===process.argv[1])>0){console.error("Project rule order conflict: owner review required.");process.exit(1);}
    });' "$NAME"
else
  $AWS ses create-receipt-rule-set --rule-set-name "$NAME"
fi
# Existing sender/config/table are prerequisites; never create or change them.
$AWS dynamodb describe-table --table-name aerobeat-social >/dev/null
$AWS sesv2 get-configuration-set --configuration-set-name "$CONFIG" >/dev/null
$AWS sesv2 get-email-identity --email-identity aerobeat-workouts.com >/dev/null
if exists ResourceNotFoundException "$AWS" lambda get-function-url-config --function-name "$NAME"; then
  echo 'Project Lambda has a function URL: owner review required before private deployment.' >&2; exit 1
fi
TRUST='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
if ! exists NoSuchEntity "$AWS" iam get-role --role-name "$NAME"; then
  $AWS iam create-role --role-name "$NAME" --assume-role-policy-document "$TRUST" \
    --permissions-boundary "$BOUNDARY" --tags "$TAG" >/dev/null
fi
# A dedicated role must not carry unrelated grants. Do not remove foreign policies.
$AWS iam list-attached-role-policies --role-name "$NAME" --output json | node -e '
 let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{if((JSON.parse(s).AttachedPolicies??[]).length){console.error("Unexpected attached role policies; owner review required.");process.exit(1);}});'
$AWS iam list-role-policies --role-name "$NAME" --output json | node -e '
 let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{if((JSON.parse(s).PolicyNames??[]).some(n=>n!==process.argv[1])){console.error("Unexpected inline role policies; owner review required.");process.exit(1);}});' "$NAME"
$AWS iam update-assume-role-policy --role-name "$NAME" --policy-document "$TRUST"
$AWS iam put-role-permissions-boundary --role-name "$NAME" --permissions-boundary "$BOUNDARY"
$AWS iam tag-role --role-name "$NAME" --tags "$TAG"
POLICY="{\"Version\":\"2012-10-17\",\"Statement\":[
 {\"Effect\":\"Allow\",\"Action\":\"dynamodb:PutItem\",\"Resource\":\"arn:aws:dynamodb:us-east-1:$ACCT:table/aerobeat-social\",\"Condition\":{\"ForAllValues:StringEquals\":{\"dynamodb:LeadingKeys\":[\"dmca-inbound\"]}}},
 {\"Effect\":\"Allow\",\"Action\":\"ses:SendRawEmail\",\"Resource\":[\"arn:aws:ses:us-east-1:$ACCT:identity/aerobeat-workouts.com\",\"arn:aws:ses:us-east-1:$ACCT:configuration-set/$CONFIG\"],\"Condition\":{\"StringEquals\":{\"ses:FromAddress\":\"notifications@aerobeat-workouts.com\"},\"ForAllValues:StringEquals\":{\"ses:Recipients\":[\"gambitgamesllc@gmail.com\"]},\"Null\":{\"ses:Recipients\":\"false\"}}},
 {\"Effect\":\"Allow\",\"Action\":\"ses:GetSuppressedDestination\",\"Resource\":\"*\"},
 {\"Effect\":\"Allow\",\"Action\":[\"logs:CreateLogStream\",\"logs:PutLogEvents\"],\"Resource\":\"arn:aws:logs:us-east-1:$ACCT:log-group:$LOG_GROUP:*\"}
]}"
$AWS iam put-role-policy --role-name "$NAME" --policy-name "$NAME" --policy-document "$POLICY"
if ! exists ResourceAlreadyExistsException "$AWS" logs create-log-group --log-group-name "$LOG_GROUP" --tags project=aerobeat; then :; fi
$AWS logs tag-log-group --log-group-name "$LOG_GROUP" --tags project=aerobeat
$AWS logs put-retention-policy --log-group-name "$LOG_GROUP" --retention-in-days 14
$AWS sns create-topic --name "$NAME" --tags "$TAG" >/dev/null
# No existing subscriber may receive setup MIME except this same private Lambda.
# list-subscriptions-by-topic is CLI-auto-paginated; absent lists mean empty.
SUBSCRIPTIONS="$($AWS sns list-subscriptions-by-topic --topic-arn "$TOPIC_ARN" --output json | node -e '
 let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{
   const rows=JSON.parse(s).Subscriptions??[];
   if(!Array.isArray(rows)||rows.some(r=>r.Protocol!=="lambda"||r.Endpoint!==process.argv[1]||!r.SubscriptionArn?.startsWith("arn:"))){console.error("Unexpected SNS subscriber: owner review required.");process.exit(1);}
   process.stdout.write(rows.map(r=>r.SubscriptionArn).join("\n"));
 });' "$FN_ARN")"
while IFS= read -r subscription; do
  [ -n "$subscription" ] || continue
  $AWS sns get-subscription-attributes --subscription-arn "$subscription" --output json | node -e '
   let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{
     const policy=JSON.parse(s).Attributes?.RedrivePolicy;
     if(policy&&Object.keys(JSON.parse(policy)).length){console.error("SNS subscription has a DLQ: owner review required.");process.exit(1);}
   });'
done <<< "$SUBSCRIPTIONS"
SNS_POLICY="{\"Version\":\"2012-10-17\",\"Statement\":[{\"Sid\":\"SesReceiptOnly\",\"Effect\":\"Allow\",\"Principal\":{\"Service\":\"ses.amazonaws.com\"},\"Action\":\"SNS:Publish\",\"Resource\":\"$TOPIC_ARN\",\"Condition\":{\"StringEquals\":{\"AWS:SourceAccount\":\"$ACCT\"},\"ArnEquals\":{\"AWS:SourceArn\":\"$RULE_ARN\"}}}]}"
$AWS sns set-topic-attributes --topic-arn "$TOPIC_ARN" --attribute-name Policy --attribute-value "$SNS_POLICY"
$AWS sns tag-resource --resource-arn "$TOPIC_ARN" --tags "$TAG"
ENVV="Variables={TABLE_PREFIX=aerobeat-,DMCA_INBOUND_SETUP_RELAY=$SETUP,DMCA_INBOUND_SETUP_TOPIC_ARN=$TOPIC_ARN}"
if exists ResourceNotFoundException "$AWS" lambda get-function --function-name "$NAME"; then
  $AWS lambda wait function-updated-v2 --function-name "$NAME"
  $AWS lambda update-function-code --function-name "$NAME" --zip-file fileb://dist/dmca-inbound.zip >/dev/null
  $AWS lambda wait function-updated-v2 --function-name "$NAME"
  $AWS lambda update-function-configuration --function-name "$NAME" --runtime nodejs22.x \
    --handler index.handler --role "$ROLE_ARN" --memory-size 256 --timeout 30 --environment "$ENVV" >/dev/null
  $AWS lambda wait function-updated-v2 --function-name "$NAME"
else
  for attempt in 1 2 3 4 5; do
    if output="$($AWS lambda create-function --function-name "$NAME" --runtime nodejs22.x --architectures arm64 \
      --handler index.handler --role "$ROLE_ARN" --zip-file fileb://dist/dmca-inbound.zip --memory-size 256 --timeout 30 \
      --environment "$ENVV" --tags project=aerobeat 2>&1)"; then break; fi
    if [[ "$output" != *'role defined for the function cannot be assumed by Lambda'* ]] || [ "$attempt" = 5 ]; then
      printf '%s\n' "$output" >&2; exit 1
    fi
    sleep 10
  done
  $AWS lambda wait function-active-v2 --function-name "$NAME"
fi
$AWS lambda tag-resource --resource "$FN_ARN" --tags project=aerobeat
# No HTTP URL, API route, archive, S3 action, DLQ or body log is provisioned.
for source in ses sns; do
  if ! exists ResourceNotFoundException "$AWS" lambda remove-permission --function-name "$NAME" --statement-id "$NAME-$source"; then :; fi
  SOURCE_ARN="$RULE_ARN"; [ "$source" != sns ] || SOURCE_ARN="$TOPIC_ARN"
  $AWS lambda add-permission --function-name "$NAME" --statement-id "$NAME-$source" --action lambda:InvokeFunction \
    --principal "$source.amazonaws.com" --source-account "$ACCT" --source-arn "$SOURCE_ARN" >/dev/null
done
# Subscribe is idempotent for an existing topic/protocol/endpoint tuple.
$AWS sns subscribe --topic-arn "$TOPIC_ARN" --protocol lambda --notification-endpoint "$FN_ARN" >/dev/null
RULE="{\"Name\":\"$NAME\",\"Enabled\":true,\"TlsPolicy\":\"Optional\",\"Recipients\":[\"notices@$DOMAIN\"],\"ScanEnabled\":true,\"Actions\":[{\"LambdaAction\":{\"FunctionArn\":\"$FN_ARN\",\"InvocationType\":\"RequestResponse\"}},{\"SNSAction\":{\"TopicArn\":\"$TOPIC_ARN\",\"Encoding\":\"Base64\"}},{\"StopAction\":{\"Scope\":\"RuleSet\"}}]}"
if exists RuleDoesNotExist "$AWS" ses describe-receipt-rule --rule-set-name "$NAME" --rule-name "$NAME"; then
  $AWS ses update-receipt-rule --rule-set-name "$NAME" --rule "$RULE"
else
  # Omitting After inserts first, leaving the relative order of foreign rules intact.
  $AWS ses create-receipt-rule --rule-set-name "$NAME" --rule "$RULE"
fi
# Recheck immediately before activation; never replace a foreign active set.
ACTIVE="$(check_active)"
if [ "$ACTIVE" = absent ]; then $AWS ses set-active-receipt-rule-set --rule-set-name "$NAME"; fi

# Verify ONLY the receiving subdomain. Never touch the root SES identity or MX.
TOKEN="$($AWS ses verify-domain-identity --domain "$DOMAIN" --query VerificationToken --output text)"
[ -n "$TOKEN" ] && [ "$TOKEN" != None ] || { echo 'Missing SES verification token' >&2; exit 1; }
if [ "$DNS" = on ]; then
  ZONE="$($AWS route53 list-hosted-zones-by-name --dns-name aerobeat-workouts.com --output json | node -e '
    let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{
      const z=(JSON.parse(s).HostedZones??[]).filter(z=>z.Name==="aerobeat-workouts.com."&&z.Config?.PrivateZone===false);
      if(z.length!==1){console.error("Expected one exact public project hosted zone; owner review required.");process.exit(1);}process.stdout.write(z[0].Id);
    });')"
  # Inspect exact records. Refuse foreign MX/TXT values instead of overwriting them.
  CHANGE="$($AWS route53 list-resource-record-sets --hosted-zone-id "$ZONE" --output json | node -e '
    let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{
      const [domain,token]=process.argv.slice(1), records=JSON.parse(s).ResourceRecordSets??[];
      const desired=[{Name:domain+".",Type:"MX",TTL:300,ResourceRecords:[{Value:"10 inbound-smtp.us-east-1.amazonaws.com"}]},
        {Name:"_amazonses."+domain+".",Type:"TXT",TTL:300,ResourceRecords:[{Value:JSON.stringify(token)}]}];
      for(const d of desired){const matches=records.filter(r=>r.Name===d.Name&&r.Type===d.Type);
        if(matches.some(r=>r.SetIdentifier||r.AliasTarget||JSON.stringify((r.ResourceRecords??[]).map(v=>v.Value).sort())!==JSON.stringify(d.ResourceRecords.map(v=>v.Value).sort()))){console.error("Conflicting subdomain DNS record; owner review required.");process.exit(1);}}
      process.stdout.write(JSON.stringify({Changes:desired.map(ResourceRecordSet=>({Action:"UPSERT",ResourceRecordSet}))}));
    });' "$DOMAIN" "$TOKEN")"
  $AWS route53 change-resource-record-sets --hosted-zone-id "$ZONE" --change-batch "$CHANGE" >/dev/null
else
  echo 'DNS not provisioned. Owner must publish subdomain MX 10 inbound-smtp.us-east-1.amazonaws.com and the SES verification TXT at _amazonses.dmca-inbound.aerobeat-workouts.com (retrieve token via SES).'
fi
STATUS="$($AWS ses get-identity-verification-attributes --identities "$DOMAIN" --output json | node -e '
 let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{process.stdout.write(JSON.parse(s).VerificationAttributes?.[process.argv[1]]?.VerificationStatus??"Pending");});' "$DOMAIN")"
if [ "$STATUS" != Success ]; then echo 'Receiving identity DNS verification pending: inbound readiness is NOT proven.'; fi
printf 'Private inbound source deployed; setup relay=%s. No email sent. Owner must verify DNS/SES receipt behavior and turn setup off after human confirmation.\n' "$SETUP"
