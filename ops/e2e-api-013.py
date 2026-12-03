#!/usr/bin/env python3
"""Owned live API-013 regression. AWS_PROFILE=aerobeat python3 ops/e2e-api-013.py.
Secrets remain in process memory (including CLI arguments); evidence contains no tokens.
Never changes app clients, settings, shared athletes, or product source.
"""
import datetime, json, os, secrets, shutil, subprocess, sys
import urllib.request, urllib.error, urllib.parse
from pathlib import Path

AWS = shutil.which('aws') or os.path.expanduser('~/.local/bin/aws')
POOL = 'us-east-1_5vfqfRKzQ'
CLIENT = '7nrgqs49odsj1g0lf8n9h0m5rr'
BASE = 'https://api.aerobeat-workouts.com'
os.environ.update(AWS_PROFILE='aerobeat', AWS_PAGER='')
report = {'target': BASE, 'service': 'f088ab9', 'vendorCode': 'be2fc95',
          'baseline': '86c2080', 'clientId': CLIENT, 'authFlow': 'USER_PASSWORD_AUTH',
          'startedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
          'checks': [], 'http': [], 'fixtures': [], 'cleanup': []}
fixtures = []


def aws(service, operation, **body):
    p = subprocess.run([AWS, service, operation, '--region', 'us-east-1',
                        '--output', 'json', '--cli-input-json', json.dumps(body)],
                       text=True, capture_output=True)
    if p.returncode:
        # Never forward raw AWS errors: they may contain secret-bearing inputs.
        code = 'UserNotFoundException' if 'UserNotFoundException' in p.stderr else 'AWSFailure'
        raise RuntimeError(service + ':' + operation + ':' + code)
    return json.loads(p.stdout or '{}')


def http(f, method, path, body=None):
    token = f['token'] if isinstance(f, dict) else f
    req = urllib.request.Request(BASE + path, method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={'authorization': 'Bearer ' + token, 'content-type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=35) as r:
            status, out = r.status, json.load(r)
    except urllib.error.HTTPError as e:
        status, out = e.code, json.load(e)
    # No response bodies, email addresses or tokens in evidence.
    report['http'].append({'fixture': f['role'] if isinstance(f, dict) else 'admin',
                           'method': method, 'path': path, 'status': status})
    return status, out


def check(ok, label):
    report['checks'].append({'label': label, 'pass': bool(ok)})
    print(('PASS ' if ok else 'FAIL ') + label, flush=True)
    if not ok:
        raise AssertionError(label)


def expect(f, method, path, body=None, status=200):
    s, b = http(f, method, path, body)
    check(s == status, method + ' ' + path + ' HTTP ' + str(status))
    return b


def get(table, key):
    return aws('dynamodb', 'get-item', TableName=table, Key=key, ConsistentRead=True).get('Item')


def rows(table, field, value):
    return aws('dynamodb', 'query', TableName=table,
               KeyConditionExpression='#k = :a', ExpressionAttributeNames={'#k': field},
               ExpressionAttributeValues={':a': {'S': value}}, ConsistentRead=True).get('Items', [])


def scan_owned(table, aid):
    out, start = [], None
    while True:
        args = {'TableName': table, 'FilterExpression': 'contains(pk, :a) OR athleteId = :a',
                'ExpressionAttributeValues': {':a': {'S': aid}}, 'ConsistentRead': True}
        if start:
            args['ExclusiveStartKey'] = start
        r = aws('dynamodb', 'scan', **args)
        out.extend(r.get('Items', []))
        start = r.get('LastEvaluatedKey')
        if not start:
            return out


def mkuser(role):
    email = 'pico-test+api013' + role + secrets.token_hex(7) + '@aerobeat-workouts.com'
    f = {'role': role, 'email': email, 'token': None, 'aid': None, 'sub': None}
    fixtures.append(f)  # Track before the first mutation, including partial setup.
    r = aws('cognito-idp', 'admin-create-user', UserPoolId=POOL, Username=email,
            UserAttributes=[{'Name': 'email', 'Value': email},
                            {'Name': 'email_verified', 'Value': 'true'}], MessageAction='SUPPRESS')
    f['sub'] = next(x['Value'] for x in r['User']['Attributes'] if x['Name'] == 'sub')
    password = secrets.token_urlsafe(30) + '!9aA'
    aws('cognito-idp', 'admin-set-user-password', UserPoolId=POOL, Username=email,
        Password=password, Permanent=True)
    f['token'] = aws('cognito-idp', 'initiate-auth', ClientId=CLIENT,
        AuthFlow='USER_PASSWORD_AUTH', AuthParameters={'USERNAME': email, 'PASSWORD': password})['AuthenticationResult']['IdToken']
    me = expect(f, 'GET', '/v1/me')
    f['aid'] = me['athleteId']
    check(me['tier'] == 'free' and me['birthday'] is None, role + ' starts real free with birthday null')
    report['fixtures'].append({'role': role, 'athleteId': f['aid'], 'initialTier': me['tier']})
    return f


def snapshot(f):
    return (get('aerobeat-meta', {'pk': {'S': 'rating#' + f['aid']}}),
            rows('aerobeat-activity', 'athleteId', f['aid']))


def run():
    # Existing dev secret is read only, never written or printed. Require exact approved client.
    cfg = json.loads(aws('secretsmanager', 'get-secret-value', SecretId='aerobeat-dev-accounts')['SecretString'])
    check(cfg['clientId'] == CLIENT, 'secret confirms sanctioned disposable dev client')
    admin = aws('secretsmanager', 'get-secret-value', SecretId='aerobeat-admin-token')['SecretString']
    free, paid = mkuser('free'), mkuser('paid')
    tierpath = '/v1/admin/athletes/' + urllib.parse.quote(paid['email'], safe='') + '/tier'
    # Redact owned email path after request before writing evidence.
    expect(admin, 'POST', tierpath, {'tier': 'paid', 'reason': 'owned API013 acceptance fixture'})
    check(expect(paid, 'GET', '/v1/me')['tier'] == 'paid', 'authoritative server paid tier, same dev JWT')
    check(expect(free, 'GET', '/v1/me')['tier'] == 'free', 'separate authoritative server free tier')
    for f in (free, paid):
        expect(f, 'PUT', '/v1/me/age', {'month': 2, 'year': 2000, 'day': 29})
    check(expect(paid, 'GET', '/v1/me')['birthday'] == {'month': 2, 'day': 29}, 'self GET returns only birthday month/day')
    before = rows('aerobeat-social', 'pk', 'ath#' + paid['aid'])
    for body in ({'month': 2, 'year': 1900, 'day': 29}, {'month': 4, 'year': 2000, 'day': 31},
                 {'month': 2, 'year': 2001, 'day': 29}, {'month': 2, 'year': 2000, 'day': None},
                 {'month': 2, 'year': 2000, 'day': '29'}, {'month': 2, 'year': 2000, 'day': 0}):
        expect(paid, 'PUT', '/v1/me/age', body, 400)
    check(rows('aerobeat-social', 'pk', 'ath#' + paid['aid']) == before, 'invalid Gregorian/null/type inputs leave stored profile unchanged')
    expect(paid, 'PUT', '/v1/me/age', {'month': 2, 'year': 2000})
    check(expect(paid, 'GET', '/v1/me')['birthday'] == {'month': 2, 'day': 29}, 'omitted day same month retains birthday')
    expect(paid, 'PUT', '/v1/me/age', {'month': 3, 'year': 2000})
    check(expect(paid, 'GET', '/v1/me')['birthday'] is None, 'omitted day changed month clears birthday')
    teen = expect(paid, 'PUT', '/v1/me/age', {'month': 1, 'year': 2011, 'day': 15})
    check(teen['band'] == 'teen' and not teen['profile']['searchable'] and not teen['profile']['share']['score'], 'teen birthday correction keeps search/score locks')
    expect(paid, 'PUT', '/v1/friends/me', {'searchable': True}, 400)
    notify = expect(paid, 'GET', '/v1/notify/me')
    check(not notify['sms']['on'] and not notify['sms']['available'] and not notify['email']['weekly_digest'], 'teen notification locks without sending messages')
    expect(paid, 'PUT', '/v1/me/age', {'month': 2, 'year': 2000, 'day': 29})
    stored = json.dumps(rows('aerobeat-social', 'pk', 'ath#' + paid['aid']))
    check('2000' not in stored and '2011' not in stored and '"year"' not in stored, 'submitted birth years absent from owned social records')
    event = {'kind': 'song_play', 'song': 'api013:' + secrets.token_hex(6), 'mode': 'boxing',
             'input': 'webcam', 'ratingKey': 'boxing-webcam', 'durationSec': 120,
             'completed': True, 'hits': 80, 'punches': 80, 'calories': 12,
             'score': {'points': 1000, 'accuracy': 90, 'combo': 30},
             'sections': [{'stars': 3, 'notes': 80, 's': 0.9}]}
    auto = expect(paid, 'POST', '/v1/activity', {**event, 'difficulty': {'mode': 'automatic'}}, 201)
    record, events = snapshot(paid)
    view = expect(paid, 'GET', '/v1/rating')
    check(record is not None and view['ratings']['boxing-webcam']['sections'] > 0, 'Automatic seeds actual adaptive record')
    fixed = {**event, 'difficulty': {'mode': 'fixed', 'level': 'Hard'}}
    response = expect(paid, 'POST', '/v1/activity', fixed, 201)
    after_record, after_events = snapshot(paid)
    check(after_record == record and response['rating'] == view and expect(paid, 'GET', '/v1/rating') == view,
          'Fixed preserves complete stored adaptive record and R/sigma/sections/blend view')
    retained = [x for x in after_events if x['id']['S'] == response['id']]
    check(len(after_events) == len(events) + 1 and len(retained) == 1, 'Fixed activity retained exactly once')
    row = retained[0]
    check(all(row[k]['N'] == str(event[k]) for k in ('durationSec', 'hits', 'punches', 'calories'))
          and row['completed']['BOOL'] and row['score']['M']['points']['N'] == '1000'
          and row['difficulty']['M']['mode']['S'] == 'fixed' and 'rating' not in row,
          'Fixed keeps ordinary exercise/count/score fields without adaptive evidence')
    for body in (fixed, {**fixed, 'tier': 'paid', 'paid': True, 'athleteId': paid['aid']}):
        baseline = snapshot(free)
        expect(free, 'POST', '/v1/activity', body, 403)
        check(snapshot(free) == baseline, 'free or body-spoof refusal precedes activity/rating writes')
    expect(admin, 'POST', tierpath, {'tier': 'free', 'reason': 'owned API013 acceptance fixture'})
    check(expect(paid, 'GET', '/v1/me')['tier'] == 'free', 'owned paid fixture authoritatively downgraded with same JWT')
    baseline = snapshot(paid)
    expect(paid, 'POST', '/v1/activity', fixed, 403)
    check(snapshot(paid) == baseline, 'downgraded Fixed refusal preserves existing activity and rating before writes')
    for diff in ({'mode': 'automatic'}, 'Expert', None):
        body = dict(event)
        if diff is not None:
            body['difficulty'] = diff
        b = expect(free, 'POST', '/v1/activity', body, 201)
        check(b['rating']['ratings']['boxing-webcam']['sections'] > 0, 'free Automatic/legacy/omitted difficulty remains compatible')
    check(expect(free, 'GET', '/v1/me')['birthday'] == {'month': 2, 'day': 29}, 'self birthday isolated from other owned fixture edits')


def cleanup():
    for f in fixtures:
        result = {'role': f['role'], 'athleteId': f['aid'], 'removedRows': {}, 'success': False}
        try:
            if f['aid'] and f['token']:
                b = expect(f, 'PUT', '/v1/me/age', {'month': 1, 'year': 2020})
                check(b.get('removed') is True and b['band'] == 'under13', 'under13 invokes existing account removal: ' + f['role'])
                for key in (f['aid'], 'ident#cognito:' + f['sub'], 'email#' + f['email']):
                    check(get('aerobeat-athletes', {'athleteId': {'S': key}}) is None, 'account/identity/email row absent after removal')
                aid = f['aid']
                for table, items, keys in (
                    ('aerobeat-activity', rows('aerobeat-activity', 'athleteId', aid), ('athleteId', 'sk')),
                    ('aerobeat-social', scan_owned('aerobeat-social', aid), ('pk', 'sk')),
                    ('aerobeat-meta', scan_owned('aerobeat-meta', aid), ('pk',))):
                    result['removedRows'][table] = len(items)
                    for item in items:
                        aws('dynamodb', 'delete-item', TableName=table, Key={k: item[k] for k in keys})
                check(not rows('aerobeat-activity', 'athleteId', aid)
                      and not scan_owned('aerobeat-social', aid) and not scan_owned('aerobeat-meta', aid),
                      'owned activity/rating/social rows absent after scoped cleanup: ' + f['role'])
            try:
                aws('cognito-idp', 'admin-get-user', UserPoolId=POOL, Username=f['email'])
            except RuntimeError as e:
                if 'UserNotFoundException' not in str(e):
                    raise
            else:
                # Partial fixture setup fallback only; normal removal already deletes Cognito.
                aws('cognito-idp', 'admin-delete-user', UserPoolId=POOL, Username=f['email'])
                try:
                    aws('cognito-idp', 'admin-get-user', UserPoolId=POOL, Username=f['email'])
                except RuntimeError as e:
                    if 'UserNotFoundException' not in str(e):
                        raise
                else:
                    raise AssertionError('Cognito cleanup not confirmed')
            check(True, 'owned Cognito user absence verified: ' + f['role'])
            result['success'] = True
        except Exception as e:
            result['error'] = type(e).__name__ + ': ' + str(e)
            print('CLEANUP FAILED ' + f['role'], flush=True)
        report['cleanup'].append(result)


if __name__ == '__main__':
    try:
        run()
    except Exception as e:
        report['failure'] = type(e).__name__ + ': ' + str(e)
        print('RUN FAILED ' + type(e).__name__, flush=True)
    finally:
        cleanup()
        # Replace exact owned emails even in paths; no secret values ever enter report.
        text = json.dumps(report)
        for f in fixtures:
            text = text.replace(urllib.parse.quote(f['email'], safe=''), '<owned-' + f['role'] + '>')
            text = text.replace(f['email'], '<owned-' + f['role'] + '>')
        report = json.loads(text)
        report['passed'] = sum(x['pass'] for x in report['checks'])
        report['failed'] = sum(not x['pass'] for x in report['checks'])
        report['success'] = not report.get('failure') and not report['failed'] and all(x['success'] for x in report['cleanup'])
        dest = Path(__file__).parent / 'evidence' / 'api-013-installed-proof-f088ab9.json'
        dest.parent.mkdir(exist_ok=True)
        dest.write_text(json.dumps(report, indent=2) + '\n')
        print('API-013:', report['passed'], 'passed;', report['failed'], 'failed; cleanup:',
              all(x['success'] for x in report['cleanup']), flush=True)
    sys.exit(0 if report['success'] else 1)
