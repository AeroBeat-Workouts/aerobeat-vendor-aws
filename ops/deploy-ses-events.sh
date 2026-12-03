#!/usr/bin/env bash
# Operator-only deployment. --build-only never invokes AWS or reads credentials.
set -euo pipefail
cd "$(dirname "$0")/.."
export AWS_REGION=us-east-1 AWS_PAGER=""
AWS="${AWS:-aws}"
NAME=aerobeat-ses-events
CONFIG=aerobeat-notifications
DESTINATION=aerobeat-notification-events
TAG="Key=project,Value=aerobeat"

case "${1:-}" in
  ''|--build-only) ;;
  *) echo "Usage: bash ops/deploy-ses-events.sh [--build-only]" >&2; exit 2 ;;
esac
[ "$#" -le 1 ] || { echo "Too many arguments" >&2; exit 2; }

# Keep this bundle separate from the HTTP API. No sender or HTTP entry point.
mkdir -p dist/ses-events
./node_modules/.bin/esbuild src/ses-events.js --bundle --platform=node --target=node22 --format=esm \
  --outfile=dist/ses-events/index.mjs \
  --banner:js="import{createRequire as __cr}from'module';const require=__cr(import.meta.url);" --log-level=warning
node --check dist/ses-events/index.mjs
(cd dist/ses-events && rm -f ../ses-events.zip && zip -qX ../ses-events.zip index.mjs)
if [ "${1:-}" = --build-only ]; then exit 0; fi

ACCT="$($AWS sts get-caller-identity --query Account --output text)"
BOUNDARY="arn:aws:iam::$ACCT:policy/aerobeat-agent-admin"
ROLE_ARN="arn:aws:iam::$ACCT:role/$NAME"
FN_ARN="arn:aws:lambda:us-east-1:$ACCT:function:$NAME"
BUS_ARN="arn:aws:events:us-east-1:$ACCT:event-bus/default"
LOG_GROUP="/aws/lambda/$NAME"
# Treat only the named not-found/conflict response as expected. Surface all other failures.
exists() {
  local missing="$1"; shift
  local output
  if output="$("$@" 2>&1)"; then return 0; fi
  if [[ "$output" == *"$missing"* ]]; then return 1; fi
  printf '%s\n' "$output" >&2; exit 1
}
TRUST='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
if ! exists NoSuchEntity "$AWS" iam get-role --role-name "$NAME"; then
  $AWS iam create-role --role-name "$NAME" --assume-role-policy-document "$TRUST" \
    --permissions-boundary "$BOUNDARY" --tags "$TAG" >/dev/null
fi
$AWS iam update-assume-role-policy --role-name "$NAME" --policy-document "$TRUST"
$AWS iam put-role-permissions-boundary --role-name "$NAME" --permissions-boundary "$BOUNDARY"
$AWS iam tag-role --role-name "$NAME" --tags "$TAG"
# recordEmailEvent reads its receipt then writes an immutable event; no athlete/settings reads.
POLICY="{\"Version\":\"2012-10-17\",\"Statement\":[
 {\"Effect\":\"Allow\",\"Action\":[\"dynamodb:GetItem\",\"dynamodb:PutItem\"],\"Resource\":\"arn:aws:dynamodb:us-east-1:$ACCT:table/aerobeat-social\",\"Condition\":{\"ForAllValues:StringEquals\":{\"dynamodb:LeadingKeys\":[\"notifydelivery\"]}}},
 {\"Effect\":\"Allow\",\"Action\":[\"logs:CreateLogStream\",\"logs:PutLogEvents\"],\"Resource\":\"arn:aws:logs:us-east-1:$ACCT:log-group:$LOG_GROUP:*\"}
]}"
$AWS iam put-role-policy --role-name "$NAME" --policy-name "$NAME" --policy-document "$POLICY"
if ! exists ResourceAlreadyExistsException "$AWS" logs create-log-group --log-group-name "$LOG_GROUP" --tags project=aerobeat; then :; fi
$AWS logs tag-log-group --log-group-name "$LOG_GROUP" --tags project=aerobeat
$AWS logs put-retention-policy --log-group-name "$LOG_GROUP" --retention-in-days 14

ENVV='Variables={TABLE_PREFIX=aerobeat-,NODE_OPTIONS=--enable-source-maps}'
if exists ResourceNotFoundException "$AWS" lambda get-function --function-name "$NAME"; then
  $AWS lambda wait function-updated-v2 --function-name "$NAME"
  $AWS lambda update-function-code --function-name "$NAME" --zip-file fileb://dist/ses-events.zip >/dev/null
  $AWS lambda wait function-updated-v2 --function-name "$NAME"
  $AWS lambda update-function-configuration --function-name "$NAME" --runtime nodejs22.x \
    --handler index.handler --role "$ROLE_ARN" --memory-size 256 --timeout 30 --environment "$ENVV" >/dev/null
  $AWS lambda wait function-updated-v2 --function-name "$NAME"
else
  for attempt in 1 2 3 4 5; do
    if output="$($AWS lambda create-function --function-name "$NAME" --runtime nodejs22.x --architectures arm64 \
      --handler index.handler --role "$ROLE_ARN" --zip-file fileb://dist/ses-events.zip --memory-size 256 --timeout 30 \
      --environment "$ENVV" --tags project=aerobeat 2>&1)"; then break; fi
    # Retry only the known IAM propagation failure, never mask unrelated errors.
    if [[ "$output" != *"role defined for the function cannot be assumed by Lambda"* ]] || [ "$attempt" = 5 ]; then
      printf '%s\n' "$output" >&2; exit 1
    fi
    sleep 10
  done
  $AWS lambda wait function-active-v2 --function-name "$NAME"
fi
$AWS lambda tag-resource --resource "$FN_ARN" --tags project=aerobeat

PATTERN='{"source":["aws.ses"],"detail-type":["Email Delivered","Email Bounced","Email Complaint Received"],"detail":{"mail":{"source":["notifications@aerobeat-workouts.com"],"tags":{"ses:configuration-set":["aerobeat-notifications"]}}}}'
RULE_ARN="$($AWS events put-rule --name "$NAME" --event-bus-name default --event-pattern "$PATTERN" \
  --state ENABLED --description 'AeroBeat notification delivery, bounce and complaint receipts' \
  --tags "$TAG" --query RuleArn --output text)"
$AWS events tag-resource --resource-arn "$RULE_ARN" --tags "$TAG"
# Reconcile our statement on reruns, including its source-account condition.
if ! exists ResourceNotFoundException "$AWS" lambda remove-permission --function-name "$NAME" --statement-id "$NAME"; then :; fi
$AWS lambda add-permission --function-name "$NAME" --statement-id "$NAME" --action lambda:InvokeFunction \
  --principal events.amazonaws.com --source-account "$ACCT" --source-arn "$RULE_ARN" >/dev/null
RESULT="$($AWS events put-targets --rule "$NAME" --event-bus-name default --targets "Id=ses-events,Arn=$FN_ARN")"
printf '%s' "$RESULT" | node --input-type=module -e '
let s=""; for await (const c of process.stdin) s+=c;
const r=JSON.parse(s); if(r.FailedEntryCount!==0) { console.error("EventBridge target failed", r); process.exit(1); }
'

# The configuration set must already exist (deploy.sh provisions it). Never change
# the domain default, global delivery switches, or any unrelated destination.
$AWS sesv2 get-configuration-set --configuration-set-name "$CONFIG" >/dev/null
DEST="{\"Enabled\":true,\"MatchingEventTypes\":[\"DELIVERY\",\"BOUNCE\",\"COMPLAINT\"],\"EventBridgeDestination\":{\"EventBusArn\":\"$BUS_ARN\"}}"
DEST_EXISTS="$($AWS sesv2 get-configuration-set-event-destinations --configuration-set-name "$CONFIG" \
  --query "length((EventDestinations || \`[]\`)[?Name=='$DESTINATION'])" --output text)"
case "$DEST_EXISTS" in
  0) $AWS sesv2 create-configuration-set-event-destination --configuration-set-name "$CONFIG" \
       --event-destination-name "$DESTINATION" --event-destination "$DEST" ;;
  1) $AWS sesv2 update-configuration-set-event-destination --configuration-set-name "$CONFIG" \
       --event-destination-name "$DESTINATION" --event-destination "$DEST" ;;
  *) echo "Unexpected SES destination result: $DEST_EXISTS" >&2; exit 1 ;;
esac
$AWS sesv2 tag-resource --resource-arn "arn:aws:ses:us-east-1:$ACCT:configuration-set/$CONFIG" --tags "$TAG"
printf 'SES events deployed: %s -> default bus -> %s (private Lambda)\n' "$CONFIG" "$NAME"
