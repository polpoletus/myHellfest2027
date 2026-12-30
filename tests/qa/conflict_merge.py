"""Two-device CAS conflict review. All account, profile and RPC data are synthetic."""
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from urllib.parse import urlparse
import os,threading,copy
from playwright.sync_api import sync_playwright

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass

def run():
    assets=Path(__file__).resolve().parents[2]/'myFestival'
    with ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(assets))) as server,sync_playwright() as pw:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox','--disable-background-networking','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
        base=f'http://127.0.0.1:{server.server_port}/'
        key='name:fleetwood mac'
        rows=[dict(kind='artist_preference',record_key=key,revision='1',seq='1',deleted=False,payload={'favorite':False,'rating':1})]
        receipts,errors,writes={},[],[]
        def mock(route):
            req=route.request
            if req.url.startswith(base):return route.continue_()
            if not (urlparse(req.url).hostname or '').endswith('.supabase.co'):return route.abort()
            name=urlparse(req.url).path.split('/')[-1]
            args=req.post_data_json
            if name=='token': data={'access_token':'synthetic','user':{'id':'72000000-0000-4000-8000-000000000001'}}
            elif name.endswith('epoch'):data={'epoch':'72000000-0000-4000-8000-000000000002'}
            elif name.endswith('music_profile_get'):data={'revision':'1','data':{'done':True,'genres':['family:metal'],'artists':[],'city':'Barcelona','country':'ES','radius':'world'}}
            elif name.endswith('pull_v2'):
                latest=rows[-1]
                data={'items':[latest] if int(latest['seq'])>int(args['p_after']) else [],'next_cursor':latest['seq'],'has_more':False}
            elif name.endswith('write_v2'):
                op=args['p_operation_id']
                if op in receipts:return route.fulfill(json=receipts[op])
                assert args['p_kind']=='artist_preference' and args['p_record_key']==key
                last=rows[-1]
                if args['p_expected_revision']!=last['revision']:
                    data={'status':'conflict','revision':last['revision'],'deleted':False}
                else:
                    data={'status':'applied','revision':str(int(last['revision'])+1),'seq':str(len(rows)+1),'deleted':False}
                    rows.append(dict(kind=args['p_kind'],record_key=key,revision=data['revision'],seq=data['seq'],deleted=False,payload=copy.deepcopy(args['p_payload'])))
                receipts[op]=data;writes.append((op,data['status'],copy.deepcopy(args['p_payload'])))
            else:return route.abort()
            route.fulfill(json=data)
        def newpage():
            p=browser.new_page(viewport={'width':390,'height':845},locale='es-ES')
            p.set_default_timeout(16000)
            p.on('pageerror',lambda e: errors.append(str(e)))
            p.context.route('**/*',mock)
            p.goto(base,wait_until='domcontentloaded')
            p.get_by_placeholder('Correo de FestiBolt').fill('qa@example.invalid')
            p.locator('fb-account input[type=password]').fill('synthetic')
            p.locator('fb-account form button').click()
            ready(p)
            return p
        def ready(p):
            p.locator('fb-account span').filter(has_text='Sincronizado').wait_for()
            if p.locator('dialog[open]').count():p.keyboard.press('Escape')
        def val(p,field):return p.evaluate('([k,f])=>globalPrefs(k)[f]',[key,field])
        def edit(p,field,value):assert p.evaluate('([k,f,v])=>saveGlobal(k,{[f]:v})',[key,field,value])
        def online(p,on):
            p.context.set_offline(not on)
            p.wait_for_function('v=>navigator.onLine===v',arg=on)
            # Playwright set_offline already emits the browser online event.
            # Dispatching a second event races the next conflict action.
        def see_conflict(p):
            p.locator('fb-account span').filter(has_text='Revisar cambios').wait_for()
            p.locator('fb-account details').evaluate('(d)=>d.open=true')
            p.get_by_role('button',name='Aceptar nube',exact=True).wait_for()
        a,b=newpage(),newpage()
        assert val(a,'rating')==val(b,'rating')==1
        online(b,False);edit(b,'rating',9);b.locator('fb-account span').filter(has_text='Sin conexión').wait_for()
        edit(a,'favorite',True);ready(a)
        assert rows[-1]['payload']=={'favorite':True,'rating':1}
        # Keep the profile RPC pending after the conflict is rendered.
        b.evaluate("""() => {
            const original=window.fetch;
            window.fetch=async (...args)=>{
                if(String(args[0]).endsWith('festibolt_music_profile_get')){
                    window.fetch=original;
                    await new Promise(resolve=>window.releaseProfile=resolve);
                }
                return original(...args);
            };
        }""")
        b.locator('fb-account details').evaluate('(d)=>d.open=true')
        online(b,True)
        b.wait_for_function('typeof window.releaseProfile==="function"')
        choices=b.locator('fb-account aside button')
        assert choices.count()==3 and all(btn.is_disabled() for btn in choices.all())
        assert len(writes)==2
        b.evaluate('window.releaseProfile()')
        see_conflict(b)
        print('PASS slow profile: no enabled conflict choices until sync completes',flush=True)
        merge=b.get_by_role('button',name='Combinar cambios compatibles',exact=True)
        assert merge.count()==1,'Independent favorite and rating changes conflict; no merge option'
        assert rows[-1]['payload']=={'favorite':True,'rating':1}
        assert val(b,'rating')==9
        preview=b.locator('fb-account aside p').filter(has_text='Resultado combinado:')
        assert 'Favorito: Sí' in preview.inner_text() and 'Valoración: 9' in preview.inner_text()
        merge.click();ready(b)
        assert rows[-1]['payload']=={'favorite':True,'rating':9}
        assert len(rows)==3 and [w[1] for w in writes]==['applied','conflict','applied']
        assert len({w[0] for w in writes})==3
        a.evaluate("window.dispatchEvent(new Event('online'))")
        a.wait_for_function("globalPrefs('name:fleetwood mac').rating===9")
        assert val(a,'favorite') and val(b,'favorite') and val(b,'rating')==9
        print('PASS independent changes: explicit merge preserves both fields across two browsers',flush=True)
        online(b,False);edit(b,'rating',3);b.locator('fb-account span').filter(has_text='Sin conexión').wait_for()
        # Change the same rating again while the first edit is already queued.
        edit(b,'rating',4);b.locator('fb-account span').filter(has_text='Sin conexión').wait_for()
        edit(a,'rating',5);ready(a);assert rows[-1]['payload']['rating']==5
        online(b,True);see_conflict(b)
        assert merge.count()==0,'Overlapping rating changes must not offer merge'
        assert val(b,'rating')==4 and writes[-1][2]['rating']==4
        assert '"rating":4' in b.locator('fb-account aside').inner_text().split(' · Nube ')[0]
        # Edit once more with the conflict already open. No new RPC write
        # may be sent before the user decides, or after accepting the cloud.
        attempts=len(writes)
        edit(b,'rating',6)
        see_conflict(b)
        assert '"rating":6' in b.locator('fb-account aside').inner_text().split(' · Nube ')[0]
        b.get_by_role('button',name='Aceptar nube',exact=True).click()
        try:ready(b)
        except Exception:
            print('DIAG',b.locator('fb-account').inner_text(),b.locator('fb-account small').all_text_contents(),b.locator('fb-account aside').inner_text(),rows,writes,errors,flush=True);raise
        assert val(b,'rating')==5 and val(b,'favorite') and rows[-1]['payload']=={'favorite':True,'rating':5}
        assert len(rows)==4 and len(writes)==attempts
        print('PASS overlapping changes: explicit conflict resolution only, no discarded field sent',flush=True)
        # Change a third field on the simulated server after the review is displayed.
        online(b,False);edit(b,'rating',7);b.locator('fb-account span').filter(has_text='Sin conexión').wait_for()
        edit(a,'listened',True);ready(a)
        online(b,True);see_conflict(b)
        merge.wait_for()
        remote=copy.deepcopy(rows[-1]);remote.update(revision=str(int(remote['revision'])+1),seq=str(len(rows)+1))
        remote['payload']['wishlist']=True;rows.append(remote)
        count=len(rows);attempts=len(writes)
        merge.click()
        b.wait_for_function("document.querySelector('fb-account').shadowRoot.querySelector('aside').textContent.includes('Pendiente: Sí')")
        assert len(rows)==count,'A stale merge overwrote the new cloud revision'
        # A concurrent pull can refresh the review before an old choice is sent.
        # Either no RPC was issued, or the stale CAS was rejected. In both paths
        # the count above proves no stale data was applied; fresh choice below
        # must preserve the third field.
        assert len(writes)==attempts or (len(writes)==attempts+1 and writes[-1][1]=='conflict')
        merge.click();ready(b)
        assert rows[-1]['payload']=={'favorite':True,'rating':7,'listened':True,'wishlist':True}
        assert len(rows)==count+1
        a.evaluate("window.dispatchEvent(new Event('online'))")
        a.wait_for_function("globalPrefs('name:fleetwood mac').rating===7")
        online(b,False);edit(b,'rating',1);b.locator('fb-account span').filter(has_text='Sin conexión').wait_for()
        edit(a,'rating',2);ready(a)
        online(b,True);see_conflict(b)
        edit(b,'rating',8);see_conflict(b)
        count=len(rows)
        b.get_by_role('button',name='Conservar mi cambio',exact=True).click();ready(b)
        assert len(rows)==count+1 and rows[-1]['payload']['rating']==val(b,'rating')==8
        print('PASS latest local rating survives explicit local choice in one write',flush=True)
        assert not errors,errors
        print('PASS third device changes after review: CAS rejects stale merge and a fresh review preserves all fields',flush=True)
        browser.close();server.shutdown()
if __name__=='__main__':run()
