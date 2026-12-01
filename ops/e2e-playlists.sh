#!/usr/bin/env bash
# Live E2E for tiers v2 slice 2 (playlists, daily, archive, library) against the deployed
# API with real Cognito test users. Cleans up everything it creates.
set -uo pipefail
export AWS_PROFILE=aerobeat AWS_REGION=us-east-1 AWS_PAGER=""; A="${AWS:-aws}"
POOL=us-east-1_5vfqfRKzQ; CID=5muqonff85cduklpdd0941qftn; B=https://api.aerobeat-workouts.com
flows() { $A cognito-idp update-user-pool-client --user-pool-id $POOL --client-id $CID --client-name aerobeat-game --allowed-o-auth-flows code --allowed-o-auth-flows-user-pool-client --allowed-o-auth-scopes openid email profile --supported-identity-providers COGNITO Google --callback-urls https://aerobeat-workouts.com/auth/callback https://www.aerobeat-workouts.com/auth/callback http://localhost:5173/auth/callback --logout-urls https://aerobeat-workouts.com/ https://www.aerobeat-workouts.com/ http://localhost:5173/ --read-attributes email email_verified custom:tier --write-attributes email --explicit-auth-flows ALLOW_REFRESH_TOKEN_AUTH ALLOW_USER_SRP_AUTH $1 --prevent-user-existence-errors ENABLED --enable-token-revocation --access-token-validity 60 --id-token-validity 60 --refresh-token-validity 30 --token-validity-units AccessToken=minutes,IdToken=minutes,RefreshToken=days >/dev/null; }
mkuser() { local e="pico-test+$1$(date +%s)@aerobeat-workouts.com" pw="T$(head -c 18 /dev/urandom | base64 | tr -d '/+=')!9"
  $A cognito-idp admin-create-user --user-pool-id $POOL --username "$e" --user-attributes Name=email,Value="$e" Name=email_verified,Value=true --message-action SUPPRESS >/dev/null
  $A cognito-idp admin-set-user-password --user-pool-id $POOL --username "$e" --password "$pw" --permanent
  echo "$e $($A cognito-idp admin-initiate-auth --user-pool-id $POOL --client-id $CID --auth-flow ADMIN_USER_PASSWORD_AUTH --auth-parameters USERNAME="$e",PASSWORD="$pw" --query AuthenticationResult.IdToken --output text)"; }
PASS=0; FAIL=0; ok() { if [ "$2" = "$3" ]; then PASS=$((PASS+1)); echo "ok   $1"; else FAIL=$((FAIL+1)); echo "FAIL $1 (want $3, got $2)"; fi; }
c() { curl -s -o /tmp/e2e.json -w "%{http_code}" "$@"; }
j() { python3 -c "import json,sys;d=json.load(open('/tmp/e2e.json'));print(eval(sys.argv[1]))" "$1"; }
flows ALLOW_ADMIN_USER_PASSWORD_AUTH
read FE FT < <(mkuser free); read PE PT < <(mkuser paid)
ADM=$($A secretsmanager get-secret-value --secret-id aerobeat-admin-token --query SecretString --output text)
c >/dev/null -H "authorization: Bearer $PT" $B/v1/me; c >/dev/null -H "authorization: Bearer $FT" $B/v1/me
c >/dev/null -X POST -H "authorization: Bearer $ADM" -H 'content-type: application/json' -d '{"tier":"paid","reason":"e2e"}' "$B/v1/admin/athletes/$(python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1]))" "$PE")/tier"
c >/dev/null -H "authorization: Bearer $PT" $B/v1/me
TODAY=$(c -H "authorization: Bearer $ADM" $B/v1/admin/calendar >/dev/null; j "d['today']")
YDAY=$(date -u -d "$TODAY -1 day" +%F); OLD=$(date -u -d "$TODAY -3 day" +%F); FUT=$(date -u -d "$TODAY +40 day" +%F)
H=(-H "authorization: Bearer $ADM" -H 'content-type: application/json' -H 'x-aerobeat-actor: e2e')
# Follows the real hand-off: curator check+submit, reviewer check+approve, then schedule.
# Length/BPM rules are relaxed for these one-song test playlists via settings (restored below).
SET0=$(c -H "authorization: Bearer $ADM" $B/v1/admin/settings >/dev/null; j "json.dumps({k:d[k] for k in ['daily.minMinutes','daily.maxMinutes','daily.minSongs']})")
c "${H[@]}" -X PUT -d '{"changes":{"daily.minMinutes":0,"daily.maxMinutes":600,"daily.minSongs":1},"reason":"playlists e2e"}' $B/v1/admin/settings >/dev/null
st() { c -H "authorization: Bearer $ADM" -H 'content-type: application/json' -H "x-aerobeat-actor: $1" -X POST -d "$3" $B/v1/admin/playlists/$2/status; }
chk() { c -H "authorization: Bearer $ADM" -H "x-aerobeat-actor: $1" -X POST $B/v1/admin/playlists/$2/check >/dev/null; }
mk() { c "${H[@]}" -X POST -d "{\"id\":\"$1\",\"title\":\"E2E $1\",\"songs\":[{\"provider\":\"beatsaver\",\"mapId\":\"$2\"}]}" $B/v1/admin/playlists >/dev/null
  chk curator $1; st curator $1 '{"to":"submitted"}' >/dev/null
  chk reviewer $1; st reviewer $1 '{"to":"approved","evidence":"e2e"}' >/dev/null
  st reviewer $1 '{"to":"derrick_pending"}' >/dev/null
  st admin $1 "{\"to\":\"scheduled\",\"date\":\"$3\"}"; }
ok "schedule oldest playlist (fallback daily)" "$(mk e2e-first-$$ 8f6a $OLD)" 200
ok "schedule past playlist"   "$(mk e2e-old-$$ 562b2 $YDAY)" 200
ok "schedule future playlist" "$(mk e2e-fut-$$ 3cf5 $FUT)" 200
ok "skip review refused" "$(c "${H[@]}" -X POST -d '{"id":"e2e-skip-'$$'","title":"x","songs":[{"provider":"beatsaver","mapId":"1"}]}' $B/v1/admin/playlists >/dev/null; c "${H[@]}" -X POST -d "{\"to\":\"scheduled\",\"date\":\"$FUT\"}" $B/v1/admin/playlists/e2e-skip-$$/status)" 400
ok "guest daily"           "$(c $B/v1/playlists/daily)" 200
ok "daily falls back to oldest" "$(j "d['id']")" "e2e-first-$$"
ok "free archive locked"   "$(c -H "authorization: Bearer $FT" $B/v1/playlists)" 403
ok "paid archive"          "$(c -H "authorization: Bearer $PT" $B/v1/playlists)" 200
ok "archive has past"      "$(j "any(p['id']=='e2e-old-$$' for p in d['playlists'])")" True
ok "archive hides future"  "$(j "any(p['id']=='e2e-fut-$$' for p in d['playlists'])")" False
ok "paid playlist pick free" "$(c -X POST -H "authorization: Bearer $PT" -H 'content-type: application/json' -d '{"provider":"beatsaver","mapId":"562b2","via":"playlist"}' $B/v1/picks >/dev/null; j "d['counted']")" False
ok "free archive pick refused" "$(c -X POST -H "authorization: Bearer $FT" -H 'content-type: application/json' -d '{"provider":"beatsaver","mapId":"562b2","via":"playlist"}' $B/v1/picks)" 403
ok "paid library"          "$(c -H "authorization: Bearer $PT" $B/v1/library >/dev/null; j "[s['song'] for s in d['songs']]")" "['beatsaver:562b2']"
ok "paid package for archive song" "$(curl -s -o /dev/null -w %{http_code} --compressed -H 'accept-encoding: gzip' -H "authorization: Bearer $PT" $B/v1/maps/beatsaver/562b2/package)" 200
ok "paid package outside library/playlists" "$(curl -s -o /dev/null -w %{http_code} --compressed -H 'accept-encoding: gzip' -H "authorization: Bearer $PT" $B/v1/maps/beatsaver/562b6/package)" 403
ok "guest package for daily song" "$(curl -s -o /dev/null -w %{http_code} --compressed -H 'accept-encoding: gzip' $B/v1/maps/beatsaver/8f6a/package)" 200
# Large package: 5038's bundle is ~5 MB raw (over 6 MB as base64) and used to fail with
# Lambda's 413. It must serve, with and without the client asking for gzip.
ok "large package (no accept-encoding)" "$(curl -s -o /dev/null -w %{http_code} -H "authorization: Bearer $ADM" $B/v1/maps/beatsaver/5038/package)" 200
ok "large package decodes" "$(curl -s --compressed -H "authorization: Bearer $ADM" $B/v1/maps/beatsaver/5038/package | python3 -c "import json,sys;print(len(json.load(sys.stdin)['packages']))")" 5

# --- slice 3: activity profile, stats, For You ---
act() { c -X POST -H "authorization: Bearer $1" -H 'content-type: application/json' -d "$2" $B/v1/activity; }
ok "activity song_play"      "$(act $PT '{"kind":"song_play","song":"beatsaver:562b2","mode":"boxing","input":"webcam","durationSec":95,"completed":true,"score":{"points":12000,"accuracy":0.91}}')" 201
ok "activity playlist_play"  "$(act $PT "{\"kind\":\"playlist_play\",\"playlist\":\"e2e-old-$$\",\"input\":\"vr\"}")" 201
ok "activity free athlete"   "$(act $FT "{\"kind\":\"playlist_play\",\"playlist\":\"e2e-first-$$\"}")" 201
ok "activity bad kind"       "$(act $PT '{"kind":"teleport"}')" 400
ok "activity guest"          "$(c -X POST -H 'content-type: application/json' -d '{"kind":"song_play","song":"x"}' $B/v1/activity)" 401
ok "For You (paid)"          "$(c -H "authorization: Bearer $PT" $B/v1/playlists/mine)" 200
ok "For You name"            "$(j "d['name']")" "For You"
ok "For You slots"           "$(j "[x['slot'] for x in d['playlists']]")" "['recommended', 'popular', 'new_to_you']"
ok "New To You is unplayed"  "$(j "[x['playlist']['id'] for x in d['playlists'] if x['slot']=='new_to_you'][0] != 'e2e-old-$$'")" True
ok "For You locked for free" "$(c -H "authorization: Bearer $FT" $B/v1/playlists/mine)" 403
ok "admin stats"             "$(c -H "authorization: Bearer $ADM" $B/v1/admin/stats)" 200
ok "stats counted events"    "$(j "d['events'] >= 3 and d['byInput'].get('webcam',0) >= 1")" True

# cleanup
c "${H[@]}" -X PUT -d "{\"changes\":$SET0,\"reason\":\"playlists e2e done\"}" $B/v1/admin/settings >/dev/null
for id in e2e-first-$$ e2e-old-$$ e2e-fut-$$ e2e-skip-$$; do $A dynamodb delete-item --table-name aerobeat-meta --key "{\"pk\":{\"S\":\"playlist#$id\"}}"; done
for d in $OLD $YDAY $FUT; do v=$($A dynamodb get-item --table-name aerobeat-meta --key "{\"pk\":{\"S\":\"daily#$d\"}}" --query Item.playlistId.S --output text); case "$v" in e2e-*) $A dynamodb delete-item --table-name aerobeat-meta --key "{\"pk\":{\"S\":\"daily#$d\"}}";; esac; done
for e in "$FE" "$PE"; do
  aid=$($A dynamodb get-item --table-name aerobeat-athletes --key "{\"athleteId\":{\"S\":\"email#$(echo $e | tr A-Z a-z)\"}}" --query Item.target.S --output text)
  sub=$($A cognito-idp admin-get-user --user-pool-id $POOL --username "$e" --query "UserAttributes[?Name=='sub'].Value|[0]" --output text)
  $A cognito-idp admin-delete-user --user-pool-id $POOL --username "$e"
  for k in "$aid" "ident#cognito:$sub" "email#$(echo $e | tr A-Z a-z)"; do $A dynamodb delete-item --table-name aerobeat-athletes --key "{\"athleteId\":{\"S\":\"$k\"}}"; done
  for k in $($A dynamodb scan --table-name aerobeat-meta --query "Items[?contains(pk.S,'$aid')].pk.S" --output text); do $A dynamodb delete-item --table-name aerobeat-meta --key "{\"pk\":{\"S\":\"$k\"}}"; done
  for sk in $($A dynamodb query --table-name aerobeat-activity --key-condition-expression "athleteId = :a" --expression-attribute-values "{\":a\":{\"S\":\"$aid\"}}" --query 'Items[].sk.S' --output text); do $A dynamodb delete-item --table-name aerobeat-activity --key "{\"athleteId\":{\"S\":\"$aid\"},\"sk\":{\"S\":\"$sk\"}}"; done
done
$A dynamodb delete-item --table-name aerobeat-meta --key '{"pk":{"S":"pop#30d"}}'
flows ""; echo "E2E playlists: $PASS passed, $FAIL failed"; [ "$FAIL" = 0 ]
