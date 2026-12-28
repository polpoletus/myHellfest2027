"""Real hosted QA. Run only with temporary QA credentials in a private file;
never log response bodies, passwords, JWTs or refresh tokens.
Usage: python qa/hosted-http.py /private/fixture.json
"""
import sys,json,subprocess,uuid,concurrent.futures,urllib.parse
f=json.load(open(sys.argv[1])); base=f['url']; key=f['key']; A,B=f['users']; passed=0
assert base.startswith('https://') and base.endswith('.supabase.co') and all(u['email'].endswith('@example.invalid') for u in (A,B))
def request(path,data=None,token=None,method='POST'):
    args=['curl','-sS','--max-time','20','-X',method,base+path,'-H','apikey: '+key,'-H','Content-Type: application/json','-w','\n%{http_code}']
    if token:args+=['-H','Authorization: Bearer '+token]
    if data is not None:args+=['--data-binary','@-']
    result=subprocess.run(args,input=json.dumps(data) if data is not None else '',capture_output=True,text=True)
    if result.returncode:raise RuntimeError('HTTP transport failure')
    payload,code=result.stdout.rsplit('\n',1)
    return int(code),json.loads(payload) if payload else None
def check(name,condition):
    global passed
    if not condition:raise AssertionError(name)
    passed+=1; print('PASS',name,flush=True)
def login(u):
    code,data=request('/auth/v1/token?grant_type=password',{'email':u['email'],'password':u['password']})
    check('Auth password HTTP 200 and exact synthetic identity',code==200 and data.get('user',{}).get('id')==u['id'] and bool(data.get('access_token')))
    return data
sessions=[]
def rpc(session,name,account,**params):return request('/rest/v1/rpc/'+name,{'p_account_id':account,**params},session.get('access_token') if session else None)
def epoch(s,u):code,data=rpc(s,'festibolt_recovery_epoch',u['id']);check('live epoch HTTP 200',code==200 and bool(data.get('epoch')));return data['epoch']
def denied(x):return x[0] in (401,403) and x[1].get('code')=='42501'
def write(s,u,e,op,rev,rating,deleted=False):return rpc(s,'festibolt_pilot_write_v2',u['id'],p_epoch=e,p_operation_id=op,p_kind='artist_preference',p_record_key='hosted-qa',p_expected_revision=str(rev),p_delete=deleted,p_payload=None if deleted else {'rating':rating})
def pull(s,u,e):return rpc(s,'festibolt_pilot_pull_v2',u['id'],p_epoch=e,p_after='0',p_limit=100)
def logout(s):return request('/auth/v1/logout?scope=local',None,s['access_token'])
try:
 a1=login(A);sessions.append(a1);a2=login(A);sessions.append(a2);b=login(B);sessions.append(b)
 check('two independent sessions for one account',a1['access_token']!=a2['access_token'])
 e=epoch(a1,A);check('second device same epoch',epoch(a2,A)==e);check('B same epoch',epoch(b,B)==e)
 check('B cannot impersonate A',denied(rpc(b,'festibolt_recovery_epoch',A['id'])))
 check('anonymous cannot access',denied(rpc(None,'festibolt_recovery_epoch',A['id'])))
 op=str(uuid.uuid4());code,x=write(a1,A,e,op,0,4);check('v2 create applied',code==200 and x['status']=='applied' and x['revision']=='1')
 check('idempotent retry',write(a2,A,e,op,0,4)==(200,x))
 check('changed payload with same UUID rejected',write(a1,A,e,op,0,5)[0]>=400)
 check('B sees no private records',pull(b,B,e)[1]['items']==[])
 check('A sees record on second device',pull(a2,A,e)[1]['items'][0]['payload']=={'rating':4})
 check('stale epoch read rejected',pull(a1,A,str(uuid.uuid4()))[0]==400)
 check('stale epoch write rejected',write(a1,A,str(uuid.uuid4()),str(uuid.uuid4()),1,9)[0]==400)
 with concurrent.futures.ThreadPoolExecutor(2) as ex:
    v=[ex.submit(write,s,A,e,str(uuid.uuid4()),1,r) for s,r in ((a1,6),(a2,8))];results=[i.result() for i in v]
 check('two concurrent HTTP writes: applied and conflict',all(c==200 for c,_ in results) and sorted(x['status'] for _,x in results)==['applied','conflict'])
 check('winner revision 2',pull(a1,A,e)[1]['items'][0]['revision']=='2')
 code,x=write(a2,A,e,str(uuid.uuid4()),2,None,True);check('delete creates tombstone',code==200 and x['status']=='applied' and x['deleted'])
 check('tombstone visible on both devices',all(pull(s,A,e)[1]['items'][0]['deleted'] for s in (a1,a2)))
 c,refresh=request('/auth/v1/token?grant_type=refresh_token',{'refresh_token':a1['refresh_token']});check('real refresh HTTP 200',c==200 and bool(refresh.get('access_token')));sessions.append(refresh)
 check('refreshed token authorized',epoch(refresh,A)==e)
 c,_=logout(refresh);check('local logout HTTP 204',c==204)
 check('logged out JWT no longer accesses application RPC',denied(rpc(refresh,'festibolt_recovery_epoch',A['id'])))
 check('same original session JWT also rejected',denied(rpc(a1,'festibolt_recovery_epoch',A['id'])))
 c,_=request('/auth/v1/token?grant_type=refresh_token',{'refresh_token':refresh['refresh_token']});check('revoked refresh rejected',c>=400)
 check('independent device remains active',epoch(a2,A)==e)
 c,_=logout(a2);check('second device logout HTTP 204',c==204)
 check('second device token rejected',denied(rpc(a2,'festibolt_recovery_epoch',A['id'])))
 c,_=logout(b);check('B logout HTTP 204',c==204)
 check('B token rejected',denied(rpc(b,'festibolt_recovery_epoch',B['id'])))
 print('RESULT',passed,'passed, 0 failed',flush=True)
finally:
 for s in sessions:
    try:logout(s)
    except Exception:pass
