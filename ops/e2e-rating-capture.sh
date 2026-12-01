#!/usr/bin/env bash
# Live E2E: athlete rating (song_play v2, GET /v1/rating, history, claim) and Capture Data
# (presigned upload to S3, idempotent complete, list, download, opt-out). Uses dev2 and
# resets its rating/prefs/captures/activity afterwards.
set -uo pipefail
export AWS_PROFILE=aerobeat AWS_REGION=us-east-1 AWS_PAGER=""; A="${AWS:-aws}"; B=https://api.aerobeat-workouts.com
S=$($A secretsmanager get-secret-value --secret-id aerobeat-dev-accounts --query SecretString --output text)
CID=$(echo "$S" | python3 -c "import json,sys;print(json.load(sys.stdin)['clientId'])")
read -r E P < <(echo "$S" | python3 -c "import json,sys;a=json.load(sys.stdin)['accounts'][1];print(a['email'],a['password'])")
TOK=$($A cognito-idp initiate-auth --client-id $CID --auth-flow USER_PASSWORD_AUTH --auth-parameters USERNAME="$E",PASSWORD="$P" --query AuthenticationResult.IdToken --output text)
AID=$(curl -s -H "authorization: Bearer $TOK" $B/v1/me | python3 -c "import json,sys;print(json.load(sys.stdin)['athleteId'])")
PASS=0; FAIL=0; ok() { if [ "$2" = "$3" ]; then PASS=$((PASS+1)); echo "ok   $1"; else FAIL=$((FAIL+1)); echo "FAIL $1 (want $3, got $2)"; fi; }
c() { curl -s -o /tmp/e2e.json -w "%{http_code}" -H "authorization: Bearer $TOK" -H 'content-type: application/json' "$@"; }
j() { python3 -c "import json,sys;d=json.load(open('/tmp/e2e.json'));print(eval(sys.argv[1]))" "$1"; }
clean() {
  $A dynamodb delete-item --table-name aerobeat-meta --key "{\"pk\":{\"S\":\"rating#$AID\"}}"
  for sk in $($A dynamodb query --table-name aerobeat-activity --key-condition-expression "athleteId = :a" --expression-attribute-values "{\":a\":{\"S\":\"$AID\"}}" --query 'Items[].sk.S' --output text); do $A dynamodb delete-item --table-name aerobeat-activity --key "{\"athleteId\":{\"S\":\"$AID\"},\"sk\":{\"S\":\"$sk\"}}"; done
  $A s3 rm --recursive --quiet s3://aerobeat-charts-843645575621/captures/$AID/
  c -X PUT -d '{"captureOptOut":false}' $B/v1/me/prefs >/dev/null; }
clean
ok "claim on a fresh account" "$(c -X POST -d '{"ratings":{"boxing-webcam":{"R":9,"sigma":0.1,"sections":3}}}' $B/v1/rating/claim)" 200
ok "claim bounded (R<=6.5, sigma>=0.5)" "$(j "[d['ratings']['boxing-webcam']['R'],d['ratings']['boxing-webcam']['sigma']]")" "[6.5, 0.5]"
ok "second claim refused" "$(c -X POST -d '{"ratings":{"flow-vr":{"R":3,"sigma":1}}}' $B/v1/rating/claim)" 400
PLAY='{"kind":"song_play","song":"beatsaver:562b2","mode":"flow","input":"vr","ratingKey":"flow-vr","durationSec":180,"accuracy":91,"avgStars":4,"sections":[{"stars":4,"notes":24,"s":0.95},{"stars":4,"notes":24,"s":0.92},{"stars":5,"notes":30,"s":0.88}]}'
ok "song_play v2 accepted" "$(c -X POST -d "$PLAY" $B/v1/activity)" 201
ok "returns updated flow-vr rating" "$(j "d['rating']['ratings']['flow-vr']['R'] > 2")" True
ok "score is 0-100" "$(j "0 <= d['rating']['score'] <= 100")" True
ok "GET /v1/rating" "$(c $B/v1/rating >/dev/null; j "d['ratings']['flow-vr'] is not None and d['ratings']['boxing-webcam']['R']==6.5")" True
ok "history (paid)" "$(c "$B/v1/rating/history?days=90" >/dev/null; j "len(d['points'])")" 1
ok "bad ratingKey refused" "$(c -X POST -d '{"kind":"song_play","song":"x","ratingKey":"nope"}' $B/v1/activity)" 400
ok "/me capture on by default" "$(c $B/v1/me >/dev/null; j "d['capture']")" True
printf '{"v":1}\n' > /tmp/cap.bin; head -c 200000 /dev/urandom >> /tmp/cap.bin; gzip -kf /tmp/cap.bin
ok "capture over 10 MB refused" "$(c -X POST -d '{"bytes":11000000}' $B/v1/captures)" 400
ok "capture: get upload URL" "$(c -X POST -d "{\"bytes\":$(stat -c%s /tmp/cap.bin.gz)}" $B/v1/captures)" 201
CAP=$(j "d['captureId']"); URL=$(j "d['uploadUrl']")
ok "PUT with a different size refused by S3" "$(head -c 500 /dev/urandom > /tmp/cap.small; curl -s -o /dev/null -w %{http_code} -X PUT -H 'content-type: application/octet-stream' --data-binary @/tmp/cap.small "$URL")" 403
ok "PUT capture straight to S3" "$(curl -s -o /dev/null -w %{http_code} -X PUT -H 'content-type: application/octet-stream' -H 'Origin: https://www.aerobeat-workouts.com' --data-binary @/tmp/cap.bin.gz "$URL")" 200
DONE="{\"map\":\"beatsaver:562b2\",\"mode\":\"flow\",\"input\":\"vr\",\"durationSec\":180,\"bytes\":$(stat -c%s /tmp/cap.bin.gz)}"
ok "complete" "$(c -X POST -d "$DONE" $B/v1/captures/$CAP/complete)" 201
ok "complete retry is safe" "$(c -X POST -d "$DONE" $B/v1/captures/$CAP/complete >/dev/null; j "d.get('repeat')")" True
ok "list by map" "$(c "$B/v1/captures?map=beatsaver:562b2" >/dev/null; j "len(d['captures'])")" 1
ok "download matches upload" "$(c $B/v1/captures/$CAP >/dev/null; curl -s "$(j "d['downloadUrl']")" | cmp -s - /tmp/cap.bin.gz && echo same)" same
ok "opt out" "$(c -X PUT -d '{"captureOptOut":true}' $B/v1/me/prefs)" 200
ok "/me capture off" "$(c $B/v1/me >/dev/null; j "d['capture']")" False
ok "capture refused when opted out" "$(c -X POST -d '{"bytes":100}' $B/v1/captures)" 403
ok "community: punches recorded" "$(c -X POST -d '{"kind":"song_play","song":"beatsaver:562b2","playlist":"e2e-pl","durationSec":120,"punches":250,"region":"US","mode":"boxing"}' $B/v1/activity)" 201
$A dynamodb delete-item --table-name aerobeat-meta --key '{"pk":{"S":"pop#community7d"}}'
ok "community global totals" "$(curl -s -o /tmp/e2e.json -w %{http_code} "$B/v1/community?playlist=e2e-pl&region=US")" 200
ok "community playlist athletes; small region hidden" "$(j "d['playlist']['athletes'] >= 1 and d['region'].get('hidden') is True")" True
clean; $A dynamodb delete-item --table-name aerobeat-meta --key '{"pk":{"S":"pop#community7d"}}'; rm -f /tmp/cap.bin /tmp/cap.bin.gz /tmp/cap.small
echo "E2E rating+capture: $PASS passed, $FAIL failed"; [ "$FAIL" = 0 ]
