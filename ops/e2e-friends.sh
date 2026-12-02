#!/usr/bin/env bash
# Live E2E: friends slice 2 (age band at setup, social profile, handle, friend code, teen locks,
# under-13 account removal). Uses dev accounts 0 (adult) and 2 (teen) and resets their social
# items before and after. The under-13 case uses a temporary Cognito user that the API deletes.
set -uo pipefail
export AWS_PROFILE=aerobeat AWS_REGION=us-east-1 AWS_PAGER=""; A="${AWS:-aws}"; B=https://api.aerobeat-workouts.com
POOL=us-east-1_5vfqfRKzQ
S=$($A secretsmanager get-secret-value --secret-id aerobeat-dev-accounts --query SecretString --output text)
CID=$(echo "$S" | python3 -c "import json,sys;print(json.load(sys.stdin)['clientId'])")
acct() { echo "$S" | python3 -c "import json,sys;a=json.load(sys.stdin)['accounts'][$1];print(a['email'],a['password'])"; }
tok() { $A cognito-idp initiate-auth --client-id $CID --auth-flow USER_PASSWORD_AUTH --auth-parameters USERNAME="$1",PASSWORD="$2" --query AuthenticationResult.IdToken --output text; }
read -r EA PA < <(acct 0); read -r ET PT < <(acct 2)
TA=$(tok "$EA" "$PA"); TT=$(tok "$ET" "$PT")
PASS=0; FAIL=0; ok() { if [ "$2" = "$3" ]; then PASS=$((PASS+1)); echo "ok   $1"; else FAIL=$((FAIL+1)); echo "FAIL $1 (want $3, got $2)"; fi; }
c() { local t=$1; shift; curl -s -o /tmp/e2e.json -w "%{http_code}" -H "authorization: Bearer $t" -H 'content-type: application/json' "$@"; }
j() { python3 -c "import json,sys;d=json.load(open('/tmp/e2e.json'));print(eval(sys.argv[1]))" "$1"; }
aid() { curl -s -H "authorization: Bearer $1" $B/v1/me | python3 -c "import json,sys;print(json.load(sys.stdin)['athleteId'])"; }
AA=$(aid $TA); AT=$(aid $TT)
# Remove an athlete's social profile and the unique keys it holds (code, handle).
reset() {
  for k in $($A dynamodb scan --table-name aerobeat-social --filter-expression "athleteId = :a" --expression-attribute-values "{\":a\":{\"S\":\"$1\"}}" --query 'Items[].pk.S' --output text); do
    $A dynamodb delete-item --table-name aerobeat-social --key "{\"pk\":{\"S\":\"$k\"},\"sk\":{\"S\":\"key\"}}"; done
  $A dynamodb delete-item --table-name aerobeat-social --key "{\"pk\":{\"S\":\"ath#$1\"},\"sk\":{\"S\":\"profile\"}}"; }
reset $AA; reset $AT

ok "/me: age required before setup" "$(c $TA $B/v1/me >/dev/null; j "d['ageRequired']")" True
ok "friends refused until age answered" "$(c $TA $B/v1/friends/me)" 403
ok "error code age_required" "$(j "d['code']")" age_required
ok "guest refused" "$(curl -s -o /dev/null -w %{http_code} $B/v1/friends/me)" 401
ok "adult: age step" "$(c $TA -X PUT -d '{"month":3,"year":1988}' $B/v1/me/age)" 200
ok "adult: everything shared, on, searchable" "$(j "d['band']=='adult' and all(d['profile']['share'].values()) and d['profile']['enabled'] and d['profile']['searchable']")" True
ok "adult: friend code issued, handle not pre-filled" "$(j "len(d['profile']['code'])==7 and d['profile']['handle'] is None")" True
CODE=$(j "d['profile']['code']")
ok "age is set once" "$(c $TA -X PUT -d '{"month":3,"year":2012}' $B/v1/me/age)" 400
ok "offensive handle refused" "$(c $TA -X PUT -d '{"handle":"sh1t_lord"}' $B/v1/friends/me)" 400
ok "handle chosen" "$(c $TA -X PUT -d '{"handle":"e2e_sunny"}' $B/v1/friends/me >/dev/null; j "d['handle'].startswith('e2e_sunny#')")" True
ok "handle change within 30 days refused" "$(c $TA -X PUT -d '{"handle":"e2e_other"}' $B/v1/friends/me)" 400
ok "share switch off" "$(c $TA -X PUT -d '{"share":{"workouts":false}}' $B/v1/friends/me >/dev/null; j "d['share']['workouts'] is False and d['share']['bests'] is True")" True
ok "unknown category refused" "$(c $TA -X PUT -d '{"share":{"calories":true}}' $B/v1/friends/me)" 400
ok "code rotates" "$(c $TA -X POST $B/v1/friends/code/rotate >/dev/null; j "d['code'] != '$CODE'")" True
ok "/me shows friends profile" "$(c $TA $B/v1/me >/dev/null; j "d['ageRequired'] is False and d['friends']['handle'].startswith('e2e_sunny#')")" True

ok "teen: age step" "$(c $TT -X PUT -d '{"month":6,"year":2011}' $B/v1/me/age >/dev/null; j "d['band']")" teen
ok "teen: search and score locked off" "$(j "d['profile']['searchable'] is False and d['profile']['share']['score'] is False and d['profile']['locks']==['searchable','share.score']")" True
ok "teen: search can't be turned on" "$(c $TT -X PUT -d '{"searchable":true}' $B/v1/friends/me)" 400
ok "teen: score can't be shared" "$(c $TT -X PUT -d '{"share":{"score":true}}' $B/v1/friends/me)" 400

# Under 13: a temporary Cognito user; the API must delete it and keep nothing.
EK="e2e-kid-$$@aerobeat-workouts.com"; PK="E2e-$(head -c 9 /dev/urandom | base64 | tr -d '/+=')9a"
$A cognito-idp admin-create-user --user-pool-id $POOL --username "$EK" --message-action SUPPRESS --user-attributes Name=email,Value="$EK" Name=email_verified,Value=true >/dev/null
$A cognito-idp admin-set-user-password --user-pool-id $POOL --username "$EK" --password "$PK" --permanent
TK=$(tok "$EK" "$PK"); AK=$(aid $TK)
ok "under 13: account removed" "$(c $TK -X PUT -d '{"month":1,"year":2017}' $B/v1/me/age >/dev/null; j "d")" "{'band': 'under13', 'removed': True}"
ok "under 13: Cognito user deleted" "$($A cognito-idp admin-get-user --user-pool-id $POOL --username "$EK" >/dev/null 2>&1 && echo exists || echo gone)" gone
ok "under 13: no athlete record" "$($A dynamodb get-item --table-name aerobeat-athletes --key "{\"athleteId\":{\"S\":\"$AK\"}}" --query Item --output text)" None
ok "under 13: no social profile" "$($A dynamodb get-item --table-name aerobeat-social --key "{\"pk\":{\"S\":\"ath#$AK\"},\"sk\":{\"S\":\"profile\"}}" --query Item --output text)" None
$A cognito-idp admin-delete-user --user-pool-id $POOL --username "$EK" 2>/dev/null

reset $AA; reset $AT
echo "E2E friends: $PASS passed, $FAIL failed"; [ "$FAIL" = 0 ]
