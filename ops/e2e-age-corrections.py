#!/usr/bin/env python3
"""Live age-edit regression. Disposable Cognito athlete; no saved DOB or real messages."""
import json, os, secrets, subprocess, time, urllib.request, urllib.error
AWS=os.environ.get('AWS', os.path.expanduser('~/.local/bin/aws'))
POOL='us-east-1_5vfqfRKzQ'
BASE='https://api.aerobeat-workouts.com'
def aws(*args):
    return json.loads(subprocess.check_output([AWS,*args,'--region','us-east-1','--output','json'],text=True) or '{}')
email=f'pico-test+age{int(time.time())}@aerobeat-workouts.com'
password=secrets.token_urlsafe(24)+'!9aA'
token=None; aid=None; passed=0

def request(method,path,body=None):
    req=urllib.request.Request(BASE+path,data=json.dumps(body).encode() if body is not None else None,method=method,headers={'authorization':'Bearer '+token,'content-type':'application/json'})
    try:
        with urllib.request.urlopen(req) as r:return r.status,json.load(r)
    except urllib.error.HTTPError as e:return e.code,json.load(e)
def check(condition,label):
    global passed
    assert condition,label
    passed+=1; print('PASS',label,flush=True)
def put_age(year):
    status,b=request('PUT','/v1/me/age',{'month':1,'year':year})
    check(status==200,'age update accepted '+str(year)); return b
try:
    cfg=json.loads(aws('secretsmanager','get-secret-value','--secret-id','aerobeat-dev-accounts')['SecretString'])
    aws('cognito-idp','admin-create-user','--user-pool-id',POOL,'--username',email,'--user-attributes','Name=email,Value='+email,'Name=email_verified,Value=true','--message-action','SUPPRESS')
    aws('cognito-idp','admin-set-user-password','--user-pool-id',POOL,'--username',email,'--password',password,'--permanent')
    token=aws('cognito-idp','initiate-auth','--client-id',cfg['clientId'],'--auth-flow','USER_PASSWORD_AUTH','--auth-parameters','USERNAME='+email+',PASSWORD='+password)['AuthenticationResult']['IdToken']
    _,me=request('GET','/v1/me'); aid=me['athleteId']
    adult=put_age(1988); code=adult['profile']['code']
    request('PUT','/v1/friends/me',{'handle':'age_'+secrets.token_hex(3)})
    _,identity=request('GET','/v1/friends/me'); handle=identity['handle']
    status,_=request('PUT','/v1/notify/me',{'email':{'weekly_digest':True,'referral_earned':True}})
    check(status==200,'adult notification settings enabled before correction')
    repeat=put_age(1989)
    check(repeat['profile']['code']==code and repeat['profile']['handle']==handle,'same-band edit preserves identity')
    teen=put_age(2011)
    check(teen['band']=='teen' and not teen['profile']['searchable'] and not teen['profile']['share']['score'],'adult to teen applies profile locks')
    _,notify=request('GET','/v1/notify/me')
    check(not notify['sms']['on'] and not notify['sms']['available'] and not notify['email']['weekly_digest'] and not notify['email']['referral_earned'],'teen notifications restricted')
    status,_=request('PUT','/v1/friends/me',{'searchable':True});check(status==400,'teen cannot override search lock')
    restored=put_age(1988)
    check(not restored['profile']['searchable'] and not restored['profile']['share']['score'],'becoming adult does not silently opt in')
    rows=aws('dynamodb','query','--table-name','aerobeat-social','--key-condition-expression','pk = :p','--expression-attribute-values',json.dumps({':p':{'S':'ath#'+aid}}))['Items']
    audit=[x for x in rows if x['sk']['S'].startswith('audit#')]
    check(len(audit)>=2,'band corrections logged')
    profile=[x for x in rows if x['sk']['S']=='profile']
    text=json.dumps(profile)
    check('1988' not in text and '2011' not in text,'birth years not retained in profile')
    removed=put_age(2020)
    check(removed['band']=='under13' and removed.get('removed') is True,'adult to under13 removes account')
    check(not aws('dynamodb','get-item','--table-name','aerobeat-athletes','--key',json.dumps({'athleteId':{'S':aid}})).get('Item'),'athlete record deleted')
    print('Age corrections live E2E:',passed,'passed')
finally:
    # Remove only rows and keys belonging to this disposable athlete, including audit evidence.
    if aid:
        rows=aws('dynamodb','scan','--table-name','aerobeat-social').get('Items',[])
        for r in rows:
            if r.get('pk',{}).get('S')=='ath#'+aid or r.get('athleteId',{}).get('S')==aid:
                aws('dynamodb','delete-item','--table-name','aerobeat-social','--key',json.dumps({k:r[k] for k in ('pk','sk')}))
    subprocess.run([AWS,'cognito-idp','admin-delete-user','--user-pool-id',POOL,'--username',email,'--region','us-east-1'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
