#!/usr/bin/env bash
# Live E2E: a paid athlete requests a YouTube song through the production API.
# API files a relay request -> spark-d relay downloads (home network) -> AWS GPU worker
# generates -> package + 24 h audio served to the requester only.
#   AWS_PROFILE=aerobeat ops/e2e-youtube.sh <videoId>
set -uo pipefail
export AWS_PROFILE=aerobeat AWS_REGION=us-east-1 AWS_PAGER=""; A="${AWS:-aws}"; B=https://api.aerobeat-workouts.com; V="$1"
S=$($A secretsmanager get-secret-value --secret-id aerobeat-dev-accounts --query SecretString --output text)
CID=$(echo "$S" | python3 -c "import json,sys;print(json.load(sys.stdin)['clientId'])")
tok() { read -r E P < <(echo "$S" | python3 -c "import json,sys;a=[x for x in json.load(sys.stdin)['accounts'] if x['name']=='$1'][0];print(a['email'],a['password'])"); $A cognito-idp initiate-auth --client-id $CID --auth-flow USER_PASSWORD_AUTH --auth-parameters USERNAME="$E",PASSWORD="$P" --query AuthenticationResult.IdToken --output text; }
T=$(tok dev3); O=$(tok dev1)
c() { curl -s -o /tmp/yt.json -w "%{http_code}" -H "authorization: Bearer $T" -H 'content-type: application/json' "$@"; }
j() { python3 -c "import json,sys;d=json.load(open('/tmp/yt.json'));print(eval(sys.argv[1]))" "$1"; }
t0=$(date +%s); st=""
for i in $(seq 1 30); do st=$(c -X POST -d "{\"provider\":\"youtube\",\"mapId\":\"https://www.youtube.com/watch?v=$V\"}" $B/v1/picks); [ "$st" != 503 ] && break; sleep 10; done
echo "request: HTTP $st after $(( $(date +%s)-t0 ))s ($(j "d.get('state') or d.get('code')"))"
JOB=$(j "d.get('jobId','')")
if [ -n "$JOB" ]; then for i in $(seq 1 90); do s=$(curl -s $B/v1/requests/$JOB | python3 -c "import json,sys;print(json.load(sys.stdin)['state'])"); [ "$s" = done ] || [ "$s" = failed ] && break; sleep 20; done; echo "job: $s after $(( $(date +%s)-t0 ))s"; fi
curl -s --compressed -o /tmp/yt-bundle.json -w "package %{http_code}\n" -H "authorization: Bearer $T" "$B/v1/maps/youtube/$V/package"
python3 -c "import json;b=json.load(open('/tmp/yt-bundle.json'));am=b['audioManifest'];print('difficulties',[p['difficulty'] for p in b['packages']],'serverDelivered',am['source'].get('serverDelivered'))"
curl -s -o /tmp/yt-audio.bin -w "audio (requester) %{http_code} %{size_download}B\n" -H "authorization: Bearer $T" "$B/v1/maps/youtube/$V/audio"
python3 -c "
import json,hashlib;b=json.load(open('/tmp/yt-bundle.json'));v=b['audioManifest']['verify'];h=hashlib.sha256(open('/tmp/yt-audio.bin','rb').read()).hexdigest()
print('audio sha matches manifest' if v.get('kind')!='sha256' or v.get('sha256') in (h,None) or v.get('value')==h else f'MISMATCH {v} {h}')"
curl -s -o /dev/null -w "audio (other athlete) %{http_code}\n" -H "authorization: Bearer $O" "$B/v1/maps/youtube/$V/audio"
