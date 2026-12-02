#!/usr/bin/env python3
"""Repeat real mechanical checks without approving or changing playlist content."""
import json, os, subprocess, sys, time, urllib.request
aws=os.environ.get('AWS',os.path.expanduser('~/.local/bin/aws'))
token=subprocess.check_output([aws,'secretsmanager','get-secret-value','--secret-id','aerobeat-admin-token','--query','SecretString','--output','text'],text=True).strip()
ident=sys.argv[1] if len(sys.argv)>1 else 'daily-2026-12-19'
failed=0
for i in range(3):
    request=urllib.request.Request('https://api.aerobeat-workouts.com/v1/admin/playlists/'+ident+'/check',data=b'{}',headers={'authorization':'Bearer '+token,'content-type':'application/json','x-aerobeat-actor':'reviewer'},method='POST')
    t=time.monotonic()
    with urllib.request.urlopen(request,timeout=27) as r:
        body=json.load(r); elapsed=time.monotonic()-t
        assert r.status==200 and isinstance(body.get('passed'),bool), 'Missing complete report'
        assert elapsed<27,'HTTP budget exceeded'
        print(json.dumps({'attempt':i+1,'status':r.status,'seconds':round(elapsed,2),'passed':body['passed'],'failures':[row for row in body['results'] if not row['ok']]}),flush=True)
        if not body['passed']: failed+=1
print(f'Live repeated playlist checks: {3-failed}/3 passed; all complete reports arrived within budget')
if failed: raise SystemExit('Source unavailable or genuine failed check; approval remains held')
