#!/usr/bin/env bash
# Live E2E for tiers v2 slice 4: mechanical checks + curator/reviewer hand-off on the
# deployed API. Uses real cached charts and live BeatSaver metadata. Cleans up.
set -uo pipefail
export AWS_PROFILE=aerobeat AWS_REGION=us-east-1 AWS_PAGER=""; A="${AWS:-aws}"; B=https://api.aerobeat-workouts.com
ADM=$($A secretsmanager get-secret-value --secret-id aerobeat-admin-token --query SecretString --output text)
PASS=0; FAIL=0; ok() { if [ "$2" = "$3" ]; then PASS=$((PASS+1)); echo "ok   $1"; else FAIL=$((FAIL+1)); echo "FAIL $1 (want $3, got $2)"; fi; }
c() { curl -s -o /tmp/e2e.json -w "%{http_code}" "$@"; }
j() { python3 -c "import json,sys;d=json.load(open('/tmp/e2e.json'));print(eval(sys.argv[1]))" "$1"; }
as() { local who=$1; shift; c -H "authorization: Bearer $ADM" -H 'content-type: application/json' -H "x-aerobeat-actor: $who" "$@"; }
ID=e2e-cur-$$
# Three cached songs with distinct artists, ordered warm-up (lowest BPM), peak, middle.
SONGS=$($A dynamodb scan --table-name aerobeat-catalog --max-items 40 --query 'Items[].mapId.S' --output text | tr '\t' '\n' | python3 -c "
import sys,json,urllib.request
seen=set(); out=[]
for m in sys.stdin.read().split():
    try: d=json.load(urllib.request.urlopen(f'https://api.beatsaver.com/maps/id/{m}',timeout=5))
    except Exception: continue
    a=d['metadata'].get('songAuthorName','').lower(); b=d['metadata'].get('bpm',0)
    if not a or a in seen or d.get('nsfw') or not b: continue
    seen.add(a); out.append((b,m))
    if len(out)==3: break
out.sort(); print(json.dumps([{'provider':'beatsaver','mapId':m} for _,m in [out[0],out[2],out[1]]]))")
echo "songs $SONGS"
SET0=$(as admin $B/v1/admin/settings >/dev/null; j "json.dumps({k:d[k] for k in ['daily.minMinutes','daily.maxMinutes']})")
ok "draft saved"          "$(as curator -X POST -d "{\"id\":\"$ID\",\"title\":\"E2E curation\",\"theme\":\"test\",\"songs\":$SONGS}" $B/v1/admin/playlists)" 200
ok "check runs (real)"    "$(as curator -X POST $B/v1/admin/playlists/$ID/check)" 200
ok "check reports charts ready" "$(j "all(r['ok'] for r in d['results'] if r['rule'].endswith('chart ready'))")" True
ok "check reports audio available" "$(j "all(r['ok'] for r in d['results'] if r['rule'].endswith('audio available'))")" True
ok "length rule enforced (short playlist)" "$(j "[r['ok'] for r in d['results'] if r['rule']=='length'][0]")" False
ok "submit refused on failing check" "$(as curator -X POST -d '{"to":"submitted"}' $B/v1/admin/playlists/$ID/status)" 400
# Length limits are settings: widen for this test, then restore.
as admin -X PUT -d '{"changes":{"daily.minMinutes":1,"daily.maxMinutes":60},"reason":"curation e2e"}' $B/v1/admin/settings >/dev/null
ok "curator check passes" "$(as curator -X POST $B/v1/admin/playlists/$ID/check >/dev/null; j "d['passed'] or [r for r in d['results'] if not r['ok']]")" True
ok "curator submits"      "$(as curator -X POST -d '{"to":"submitted"}' $B/v1/admin/playlists/$ID/status)" 200
ok "curator cannot approve own" "$(as curator -X POST -d '{"to":"approved","evidence":"x"}' $B/v1/admin/playlists/$ID/status)" 400
as reviewer -X POST $B/v1/admin/playlists/$ID/check >/dev/null
ok "reviewer needs evidence" "$(as reviewer -X POST -d '{"to":"approved"}' $B/v1/admin/playlists/$ID/status)" 400
ok "change request needs reason" "$(as reviewer -X POST -d '{"to":"changes_requested"}' $B/v1/admin/playlists/$ID/status)" 400
ok "reviewer requests changes" "$(as reviewer -X POST -d '{"to":"changes_requested","reason":"e2e round trip"}' $B/v1/admin/playlists/$ID/status)" 200
as curator -X POST $B/v1/admin/playlists/$ID/check >/dev/null
ok "curator resubmits"    "$(as curator -X POST -d '{"to":"submitted"}' $B/v1/admin/playlists/$ID/status)" 200
as reviewer -X POST $B/v1/admin/playlists/$ID/check >/dev/null
ok "reviewer approves with evidence" "$(as reviewer -X POST -d '{"to":"approved","evidence":"game e2e: n/a in this test"}' $B/v1/admin/playlists/$ID/status)" 200
ok "awaits Derrick"       "$(as reviewer -X POST -d '{"to":"derrick_pending"}' $B/v1/admin/playlists/$ID/status)" 200
ok "log has every step"   "$(as admin $B/v1/admin/playlists >/dev/null; j "[l['to'] for p in d['playlists'] if p['id']=='$ID' for l in p['log']][1:]")" "['submitted', 'changes_requested', 'submitted', 'approved', 'derrick_pending']"
# cleanup
as admin -X PUT -d "{\"changes\":$SET0,\"reason\":\"curation e2e done\"}" $B/v1/admin/settings >/dev/null
$A dynamodb delete-item --table-name aerobeat-meta --key "{\"pk\":{\"S\":\"playlist#$ID\"}}"
echo "E2E curation: $PASS passed, $FAIL failed"; [ "$FAIL" = 0 ]
