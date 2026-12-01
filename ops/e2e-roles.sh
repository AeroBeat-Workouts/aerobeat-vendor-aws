#!/usr/bin/env bash
# Live E2E: dev/admin roles and devMode on GET /v1/me, using the stored dev accounts
# (Secrets Manager aerobeat-dev-accounts; pico copy ~/.aerobeat/dev-accounts).
set -uo pipefail
export AWS_PROFILE=aerobeat AWS_REGION=us-east-1 AWS_PAGER=""; A="${AWS:-aws}"; B=https://api.aerobeat-workouts.com
S=$($A secretsmanager get-secret-value --secret-id aerobeat-dev-accounts --query SecretString --output text)
CID=$(echo "$S" | python3 -c "import json,sys;print(json.load(sys.stdin)['clientId'])")
read -r E P < <(echo "$S" | python3 -c "import json,sys;a=json.load(sys.stdin)['accounts'][0];print(a['email'],a['password'])")
TOK=$($A cognito-idp initiate-auth --client-id $CID --auth-flow USER_PASSWORD_AUTH --auth-parameters USERNAME="$E",PASSWORD="$P" --query AuthenticationResult.IdToken --output text)
ADM=$($A secretsmanager get-secret-value --secret-id aerobeat-admin-token --query SecretString --output text)
PASS=0; FAIL=0; ok() { if [ "$2" = "$3" ]; then PASS=$((PASS+1)); echo "ok   $1"; else FAIL=$((FAIL+1)); echo "FAIL $1 (want $3, got $2)"; fi; }
me() { curl -s -H "authorization: Bearer $TOK" $B/v1/me | python3 -c "import json,sys;d=json.load(sys.stdin);print(d['$1'])"; }
ok "dev account signs in via dev client" "$([ -n "$TOK" ] && echo yes)" yes
ok "devMode on" "$(me devMode)" True
ok "roles" "$(me roles)" "['dev']"
ok "dev cannot set roles" "$(curl -s -o /dev/null -w %{http_code} -X POST -H "authorization: Bearer $TOK" -H 'content-type: application/json' -d '{"roles":["admin"],"reason":"x"}' "$B/v1/admin/athletes/$(python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1]))" "$E")/roles")" 403
ok "bad role refused" "$(curl -s -o /dev/null -w %{http_code} -X POST -H "authorization: Bearer $ADM" -H 'content-type: application/json' -d '{"roles":["root"],"reason":"x"}' "$B/v1/admin/athletes/derrickbarra%40gmail.com/roles")" 400
ok "password sign-in disabled on the game client" "$($A cognito-idp initiate-auth --client-id 5muqonff85cduklpdd0941qftn --auth-flow USER_PASSWORD_AUTH --auth-parameters USERNAME="$E",PASSWORD="$P" 2>&1 | grep -c InvalidParameterException)" 1
echo "E2E roles: $PASS passed, $FAIL failed"; [ "$FAIL" = 0 ]
