#!/usr/bin/env bash
# Live E2E: My Music (plan aerobeat-web-assembly/.plans/2026-12-02-my-music.md) on the deployed API.
# A throwaway paid athlete uploads a file (presigned PUT straight to S3) and adds a YouTube link
# (home-network relay on spark-d); the GPU workers generate the charts; the package and the
# athlete's own audio come back and match. A throwaway free friend can't upload, but plays a
# playlist the paid athlete shared. Limits refuse. Cleans up everything it creates unless KEEP=1.
#   AWS_PROFILE=aerobeat ops/e2e-music.sh [youtubeVideoId]
# The upload is a synthesized beat track made here (we own it); the YouTube video defaults to one
# the relay has fetched before.
set -uo pipefail
export AWS_PROFILE=aerobeat AWS_REGION=us-east-1 AWS_PAGER=""; A="${AWS:-aws}"
POOL=us-east-1_5vfqfRKzQ; CID=5muqonff85cduklpdd0941qftn; B=https://api.aerobeat-workouts.com
YT="${1:-9bZkp7q19f0}"; W=$(mktemp -d); KEEP="${KEEP:-0}"
flows() { $A cognito-idp update-user-pool-client --user-pool-id $POOL --client-id $CID --client-name aerobeat-game --allowed-o-auth-flows code --allowed-o-auth-flows-user-pool-client --allowed-o-auth-scopes openid email profile --supported-identity-providers COGNITO Google --callback-urls https://aerobeat-workouts.com/auth/callback https://www.aerobeat-workouts.com/auth/callback http://localhost:5173/auth/callback --logout-urls https://aerobeat-workouts.com/ https://www.aerobeat-workouts.com/ http://localhost:5173/ --read-attributes email email_verified custom:tier --write-attributes email --explicit-auth-flows ALLOW_REFRESH_TOKEN_AUTH ALLOW_USER_SRP_AUTH $1 --prevent-user-existence-errors ENABLED --enable-token-revocation --access-token-validity 60 --id-token-validity 60 --refresh-token-validity 30 --token-validity-units AccessToken=minutes,IdToken=minutes,RefreshToken=days >/dev/null; }
mkuser() { local e="pico-test+music$1$(date +%s)@aerobeat-workouts.com" pw="T$(head -c 18 /dev/urandom | base64 | tr -d '/+=')!9"
  $A cognito-idp admin-create-user --user-pool-id $POOL --username "$e" --user-attributes Name=email,Value="$e" Name=email_verified,Value=true --message-action SUPPRESS >/dev/null
  $A cognito-idp admin-set-user-password --user-pool-id $POOL --username "$e" --password "$pw" --permanent
  echo "$e $pw $($A cognito-idp admin-initiate-auth --user-pool-id $POOL --client-id $CID --auth-flow ADMIN_USER_PASSWORD_AUTH --auth-parameters USERNAME="$e",PASSWORD="$pw" --query AuthenticationResult.IdToken --output text)"; }
PASS=0; FAIL=0; ok() { if [ "$2" = "$3" ]; then PASS=$((PASS+1)); echo "ok   $1"; else FAIL=$((FAIL+1)); echo "FAIL $1 (want $3, got $2)"; fi; }
c() { local t=$1; shift; curl -s -o $W/r.json -w "%{http_code}" -H "authorization: Bearer $t" -H 'content-type: application/json' "$@"; }
j() { python3 -c "import json,sys;d=json.load(open('$W/r.json'));print(eval(sys.argv[1]))" "$1"; }
ADM=$($A secretsmanager get-secret-value --secret-id aerobeat-admin-token --query SecretString --output text)
H=(-H "authorization: Bearer $ADM" -H 'content-type: application/json')
flows ALLOW_ADMIN_USER_PASSWORD_AUTH
read PE PP PT < <(mkuser paid); read FE FP FT < <(mkuser free)
PA=$(c $PT $B/v1/me >/dev/null; j "d['athleteId']"); FA=$(c $FT $B/v1/me >/dev/null; j "d['athleteId']")
c "$ADM" -X POST -d '{"tier":"paid","reason":"my music e2e"}' "$B/v1/admin/athletes/$(python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1],safe=''))" "$PE")/tier" >/dev/null
echo "paid athlete $PE ($PA); free friend $FE ($FA)"
SET0=$(c "$ADM" $B/v1/admin/settings >/dev/null; j "json.dumps({k:(d.get(k) if isinstance(d.get(k),(int,float)) else 500) for k in ['music.paid.maxSongs']})")
# Friends: age step, handles, request by code, accept.
for t in $PT $FT; do c $t -X PUT -d '{"month":4,"year":1990}' $B/v1/me/age >/dev/null; done
c $PT -X PUT -d '{"handle":"e2e_music"}' $B/v1/friends/me >/dev/null
CODE=$(c $FT $B/v1/friends/me >/dev/null; j "d['code']")
c $PT -X POST -d "{\"code\":\"$CODE\"}" $B/v1/friends/requests >/dev/null
ok "friends" "$(c $FT -X POST $B/v1/friends/requests/$PA/accept)" 200

ok "rights promise at account level" "$(c $PT -X PUT -d '{"accepted":true}' $B/v1/me/rights >/dev/null; j "d['rightsAcceptedAt'][:2]")" 20

# 1. Upload a file from the "browser": presign, PUT to S3, complete.
ffmpeg -v error -y -f lavfi -i "aevalsrc='0.7*sin(2*PI*55*t)*exp(-25*mod(t,0.5))+0.25*sin(2*PI*440*t)*exp(-8*mod(t+0.25,0.5))+0.15*sin(2*PI*660*t)*exp(-6*mod(t,1))':d=150:s=44100" -c:a libmp3lame -q:a 4 $W/beat.mp3
SHA=$(sha256sum $W/beat.mp3 | cut -d' ' -f1); N=$(stat -c %s $W/beat.mp3)
ok "upload refused without the rights box" "$(c $PT -X POST -d "{\"sha256\":\"$SHA\",\"bytes\":$N,\"ext\":\"mp3\"}" $B/v1/music/uploads)" 400
ok "free athlete can't upload" "$(c $FT -X POST -d "{\"sha256\":\"$SHA\",\"bytes\":$N,\"ext\":\"mp3\",\"attest\":true}" $B/v1/music/uploads)" 403
ok "presigned upload" "$(c $PT -X POST -d "{\"sha256\":\"$SHA\",\"bytes\":$N,\"ext\":\"mp3\",\"title\":\"E2E Beat\",\"artist\":\"AeroBeat\",\"attest\":true}" $B/v1/music/uploads)" 201
URL=$(j "d['uploadUrl']")
ok "PUT to S3" "$(curl -s -o /dev/null -w %{http_code} -X PUT -H 'content-type: application/octet-stream' --data-binary @$W/beat.mp3 "$URL")" 200
ok "a different size is refused by S3" "$(head -c 100 $W/beat.mp3 > $W/short; curl -s -o /dev/null -w %{http_code} -X PUT -H 'content-type: application/octet-stream' --data-binary @$W/short "$URL")" 403
ok "complete" "$(c $PT -X POST $B/v1/music/uploads/$SHA/complete >/dev/null; j "d['state'] in ('generating','ready')")" True

# 2. Add a YouTube link (relay on spark-d).
ok "free athlete can't add a link" "$(c $FT -X POST -d "{\"url\":\"https://youtu.be/$YT\",\"attest\":true}" $B/v1/music/youtube)" 403
ok "YouTube link accepted" "$(c $PT -X POST -d "{\"url\":\"https://www.youtube.com/watch?v=$YT\",\"attest\":true}" $B/v1/music/youtube | grep -cE '20[12]')" 1

# 3. Wait for both songs' maps (relay fetch + GPU worker; an AWS worker may need to boot).
t0=$(date +%s); state=""
for i in $(seq 1 120); do
  c $PT $B/v1/music >/dev/null; state=$(j "' '.join(sorted(s['state'] for s in d['songs']))")
  [ "$state" = "ready ready" ] && break; echo "  $(( $(date +%s)-t0 ))s: $state"; case "$state" in *failed*) break;; esac; sleep 20; done
ok "both songs ready (file + YouTube) after $(( $(date +%s)-t0 ))s" "$state" "ready ready"
YSHA=$(j "[s['sha'] for s in d['songs'] if s.get('source')=='youtube'][0]")
ok "attestation times recorded" "$(j "all(s.get('attestedAt') for s in d['songs'])")" True
ok "usage counter" "$(j "d['usage']['songs']==2 and d['limits']['maxSongs']>=500")" True

# 4. Charts and audio come back and match (what the game does).
for s in $SHA $YSHA; do
  ok "package $s" "$(curl -s --compressed -o $W/p-$s.json -w %{http_code} -H "authorization: Bearer $PT" $B/v1/maps/upload/$s/package)" 200
  ok "audio (owner, follows the redirect)" "$(curl -s -L -o $W/a-$s.bin -w %{http_code} -H "authorization: Bearer $PT" $B/v1/maps/upload/$s/audio)" 200
  ok "audio matches the manifest" "$(python3 -c "import json,hashlib;b=json.load(open('$W/p-$s.json'));print(b['audioManifest']['verify']['sha256']==hashlib.sha256(open('$W/a-$s.bin','rb').read()).hexdigest() and b['audioManifest']['source']['serverDelivered'] and len(b['packages'])>=2)")" True
  ok "friend can't stream it before a share" "$(c $FT $B/v1/maps/upload/$s/audio)" 403
done

# 5. Playlist shared with the free friend, who plays it.
ok "free athlete can't make playlists" "$(c $FT -X POST -d '{"title":"x","songs":[]}' $B/v1/music/playlists)" 403
c $PT -X POST -d "{\"title\":\"E2E Mix\",\"songs\":[{\"provider\":\"upload\",\"mapId\":\"$SHA\"},{\"provider\":\"upload\",\"mapId\":\"$YSHA\"}]}" $B/v1/music/playlists >/dev/null; PL=$(j "d['id']")
ok "share with the free friend" "$(c $PT -X PUT -d "{\"friends\":[\"$FA\"]}" $B/v1/music/playlists/$PL/shares)" 200
ok "friend sees it" "$(c $FT $B/v1/music >/dev/null; j "[p['title'] for p in d['sharedWithMe']]")" "['E2E Mix']"
ok "friend opens it" "$(c $FT $B/v1/music/shared/$PA/$PL >/dev/null; j "len(d['songs'])")" 2
for s in $SHA $YSHA; do
  ok "friend gets the package" "$(curl -s --compressed -o $W/fp.json -w %{http_code} -H "authorization: Bearer $FT" $B/v1/maps/upload/$s/package)" 200
  ok "friend gets the audio" "$(curl -s -L -o $W/fa.bin -w %{http_code} -H "authorization: Bearer $FT" $B/v1/maps/upload/$s/audio; cmp -s $W/fa.bin $W/a-$s.bin && echo " same")" "200 same"
done
ok "guest gets nothing" "$(curl -s -o /dev/null -w %{http_code} $B/v1/maps/upload/$SHA/audio)" 401

# 6. Limits refuse (library size from settings, then restored).
c "$ADM" -X PUT -d '{"changes":{"music.paid.maxSongs":2},"reason":"my music e2e limit"}' $B/v1/admin/settings >/dev/null
ok "library full" "$(c $PT -X POST -d "{\"sha256\":\"$(printf x | sha256sum | cut -d' ' -f1)\",\"bytes\":10,\"ext\":\"mp3\",\"attest\":true}" $B/v1/music/uploads)" 429
ok "says why" "$(j "'library is full' in d['message']")" True
c "$ADM" -X PUT -d "{\"changes\":$SET0,\"reason\":\"my music e2e done\"}" $B/v1/admin/settings >/dev/null
ok "unshare revokes the friend" "$(c $PT -X PUT -d '{"friends":[]}' $B/v1/music/playlists/$PL/shares >/dev/null; c $FT $B/v1/maps/upload/$SHA/audio)" 403

echo "upload sha $SHA; youtube sha $YSHA; playlist $PL"
if [ "$KEEP" = 1 ]; then echo "KEEP=1: accounts kept: paid $PE / $PP, free $FE / $FP"; flows ""; echo "E2E music: $PASS passed, $FAIL failed"; [ "$FAIL" = 0 ]; exit; fi

# cleanup: songs (deletes the S3 copies), playlists, social items, accounts.
for s in $SHA $YSHA; do c $PT -X DELETE $B/v1/music/$s >/dev/null; done
c $PT -X DELETE $B/v1/music/playlists/$PL >/dev/null
ok "library files deleted" "$($A s3 ls s3://aerobeat-charts-843645575621/library-audio/$PA/ | wc -l)" 0
for a in $PA $FA; do
  for sk in $($A dynamodb query --table-name aerobeat-social --key-condition-expression "pk = :p" --expression-attribute-values "{\":p\":{\"S\":\"ath#$a\"}}" --query 'Items[].sk.S' --output text); do
    $A dynamodb delete-item --table-name aerobeat-social --key "{\"pk\":{\"S\":\"ath#$a\"},\"sk\":{\"S\":\"$sk\"}}"; done
  for k in $($A dynamodb scan --table-name aerobeat-social --filter-expression "athleteId = :a" --expression-attribute-values "{\":a\":{\"S\":\"$a\"}}" --query 'Items[].pk.S' --output text); do
    $A dynamodb delete-item --table-name aerobeat-social --key "{\"pk\":{\"S\":\"$k\"},\"sk\":{\"S\":\"key\"}}"; done
done
for e in "$PE" "$FE"; do
  aid=$($A dynamodb get-item --table-name aerobeat-athletes --key "{\"athleteId\":{\"S\":\"email#$(echo $e | tr A-Z a-z)\"}}" --query Item.target.S --output text)
  sub=$($A cognito-idp admin-get-user --user-pool-id $POOL --username "$e" --query "UserAttributes[?Name=='sub'].Value|[0]" --output text)
  $A cognito-idp admin-delete-user --user-pool-id $POOL --username "$e"
  for k in "$aid" "ident#cognito:$sub" "email#$(echo $e | tr A-Z a-z)"; do $A dynamodb delete-item --table-name aerobeat-athletes --key "{\"athleteId\":{\"S\":\"$k\"}}"; done
  for k in $($A dynamodb scan --table-name aerobeat-meta --query "Items[?contains(pk.S,'$aid')].pk.S" --output text); do $A dynamodb delete-item --table-name aerobeat-meta --key "{\"pk\":{\"S\":\"$k\"}}"; done
done
rm -rf $W; flows ""; echo "E2E music: $PASS passed, $FAIL failed"; [ "$FAIL" = 0 ]
