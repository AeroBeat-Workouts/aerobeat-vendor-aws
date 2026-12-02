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
read -r EA PA < <(acct 0); read -r ET PT < <(acct 2); read -r EB PB < <(acct 1)
TA=$(tok "$EA" "$PA"); TT=$(tok "$ET" "$PT"); TB=$(tok "$EB" "$PB")
PASS=0; FAIL=0; ok() { if [ "$2" = "$3" ]; then PASS=$((PASS+1)); echo "ok   $1"; else FAIL=$((FAIL+1)); echo "FAIL $1 (want $3, got $2)"; fi; }
c() { local t=$1; shift; curl -s -o /tmp/e2e.json -w "%{http_code}" -H "authorization: Bearer $t" -H 'content-type: application/json' "$@"; }
j() { python3 -c "import json,sys;d=json.load(open('/tmp/e2e.json'));print(eval(sys.argv[1]))" "$1"; }
aid() { curl -s -H "authorization: Bearer $1" $B/v1/me | python3 -c "import json,sys;print(json.load(sys.stdin)['athleteId'])"; }
AA=$(aid $TA); AT=$(aid $TT); AB=$(aid $TB)
# Remove an athlete's social profile and the unique keys it holds (code, handle).
reset() {
  for k in $($A dynamodb scan --table-name aerobeat-social --filter-expression "athleteId = :a" --expression-attribute-values "{\":a\":{\"S\":\"$1\"}}" --query 'Items[].pk.S' --output text); do
    $A dynamodb delete-item --table-name aerobeat-social --key "{\"pk\":{\"S\":\"$k\"},\"sk\":{\"S\":\"key\"}}"; done
  for sk in $($A dynamodb query --table-name aerobeat-social --key-condition-expression "pk = :p" --expression-attribute-values "{\":p\":{\"S\":\"ath#$1\"}}" --query 'Items[].sk.S' --output text); do
    $A dynamodb delete-item --table-name aerobeat-social --key "{\"pk\":{\"S\":\"ath#$1\"},\"sk\":{\"S\":\"$sk\"}}"; done; }
# Remove the test plays this script posts (e2e-friends-pl and the B song play).
unplay() { for sk in $($A dynamodb query --table-name aerobeat-activity --key-condition-expression "athleteId = :a AND sk >= :s" --expression-attribute-values "{\":a\":{\"S\":\"$1\"},\":s\":{\"S\":\"$STARTED\"}}" --query 'Items[].sk.S' --output text); do
  $A dynamodb delete-item --table-name aerobeat-activity --key "{\"athleteId\":{\"S\":\"$1\"},\"sk\":{\"S\":\"$sk\"}}"; done; }
STARTED=$(date -u +%Y-%m-%dT%H:%M:%S)
reset $AA; reset $AT; reset $AB

ok "/me: age required before setup" "$(c $TA $B/v1/me >/dev/null; j "d['ageRequired']")" True
ok "friends refused until age answered" "$(c $TA $B/v1/friends/me)" 403
ok "error code age_required" "$(j "d['code']")" age_required
ok "guest refused" "$(curl -s -o /dev/null -w %{http_code} $B/v1/friends/me)" 401
ok "adult: age step" "$(c $TA -X PUT -d '{"month":3,"year":1988}' $B/v1/me/age)" 200
ok "adult: everything shared, on, searchable" "$(j "d['band']=='adult' and all(d['profile']['share'].values()) and d['profile']['enabled'] and d['profile']['searchable']")" True
ok "adult: friend code issued, handle not pre-filled" "$(j "len(d['profile']['code'])==7 and d['profile']['handle'] is None")" True
CODE=$(j "d['profile']['code']")
ok "adult: age may be repeated" "$(c $TA -X PUT -d '{"month":3,"year":1988}' $B/v1/me/age)" 200
ok "adult: repeat preserves band and friend code" "$(j "d['band']=='adult' and d['profile']['code']=='$CODE'")" True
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

# Slice 3: the friend graph between A (adult), B (adult) and T (teen).
c $TB -X PUT -d '{"month":5,"year":1992}' $B/v1/me/age >/dev/null; c $TB -X PUT -d '{"handle":"e2e_bravo"}' $B/v1/friends/me >/dev/null; HB=$(j "d['handle']")
CA=$(c $TA $B/v1/friends/me >/dev/null; j "d['code']"); CT=$(c $TT $B/v1/friends/me >/dev/null; j "d['code']")
ok "B requests A by code" "$(c $TB -X POST -d "{\"code\":\"$CA\"}" $B/v1/friends/requests >/dev/null; j "d")" "{'sent': True}"
ok "A sees the request" "$(c $TA $B/v1/friends >/dev/null; j "[x['athleteId'] for x in d['incoming']]==['$AB']")" True
ok "A accepts" "$(c $TA -X POST $B/v1/friends/requests/$AB/accept)" 200
ok "both are friends" "$(c $TA $B/v1/friends >/dev/null; a=$(j "[x['athleteId'] for x in d['friends']]"); c $TB $B/v1/friends >/dev/null; echo "$a $(j "[x['athleteId'] for x in d['friends']]")")" "['$AB'] ['$AA']"
ok "friend list shows handle only" "$(c $TA $B/v1/friends >/dev/null; j "sorted(d['friends'][0].keys())==['active','athleteId','handle','since'] and d['friends'][0]['handle']=='$HB'")" True
ok "teen adds A by code" "$(c $TT -X POST -d "{\"code\":\"$CA\"}" $B/v1/friends/requests >/dev/null; j "d['sent']")" True
ok "teen can't search handles" "$(c $TT -X POST -d "{\"handle\":\"$HB\"}" $B/v1/friends/requests)" 400
ok "A can't find the teen by handle" "$(c $TA -X POST -d "{\"handle\":\"$(c $TT $B/v1/friends/me >/dev/null; j "d['handle']")\"}" $B/v1/friends/requests >/dev/null; c $TT $B/v1/friends >/dev/null; j "len(d['incoming'])")" 0
ok "invite link created" "$(c $TA -X POST $B/v1/friends/invites >/dev/null; j "d['url'].startswith('https://www.aerobeat-workouts.com/f/')")" True
ok "B blocks A: friendship gone" "$(c $TB -X POST $B/v1/friends/$AA/block >/dev/null; c $TA $B/v1/friends >/dev/null; j "[x['athleteId'] for x in d['friends']]")" "[]"
ok "A's request to B answers sent" "$(c $TA -X POST -d "{\"handle\":\"$HB\"}" $B/v1/friends/requests >/dev/null; j "d")" "{'sent': True}"
ok "B sees nothing from A" "$(c $TB $B/v1/friends >/dev/null; j "len(d['incoming'])==0 and d['blocked']==['$AA']")" True
ok "unknown code answers sent" "$(c $TB -X DELETE $B/v1/friends/$AA/block >/dev/null; c $TB -X POST -d '{"code":"ZZZZ-ZZ"}' $B/v1/friends/requests >/dev/null; j "d")" "{'sent': True}"
ok "report refused with bad reason" "$(c $TB -X POST -d "{\"athlete\":\"$AA\",\"reason\":\"spam\"}" $B/v1/reports)" 400

# Slice 4: summaries, feed, reactions, news (A and B friends again).
c $TA -X POST -d "{\"code\":\"$(c $TB $B/v1/friends/me >/dev/null; j "d['code']")\"}" $B/v1/friends/requests >/dev/null
c $TB -X POST $B/v1/friends/requests/$AA/accept >/dev/null
ok "A and B friends again" "$(c $TA $B/v1/friends >/dev/null; j "[x['athleteId'] for x in d['friends']]==['$AB']")" True
c $TA -X POST -d '{"kind":"playlist_play","playlist":"e2e-friends-pl","completed":true,"durationSec":1200,"score":{"points":40000}}' $B/v1/activity >/dev/null
ok "B plays a song" "$(c $TB -X POST -d '{"kind":"song_play","song":"beatsaver:562b2","durationSec":180,"completed":true,"calories":30,"input":"vr","score":{"points":5000}}' $B/v1/activity)" 201
EV=$(python3 -c "import hashlib,base64,sys;print(base64.urlsafe_b64encode(hashlib.sha256(sys.argv[1].encode()).digest()).decode().rstrip('=')[:12])" "$(j "d['id']")")
c $TB -X POST -d '{"kind":"playlist_play","playlist":"e2e-friends-pl"}' $B/v1/activity >/dev/null
ok "B's partial run accepted (v3)" "$(c $TB -X POST -d '{"kind":"playlist_play","playlist":"e2e-friends-pl","completed":true,"partial":true,"durationSec":1200,"score":{"points":99000}}' $B/v1/activity)" 201
ok "B beats A's best (full play)" "$(c $TB -X POST -d '{"kind":"playlist_play","playlist":"e2e-friends-pl","completed":true,"partial":false,"durationSec":1200,"score":{"points":48200}}' $B/v1/activity)" 201
ok "A sees B's card: streak, week, best" "$(c $TA $B/v1/friends/view >/dev/null; j "d['cards'][0]['streakDays']==1 and d['cards'][0]['week']['songs']==1 and d['cards'][0]['bests']['e2e-friends-pl']['points']==48200")" True
ok "no calories, input or timestamps leak" "$(python3 -c "import re;t=open('/tmp/e2e.json').read();print(not re.search(r'calories|\"input\"|\"at\"|\\d{4}-\\d\\d-\\d\\dT\\d\\d:',t))")" True
ok "weekly card: self first, total" "$(j "d['week']['rows'][0]['self'] and d['week']['total']==3")" True
ok "playlist view: B's best" "$(c $TA $B/v1/friends/playlist/e2e-friends-pl >/dev/null; j "d['mine']['points']==40000 and d['friends'][0]['points']==48200")" True
ok "news: B beat your best" "$(c $TA $B/v1/friends/news >/dev/null; j "any(l['kind']=='friend_beat_your_best' for l in d['lines'])")" True
ok "feed shows B's workout" "$(c $TA $B/v1/friends/feed >/dev/null; j "any(i['id']=='$EV' for i in d['items'])")" True
RP="$B/v1/friends/feed/$AB/$(python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1],safe=''))" "$EV")/reaction"
ok "bad emoji refused" "$(c $TA -X PUT -d '{"emoji":"poop"}' "$RP")" 400
ok "A reacts fire" "$(c $TA -X PUT -d '{"emoji":"fire"}' "$RP" >/dev/null; j "d['reaction']")" fire
ok "B sees A's reaction on own workout" "$(c $TB $B/v1/friends/feed >/dev/null; j "[r['emoji'] for i in d['items'] if i['id']=='$EV' for r in i['reactions']]")" "['fire']"
ok "B turns off workouts: feed hides" "$(c $TB -X PUT -d '{"share":{"workouts":false}}' $B/v1/friends/me >/dev/null; c $TA $B/v1/friends/feed >/dev/null; j "any(i['athleteId']=='$AB' for i in d['items'])")" False
ok "trends: paid B sees weeks" "$(c $TB $B/v1/me/trends >/dev/null; j "len(d['weeks'])>=1")" True
read -r EF PF < <(acct 3); TF=$(tok "$EF" "$PF")
ok "trends: free athlete refused" "$(c $TF $B/v1/me/trends)" 403

# Slice 6: notifications (sending is off: nothing leaves AWS).
ok "notify defaults" "$(c $TA $B/v1/notify/me >/dev/null; j "d['email']['friend_request'] and not d['email']['weekly_digest'] and d['sms']['on'] is False")" True
ok "teen: SMS not offered" "$(c $TT $B/v1/notify/me >/dev/null; j "d['sms']['available'] is False and d['consentText'] is None")" True
ok "SMS needs consent" "$(c $TA -X POST -d '{"phone":"4155552671"}' $B/v1/notify/sms/start)" 400
ok "SMS start needs a time zone" "$(c $TA -X POST -d '{"phone":"4155552671","consent":true}' $B/v1/notify/sms/start)" 400
ok "SMS start (not sent: off)" "$(c $TA -X POST -d '{"phone":"4155552671","consent":true,"tz":"America/Chicago"}' $B/v1/notify/sms/start >/dev/null; j "d['sent']")" False
ok "wrong code refused" "$(c $TA -X POST -d '{"code":"999999x"}' $B/v1/notify/sms/confirm)" 400
ok "email switch and time zone" "$(c $TA -X PUT -d '{"email":{"weekly_digest":true},"tz":"America/Chicago"}' $B/v1/notify/me >/dev/null; j "d['email']['weekly_digest'] and d['tz']=='America/Chicago'")" True
ok "alerts count" "$(c $TA $B/v1/notify/alerts)" 200
$A dynamodb delete-item --table-name aerobeat-social --key "{\"pk\":{\"S\":\"ath#$AA\"},\"sk\":{\"S\":\"smspending\"}}"

ok "self-service delete" "$(c $TB -X DELETE $B/v1/friends/me)" 200
ok "deleted: gone from A's list, age kept" "$(c $TA $B/v1/friends >/dev/null; a=$(j "len(d['friends'])"); c $TB $B/v1/me >/dev/null; echo "$a $(j "d['ageRequired']")")" "0 False"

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

# Slice 7 (safe live parts; the Stripe credit journey runs in unit tests with a fake clock):
# a brand-new account adding A by invite link is recorded as A's referral; nightly job runs.
EN="e2e-new-$$@aerobeat-workouts.com"
$A cognito-idp admin-create-user --user-pool-id $POOL --username "$EN" --message-action SUPPRESS --user-attributes Name=email,Value="$EN" Name=email_verified,Value=true >/dev/null
$A cognito-idp admin-set-user-password --user-pool-id $POOL --username "$EN" --password "$PK" --permanent
TN=$(tok "$EN" "$PK"); AN=$(aid $TN)
c $TN -X PUT -d '{"month":2,"year":1995}' $B/v1/me/age >/dev/null
LINK=$(c $TA -X POST $B/v1/friends/invites >/dev/null; j "d['token']")
ok "new account adds A by invite" "$(c $TN -X POST -d "{\"invite\":\"$LINK\"}" $B/v1/friends/requests >/dev/null; j "d['sent']")" True
ok "A has one referral, joined" "$(c $TA $B/v1/friends/referrals >/dev/null; j "[r['state'] for r in d['referrals']]")" "['joined']"
ok "nightly job runs" "$($A lambda invoke --function-name aerobeat-api --payload '{"job":"nightly"}' --cli-binary-format raw-in-base64-out /tmp/nightly.json >/dev/null && python3 -c "import json;print('referrals' in json.load(open('/tmp/nightly.json')))")" True
reset $AN; $A dynamodb delete-item --table-name aerobeat-social --key "{\"pk\":{\"S\":\"ref#$AN\"},\"sk\":{\"S\":\"ref\"}}"
SUBN=$($A cognito-idp admin-get-user --user-pool-id $POOL --username "$EN" --query "UserAttributes[?Name=='sub'].Value" --output text)
$A dynamodb delete-item --table-name aerobeat-athletes --key "{\"athleteId\":{\"S\":\"$AN\"}}"; $A dynamodb delete-item --table-name aerobeat-athletes --key "{\"athleteId\":{\"S\":\"ident#cognito:$SUBN\"}}"
$A dynamodb delete-item --table-name aerobeat-athletes --key "{\"athleteId\":{\"S\":\"email#$EN\"}}"
$A cognito-idp admin-delete-user --user-pool-id $POOL --username "$EN" 2>/dev/null

reset $AA; reset $AT; reset $AB; unplay $AA; unplay $AB
for sk in $($A dynamodb query --table-name aerobeat-social --key-condition-expression "pk = :p" --expression-attribute-values '{":p":{"S":"notifyq"}}' --query 'Items[].sk.S' --output text); do
  case "$sk" in *"#$AA"|*"#$AB"|*"#$AT") $A dynamodb delete-item --table-name aerobeat-social --key "{\"pk\":{\"S\":\"notifyq\"},\"sk\":{\"S\":\"$sk\"}}";; esac; done
echo "E2E friends: $PASS passed, $FAIL failed"; [ "$FAIL" = 0 ]
