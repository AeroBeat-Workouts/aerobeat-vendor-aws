#!/usr/bin/env bash
# DO NOT DEPLOY main. Complete aerobeat-web-ui-bfbg.26 and obtain Derrick's explicit approval.
# Check radio-years.json packaging, restart integration and parity with deployed ZIP 0c899c38.
# Deploy the AeroBeat chart service API to AWS.
#
#   AWS_PROFILE=aerobeat ops/deploy.sh
#
# Creates (all tagged project=aerobeat, all named aerobeat-*, us-east-1):
#   S3 bucket aerobeat-charts-<account>   private; transient-audio/ expires after 1 day
#   DynamoDB aerobeat-{catalog,queue,takedowns,usage}   on-demand billing
#   Secrets Manager aerobeat-admin-token   random admin bearer token
#   IAM role aerobeat-api   capped by the agent policy boundary; only these resources
#   Lambda aerobeat-api   Node 22, arm64, 1 GB
#   HTTP API aerobeat-api + custom domain api.aerobeat-workouts.com (ACM cert, Route 53)
#
# Identity that must match the GPU workers' (see aerobeat-bsgen-service compute runner):
#   STABLE_VERSION, STABLE_WEIGHTS, CONVERTER_VERSION
set -euo pipefail
cd "$(dirname "$0")/.."
export AWS_REGION=us-east-1 AWS_PAGER=""
AWS="${AWS:-aws}"
DOMAIN="${DOMAIN:-api.aerobeat-workouts.com}"
ZONE_NAME="aerobeat-workouts.com"
STABLE_VERSION="${STABLE_VERSION:-1.5.3}"
STABLE_WEIGHTS="${STABLE_WEIGHTS:-9616d0e03c4e370e68a45b9d247322a814e54dc9d121a448c67b0dc7198f235c}"
# src/lambda.js imports this exact sibling; esbuild below uses those relative imports.
# Custom paired/resolver builds must run the standalone guard against THEIR selected
# service root instead. Do not accept a source override that this bundle would ignore.
SERVICE_SOURCE="$(node -e 'console.log(require("node:fs").realpathSync("../aerobeat-bsgen-service"))')"
API="${API:-https://$DOMAIN}" STABLE_VERSION="$STABLE_VERSION" STABLE_WEIGHTS="$STABLE_WEIGHTS" \
  node ops/guard-predeploy-daily.mjs --service-source "$SERVICE_SOURCE"
# Nothing above this line mutates AWS or builds/writes a deployment archive.
# Converter identity is PINNED in ops/converter-version. It is the cache key for every stored
# chart, so changing it hides the whole catalog until charts are reconverted. When the
# converter source changes, deploy warns; bump the pin only together with a reconversion.
CONVERTER_VERSION="${CONVERTER_VERSION:-$(cat "$(dirname "$0")/converter-version")}"
SRC_CONV="$(cd ../aerobeat-bsgen-service && node -e "import('./src/pipeline/convert.js').then(async m=>console.log(await m.converterSourceHash()))")"
[ "$SRC_CONV" = "$CONVERTER_VERSION" ] || echo "WARNING: converter source is $SRC_CONV but the pinned identity is $CONVERTER_VERSION; existing charts keep serving. Reconvert before bumping ops/converter-version."
USER_POOL_ID="${USER_POOL_ID:-us-east-1_5vfqfRKzQ}"
# The game client, plus the dev-tests client (password sign-in for E2E test accounts only).
USER_POOL_CLIENT_ID="${USER_POOL_CLIENT_ID:-5muqonff85cduklpdd0941qftn;7nrgqs49odsj1g0lf8n9h0m5rr}"
TAG="Key=project,Value=aerobeat"
ACCT="$($AWS sts get-caller-identity --query Account --output text)"
BUCKET="aerobeat-charts-$ACCT"
BOUNDARY="arn:aws:iam::$ACCT:policy/aerobeat-agent-admin"
say() { printf '\n== %s\n' "$*"; }

say "bucket $BUCKET"
$AWS s3api head-bucket --bucket "$BUCKET" 2>/dev/null || $AWS s3api create-bucket --bucket "$BUCKET" >/dev/null
$AWS s3api put-bucket-tagging --bucket "$BUCKET" --tagging "TagSet=[{$TAG}]"
$AWS s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
$AWS s3api put-bucket-cors --bucket "$BUCKET" --cors-configuration '{"CORSRules":[{"AllowedOrigins":["https://www.aerobeat-workouts.com","https://aerobeat-workouts.com","http://localhost:5173"],"AllowedMethods":["PUT","GET"],"AllowedHeaders":["content-type"],"MaxAgeSeconds":3600}]}'
$AWS s3api put-bucket-lifecycle-configuration --bucket "$BUCKET" --lifecycle-configuration '{"Rules":[{"ID":"transient-audio-1-day","Status":"Enabled","Filter":{"Prefix":"transient-audio/"},"Expiration":{"Days":1}},{"ID":"abort-incomplete-uploads","Status":"Enabled","Filter":{"Prefix":""},"AbortIncompleteMultipartUpload":{"DaysAfterInitiation":1}},{"ID":"relay-audio-1-day","Status":"Enabled","Filter":{"Prefix":"relay-audio/"},"Expiration":{"Days":1}},{"ID":"captures-90-days","Status":"Enabled","Filter":{"Prefix":"captures/"},"Expiration":{"Days":90}}]}'

say "tables"
# Same code path the service uses: tagged, on-demand, created only if missing.
node --input-type=module -e "
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { ensureTables } from './src/index.js';
await ensureTables(new DynamoDBClient({ region: 'us-east-1' }), { catalog: 'aerobeat-catalog', queue: 'aerobeat-queue', takedowns: 'aerobeat-takedowns', usage: 'aerobeat-usage', athletes: 'aerobeat-athletes', meta: 'aerobeat-meta', activity: 'aerobeat-activity', social: 'aerobeat-social' });
console.log('tables ready');
"
# Friends: pending requests, invites and rate counters expire through TTL on "exp".
[ "$($AWS dynamodb describe-time-to-live --table-name aerobeat-social --query TimeToLiveDescription.TimeToLiveStatus --output text)" = ENABLED ] \
  || $AWS dynamodb update-time-to-live --table-name aerobeat-social --time-to-live-specification Enabled=true,AttributeName=exp >/dev/null

say "admin token"
SECRET_ARN="$($AWS secretsmanager describe-secret --secret-id aerobeat-admin-token --query ARN --output text 2>/dev/null || true)"
if [ -z "$SECRET_ARN" ] || [ "$SECRET_ARN" = "None" ]; then
  SECRET_ARN="$($AWS secretsmanager create-secret --name aerobeat-admin-token --tags "$TAG" \
    --secret-string "$(head -c 32 /dev/urandom | base64 | tr -d '/+=' | head -c 40)" --query ARN --output text)"
fi
echo "$SECRET_ARN"

STRIPE_ARN="$($AWS secretsmanager describe-secret --secret-id aerobeat-stripe --query ARN --output text 2>/dev/null || true)"
SESSION_ARN="$($AWS secretsmanager describe-secret --secret-id aerobeat-session-key --query ARN --output text 2>/dev/null || true)"
STRIPE_RES=""; [ -n "$STRIPE_ARN" ] && [ "$STRIPE_ARN" != None ] && STRIPE_RES=",\"$STRIPE_ARN\""

# Explicit project configuration: a domain's console-wizard default may be outside
# aerobeat-agent-auth's allowed resource namespace. Do not alter that human default.
say "SES configuration aerobeat-notifications"
if ! SES_CONFIG="$($AWS sesv2 get-configuration-set --configuration-set-name aerobeat-notifications 2>&1)"; then
  if [[ "$SES_CONFIG" != *NotFoundException* ]]; then printf '%s\n' "$SES_CONFIG" >&2; exit 1; fi
  $AWS sesv2 create-configuration-set --configuration-set-name aerobeat-notifications \
    --suppression-options SuppressedReasons=BOUNCE,COMPLAINT \
    --reputation-options ReputationMetricsEnabled=false --tags "$TAG"
fi
$AWS sesv2 put-configuration-set-suppression-options --configuration-set-name aerobeat-notifications \
  --suppressed-reasons BOUNCE COMPLAINT

say "private SES notification event receiver"
AWS="$AWS" bash ops/deploy-ses-events.sh

say "role aerobeat-api"
TRUST='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
if ! $AWS iam get-role --role-name aerobeat-api >/dev/null 2>&1; then
  $AWS iam create-role --role-name aerobeat-api --assume-role-policy-document "$TRUST" \
    --permissions-boundary "$BOUNDARY" --tags "$TAG" >/dev/null
  sleep 10 # IAM is eventually consistent; Lambda rejects a role it cannot see yet
fi
cat > /tmp/aerobeat-api-role.json << EOF
{"Version":"2012-10-17","Statement":[
 {"Effect":"Allow","Action":["s3:GetObject","s3:PutObject","s3:DeleteObject","s3:ListBucket","s3:PutObjectTagging"],"Resource":["arn:aws:s3:::$BUCKET","arn:aws:s3:::$BUCKET/*"]},
 {"Effect":"Allow","Action":["dynamodb:GetItem","dynamodb:PutItem","dynamodb:UpdateItem","dynamodb:DeleteItem","dynamodb:Query","dynamodb:Scan","dynamodb:DescribeTable"],"Resource":"arn:aws:dynamodb:us-east-1:$ACCT:table/aerobeat-*"},
 {"Effect":"Allow","Action":"ses:SendEmail","Resource":["arn:aws:ses:us-east-1:$ACCT:identity/aerobeat-workouts.com","arn:aws:ses:us-east-1:$ACCT:configuration-set/aerobeat-notifications"],"Condition":{"StringEquals":{"ses:FromAddress":"notifications@aerobeat-workouts.com"}}},
 {"Effect":"Allow","Action":"ses:GetSuppressedDestination","Resource":"*"},
 {"Effect":"Allow","Action":"cognito-idp:AdminDeleteUser","Resource":"arn:aws:cognito-idp:us-east-1:$ACCT:userpool/$USER_POOL_ID"},
 {"Effect":"Allow","Action":"secretsmanager:GetSecretValue","Resource":["$SECRET_ARN"$STRIPE_RES,"$SESSION_ARN"]},
 {"Effect":"Allow","Action":["ec2:RunInstances","ec2:CreateTags"],"Resource":"*"},
 {"Effect":"Allow","Action":["ec2:DescribeInstances","ec2:DescribeSubnets"],"Resource":"*"},
 {"Effect":"Allow","Action":"iam:PassRole","Resource":"arn:aws:iam::$ACCT:role/aerobeat-worker"},
 {"Effect":"Allow","Action":["logs:CreateLogStream","logs:PutLogEvents"],"Resource":"arn:aws:logs:us-east-1:$ACCT:log-group:/aws/lambda/aerobeat-api:*"}
]}
EOF
$AWS iam put-role-policy --role-name aerobeat-api --policy-name aerobeat-api --policy-document file:///tmp/aerobeat-api-role.json
ROLE_ARN="arn:aws:iam::$ACCT:role/aerobeat-api"

say "log group"
$AWS logs create-log-group --log-group-name /aws/lambda/aerobeat-api --tags project=aerobeat 2>/dev/null || true
$AWS logs put-retention-policy --log-group-name /aws/lambda/aerobeat-api --retention-in-days 14

say "bundle"
rm -rf dist/lambda && mkdir -p dist/lambda
npx esbuild src/lambda.js --bundle --platform=node --target=node22 --format=esm --outfile=dist/lambda/index.mjs \
  --banner:js="import{createRequire as __cr}from'module';const require=__cr(import.meta.url);" --log-level=warning
(cd dist/lambda && rm -f ../lambda.zip && zip -qX ../lambda.zip index.mjs)
ls -la dist/lambda.zip | awk '{print $5" bytes"}'

say "function aerobeat-api"
ENVV="Variables={BUCKET=$BUCKET,TABLE_PREFIX=aerobeat-,ADMIN_SECRET_ARN=$SECRET_ARN,STABLE_VERSION=$STABLE_VERSION,STABLE_WEIGHTS=$STABLE_WEIGHTS,CONVERTER_VERSION=$CONVERTER_VERSION,USER_POOL_ID=$USER_POOL_ID,USER_POOL_CLIENT_ID=$USER_POOL_CLIENT_ID,STRIPE_SECRET_ARN=${STRIPE_ARN:-},SESSION_SECRET_ARN=${SESSION_ARN:-},WORKER_LAUNCH_TEMPLATE=aerobeat-worker,WORKER_MIN_QUEUED=1,NODE_OPTIONS=--enable-source-maps}"
if ! $AWS lambda get-function --function-name aerobeat-api >/dev/null 2>&1; then
  for i in 1 2 3 4 5; do
    $AWS lambda create-function --function-name aerobeat-api --runtime nodejs22.x --architectures arm64 \
      --handler index.handler --role "$ROLE_ARN" --zip-file fileb://dist/lambda.zip --memory-size 1024 --timeout 29 \
      --environment "$ENVV" --tags project=aerobeat >/dev/null && break
    echo "role not visible to Lambda yet; retry $i"; sleep 10
  done
else
  $AWS lambda update-function-code --function-name aerobeat-api --zip-file fileb://dist/lambda.zip >/dev/null
  $AWS lambda wait function-updated --function-name aerobeat-api
  $AWS lambda update-function-configuration --function-name aerobeat-api --environment "$ENVV" >/dev/null
fi
$AWS lambda wait function-updated --function-name aerobeat-api
FN_ARN="$($AWS lambda get-function --function-name aerobeat-api --query Configuration.FunctionArn --output text)"

say "http api"
API_ID="$($AWS apigatewayv2 get-apis --query "Items[?Name=='aerobeat-api'].ApiId" --output text)"
if [ -z "$API_ID" ]; then
  API_ID="$($AWS apigatewayv2 create-api --name aerobeat-api --protocol-type HTTP --target "$FN_ARN" --tags project=aerobeat \
    --cors-configuration 'AllowOrigins=https://aerobeat-workouts.com,https://www.aerobeat-workouts.com,http://localhost:5173,AllowMethods=GET,POST,PUT,DELETE,OPTIONS,AllowHeaders=authorization,content-type,stripe-signature,x-aerobeat-actor,ExposeHeaders=location,x-aerobeat-sha256,x-aerobeat-expires,MaxAge=3600' \
    --query ApiId --output text)"
fi
$AWS apigatewayv2 update-stage --api-id "$API_ID" --stage-name '$default' --default-route-settings ThrottlingBurstLimit=50,ThrottlingRateLimit=20 >/dev/null
$AWS lambda add-permission --function-name aerobeat-api --statement-id apigw-invoke --action lambda:InvokeFunction \
  --principal apigateway.amazonaws.com --source-arn "arn:aws:execute-api:us-east-1:$ACCT:$API_ID/*" >/dev/null 2>&1 || true
echo "https://$API_ID.execute-api.us-east-1.amazonaws.com"

say "certificate $DOMAIN"
ZONE_ID="$($AWS route53 list-hosted-zones-by-name --dns-name "$ZONE_NAME" --query 'HostedZones[0].Id' --output text | sed 's|/hostedzone/||')"
CERT_ARN="$($AWS acm list-certificates --query "CertificateSummaryList[?DomainName=='$DOMAIN'].CertificateArn | [0]" --output text)"
if [ "$CERT_ARN" = "None" ] || [ -z "$CERT_ARN" ]; then
  CERT_ARN="$($AWS acm request-certificate --domain-name "$DOMAIN" --validation-method DNS --tags "$TAG" --query CertificateArn --output text)"
  sleep 8
fi
if [ "$($AWS acm describe-certificate --certificate-arn "$CERT_ARN" --query Certificate.Status --output text)" != "ISSUED" ]; then
  read -r RNAME RVALUE < <($AWS acm describe-certificate --certificate-arn "$CERT_ARN" \
    --query 'Certificate.DomainValidationOptions[0].ResourceRecord.[Name,Value]' --output text)
  $AWS route53 change-resource-record-sets --hosted-zone-id "$ZONE_ID" --change-batch \
    "{\"Changes\":[{\"Action\":\"UPSERT\",\"ResourceRecordSet\":{\"Name\":\"$RNAME\",\"Type\":\"CNAME\",\"TTL\":300,\"ResourceRecords\":[{\"Value\":\"$RVALUE\"}]}}]}" >/dev/null
  echo "waiting for certificate validation"
  $AWS acm wait certificate-validated --certificate-arn "$CERT_ARN"
fi

say "custom domain"
if ! $AWS apigatewayv2 get-domain-name --domain-name "$DOMAIN" >/dev/null 2>&1; then
  $AWS apigatewayv2 create-domain-name --domain-name "$DOMAIN" --tags project=aerobeat \
    --domain-name-configurations "CertificateArn=$CERT_ARN,EndpointType=REGIONAL,SecurityPolicy=TLS_1_2" >/dev/null
fi
$AWS apigatewayv2 get-api-mappings --domain-name "$DOMAIN" --query 'Items[0].ApiMappingId' --output text | grep -qv None \
  || $AWS apigatewayv2 create-api-mapping --domain-name "$DOMAIN" --api-id "$API_ID" --stage '$default' >/dev/null
read -r TARGET TZONE < <($AWS apigatewayv2 get-domain-name --domain-name "$DOMAIN" \
  --query 'DomainNameConfigurations[0].[ApiGatewayDomainName,HostedZoneId]' --output text)
$AWS route53 change-resource-record-sets --hosted-zone-id "$ZONE_ID" --change-batch \
  "{\"Changes\":[{\"Action\":\"UPSERT\",\"ResourceRecordSet\":{\"Name\":\"$DOMAIN\",\"Type\":\"A\",\"AliasTarget\":{\"HostedZoneId\":\"$TZONE\",\"DNSName\":\"$TARGET\",\"EvaluateTargetHealth\":false}}}]}" >/dev/null

say "worker code + template"
AWS="$AWS" ops/publish-worker-code.sh
AMI="$($AWS ec2 describe-images --owners self --filters Name=tag:project,Values=aerobeat Name=name,Values='aerobeat-worker-*' --query 'sort_by(Images,&CreationDate)[-1].ImageId' --output text)"
[ "$AMI" != None ] && CONVERTER_VERSION="$CONVERTER_VERSION" AWS="$AWS" ops/worker-template.sh "$AMI"

say "nightly schedule (referrals)"
FN_ARN="$($AWS lambda get-function --function-name aerobeat-api --query Configuration.FunctionArn --output text)"
RULE_ARN="$($AWS events put-rule --name aerobeat-nightly --schedule-expression "cron(30 7 * * ? *)" --description "AeroBeat nightly jobs (referrals)" --tags Key=project,Value=aerobeat --query RuleArn --output text)"
$AWS lambda add-permission --function-name aerobeat-api --statement-id aerobeat-nightly --action lambda:InvokeFunction --principal events.amazonaws.com --source-arn "$RULE_ARN" >/dev/null 2>&1 || true
$AWS events put-targets --rule aerobeat-nightly --targets "Id=api,Arn=$FN_ARN,Input='{\"job\":\"nightly\"}'" >/dev/null

say "post-deploy guard: scheduled playlists still serve"
node ops/guard-scheduled-packages.mjs || { echo "ERROR: scheduled playlist packages do not serve after this deploy"; exit 1; }

say "done"
echo "API: https://$DOMAIN  (also https://$API_ID.execute-api.us-east-1.amazonaws.com)"
