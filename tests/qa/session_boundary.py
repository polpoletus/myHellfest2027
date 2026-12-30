"""R65: browser sign-out and aborted session responses. All RPC, Auth and data synthetic."""
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
import os,copy,json,threading
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass

def run():
    assets=Path(__file__).resolve().parents[2]/"myFestival"
    with ThreadingHTTPServer(("127.0.0.1",0),partial(Quiet,directory=str(assets))) as server,sync_playwright() as pw:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        browser=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH") or None,args=["--disable-background-networking","--no-proxy-server","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"])
        base=f"http://127.0.0.1:{server.server_port}/"
        artist="name:fleetwood mac"; other="name:metallica"
        account="72000000-0000-4000-8000-000000000001"
        epoch="72000000-0000-4000-8000-000000000002"
        rows=[]; errors=[]; profile={"revision":"0","data":None}; writes=[]; held=[]; requests=[]; receipts={}
        mode=""; auth_num=0; applied=0; refreshes=[]
        def reset():
            nonlocal mode,auth_num,applied
            rows[:]=[dict(kind="artist_preference",record_key=k,payload={"favorite":False},seq=str(i+1),revision="1",deleted=False) for i,k in enumerate([artist,other])]
            profile.update(revision="0",data=None);writes.clear();held.clear();requests.clear();receipts.clear()
            mode="";auth_num=0;applied=0;refreshes.clear()
        def mock(route):
            nonlocal mode,auth_num,applied
            req=route.request
            if req.url.startswith(base):
                # Dedicated primitive-only probe, appended after exact app source.
                # All other browser cases run the unmodified served account.js.
                if expose_post and urlparse(req.url).path.endswith("/account.js"):
                    return route.fulfill(content_type="text/javascript",body=(assets/"account.js").read_text()+"\nwindow.__r65Post=(...args)=>post(...args);")
                return route.continue_()
            if not (urlparse(req.url).hostname or "").endswith(".supabase.co"):return route.abort()
            name=urlparse(req.url).path.split("/")[-1];bearer=req.headers.get("authorization","")
            requests.append((name,bearer))
            if name=="token":
                auth_num+=1
                data={"access_token":f"synthetic-{auth_num}","refresh_token":f"refresh-{auth_num}","expires_in":3600,"user":{"id":account}}
                if "grant_type=refresh_token" in req.url:
                    refreshes.append(copy.deepcopy(data))
                    if mode=="hold_refresh":
                        mode="";held.append((route,copy.deepcopy(data)));return
            elif name=="logout":return route.fulfill(status=204)
            elif name.endswith("epoch"):
                if mode=="current_denied":mode="";return route.fulfill(status=401,json={})
                data={"epoch":epoch}
                if mode=="hold_epoch":
                    mode="";held.append((route,copy.deepcopy(data)));return
            elif name=="festibolt_music_profile_get":data=copy.deepcopy(profile)
            elif name=="festibolt_music_profile_save":
                args=req.post_data_json
                if args["p_revision"]==profile["revision"]:
                    profile.update(revision=str(int(profile["revision"])+1),data=copy.deepcopy(args["p_data"]))
                    data={**profile,"status":"applied"}
                else:data={**profile,"status":"conflict"}
            elif name.endswith("pull_v2"):
                data={"items":rows[int(req.post_data_json["p_after"]):],"next_cursor":str(len(rows)),"has_more":False}
                if mode=="hold_pull":
                    mode="";held.append((route,copy.deepcopy(data)));return
            elif name.endswith("receipt_v2"):
                args=req.post_data_json;found=receipts.get(args["p_operation_id"])
                data={"status":"found","outcome":found[1]} if found else {"status":"unknown"}
                if mode=="hold_receipt":
                    mode="";held.append((route,copy.deepcopy(data)));return
            elif name.endswith("write_v2"):
                args=req.post_data_json;writes.append((bearer,copy.deepcopy(args)));op=args["p_operation_id"]
                if op in receipts:
                    old,data=receipts[op];assert old==args
                else:
                    data=dict(revision=str(int(args["p_expected_revision"])+1),seq=str(len(rows)+1),deleted=False)
                    rows.append(dict(**data,kind=args["p_kind"],record_key=args["p_record_key"],payload=args["p_payload"]))
                    data["status"]="applied";receipts[op]=(copy.deepcopy(args),copy.deepcopy(data));applied+=1
                if mode=="hold_write":
                    mode="";held.append((route,copy.deepcopy(data)));return
                if mode=="lost_write":
                    mode="";return route.abort()
            else:return route.abort()
            route.fulfill(json=data)
        expose_post=False
        def newpage(expose=False):
            nonlocal expose_post
            reset();expose_post=expose
            page=browser.new_context(viewport={"width":390,"height":820},service_workers="block" if expose else "allow").new_page()
            if os.environ.get("R65_NO_LOCKS"):page.add_init_script("Object.defineProperty(navigator,'locks',{value:undefined})")
            page.on("pageerror",lambda e: errors.append(str(e)))
            page.on("dialog",lambda d:d.accept())
            page.set_default_timeout(12000);page.context.route("**/*",mock)
            page.goto(base,wait_until="domcontentloaded")
            login(page);ready(page);return page
        def login(page):
            page.get_by_placeholder("Correo de FestiBolt").fill("tester@example.invalid")
            page.locator("fb-account input[type=password]").fill("synthetic")
            page.locator("fb-account form button").click()
        def waitstatus(page,label):page.locator("fb-account span").filter(has_text=label).wait_for()
        def ready(page):
            for _ in range(120):
                if page.locator("fb-account span").filter(has_text="Sincronizado").is_visible(): break
                btn=page.get_by_role("button",name="Usar perfil de la nube",exact=True)
                if btn.is_visible():
                    try:btn.click(timeout=1000)
                    except Exception:
                        if btn.is_visible():raise
                page.wait_for_timeout(100)
            waitstatus(page,"Sincronizado")
            if page.locator("dialog[open]").count():page.keyboard.press("Escape")
        def pull(page):page.evaluate("window.dispatchEvent(new Event('online'))")
        def favorite(page,k=artist):return page.evaluate("(k)=>globalPrefs(k).favorite",k)
        def setfav(page,k=artist):return page.evaluate("(k)=>saveGlobal(k,{favorite:true})",k)
        def snapshot(page):
            return page.evaluate("""async()=>{const {openIndexedDBOutbox}=await import('./import-outbox.js');
                const db=await openIndexedDBOutbox({name:'festibolt-private-beta-qa'});
                try{return await db.transact(JSON.stringify(['festibolt-sync-v2','wcctmuykerwodgzmxdvl','72000000-0000-4000-8000-000000000001','72000000-0000-4000-8000-000000000002']),s=>({next:s,result:s}));}finally{db.close()}}""")
        def waitheld(page):
            for _ in range(100):
                if held:return held.pop()
                page.wait_for_timeout(50)
            raise AssertionError("request was not held")
        def logout(page):
            page.locator("fb-account details").evaluate("d=>d.open=true")
            page.get_by_role("button",name="Salir de la cuenta",exact=True).click()
            page.wait_for_function("document.body.classList.contains('fb-locked')")
        def signedout(page):
            page.locator("fb-account form button").wait_for();page.wait_for_function("!document.querySelector('fb-account').shadowRoot.querySelector('form button').disabled")
            assert page.locator("fb-account small[role=alert]").filter(has_text="Sesión cerrada").count()
        page=newpage()
        page.context.set_offline(True);page.wait_for_function("!navigator.onLine")
        assert page.evaluate("([a,b])=>fbCommit({},[{p:['artists',a,'favorite'],v:true},{p:['artists',b,'favorite'],v:true}])",[artist,other]) is True
        waitstatus(page,"Sin conexión")
        # A previous cycle can report offline before this edit reaches IndexedDB.
        # Wait only for staging. Unexpected or duplicate operations must still fail.
        for _ in range(120):
            queue=snapshot(page)["queue"]
            if len(queue)>=2:break
            page.wait_for_timeout(50)
        assert len(queue)==2 and {o["recordKey"] for o in queue}=={artist,other},queue
        assert all(o["kind"]=="artist_preference" and o["status"]=="queued"
                   and o["payload"]["favorite"] is True for o in queue),queue
        ids={o["operationId"] for o in queue}
        assert len(ids)==2 and not writes and not applied
        mode="hold_write";page.context.set_offline(False);pull(page)
        route,data=waitheld(page);assert len(writes)==1 and applied==1
        logout(page);cut=len(requests);route.fulfill(json=data);signedout(page)
        after=snapshot(page)
        if os.environ.get("R65_BASELINE"):
            assert len(writes)==2 and applied==2 and not after["queue"],(writes,after)
            print("REPRODUCED BASELINE: after sign-out clicked, second queued cloud write sent before Auth logout; both mutations applied",flush=True)
        else:
            assert len(writes)==1 and applied==1,requests
            assert not any(n.endswith("write_v2") or n.endswith("pull_v2") or n.endswith("epoch") for n,b in requests[cut:]),requests[cut:]
            assert {o["operationId"] for o in after["queue"]}==ids
            assert sorted(o["status"] for o in after["queue"])==["queued","uncertain"],after
            assert favorite(page) and favorite(page,other)
            print("PASS sign-out boundary: held first write may have committed; no new RPC; both UUIDs retained as uncertain/queued",flush=True)
            login(page);ready(page)
            assert applied==2 and len(writes)==3 and writes[0][1]["p_operation_id"]==writes[1][1]["p_operation_id"] and not snapshot(page)["queue"]
            assert favorite(page) and favorite(page,other)
            print("PASS next sign-in retries same UUID only, then pending second write; exactly two remote effects",flush=True)
        page.context.close()
        if not os.environ.get("R65_NO_LOCKS"):
            page=newpage()
            page.evaluate("()=>{void navigator.locks.request('festibolt-sync',()=>new Promise(r=>{window.r65Release=r}));}")
            page.wait_for_function("typeof window.r65Release==='function'")
            pull(page);page.wait_for_timeout(150);logout(page)
            if os.environ.get("R65_BASELINE"):
                page.wait_for_timeout(350)
                assert page.locator("fb-account form button").is_disabled()
                print("REPRODUCED BASELINE: sign-out cannot finish while sync awaits a held Web Lock",flush=True)
                page.evaluate("window.r65Release()");signedout(page)
            else:
                signedout(page)
                assert page.evaluate("typeof window.r65Release==='function'")
                page.evaluate("window.r65Release()")
                print("PASS sign-out cancels pending Web Lock acquisition, without waiting for another holder",flush=True)
            page.context.close()
        if os.environ.get("R65_MAIN_ONLY"):
            assert not errors,errors;browser.close();server.shutdown();return
        for response_code in (401,200):
            page=newpage()
            backup=page.evaluate("fbBackupData()")
            mode="lost_write";assert setfav(page)
            for _ in range(120):
                ss=snapshot(page)
                if ss["queue"] and ss["queue"][0]["status"]=="uncertain":break
                page.wait_for_timeout(100)
            assert applied==1 and len(writes)==1 and ss["queue"][0]["status"]=="uncertain"
            old_id=ss["queue"][0]["operationId"]
            page.evaluate("""b=>{const p=fbPrepareBackup(b);fbRestoreAtomic({[catalogKey]:p.catalog,[key]:p.preferences,[libraryKey]:p.manualArtists,[concertKey]:p.concerts});location.reload()}""",backup)
            page.wait_for_function("document.body.classList.contains('fb-locked')")
            login(page);waitstatus(page,"Restauración pendiente")
            mode="hold_receipt"
            page.get_by_role("button",name="Comprobar resultado original (solo lectura)",exact=True).click()
            route,data=waitheld(page);assert len(writes)==1
            old_bearer=requests[-1][1]
            logout(page);signedout(page)
            login(page);waitstatus(page,"Restauración pendiente")
            n=len(requests)
            if response_code==401:route.fulfill(status=401,json={})
            else:route.fulfill(json=data)
            page.wait_for_timeout(450)
            if os.environ.get("R65_BASELINE"):
                if response_code==401:
                    assert page.locator("fb-account form button").is_visible()
                    print("REPRODUCED BASELINE: 401 from old receipt read invalidates next same-account session",flush=True)
                else:
                    assert any(b!=old_bearer and name.endswith("epoch") for name,b in requests[n:]),requests[n:]
                    print("REPRODUCED BASELINE: late successful receipt read continues with newer session bearer",flush=True)
            else:
                assert not page.locator("fb-account form button").is_visible()
                assert page.get_by_role("button",name="Comprobar resultado original (solo lectura)",exact=True).is_visible()
                assert not page.get_by_role("button",name="Archivar cambios anteriores y revisar copia",exact=True).count()
                assert not any(name.endswith("epoch") for name,b in requests[n:]),requests[n:]
                assert snapshot(page)["queue"][0]["operationId"]==old_id and len(writes)==1 and applied==1
                page.get_by_role("button",name="Comprobar resultado original (solo lectura)",exact=True).click()
                # Archive available only with Web Locks; even without locks result must be visible.
                page.locator("fb-account p").filter(has_text="recibo histórico").wait_for()
                print(f"PASS stale {response_code} receipt cannot close, continue under or alter newer session; new explicit read works",flush=True)
            page.context.close()
        # A refresh initiated by the old read must not replace the new
        # sign-in's tokens after sign-out and sign-in finish.
        page=newpage();backup=page.evaluate("fbBackupData()")
        mode="lost_write";assert setfav(page)
        for _ in range(120):
            ss=snapshot(page)
            if ss["queue"] and ss["queue"][0]["status"]=="uncertain":break
            page.wait_for_timeout(100)
        assert ss["queue"][0]["status"]=="uncertain"
        page.evaluate("""b=>{const p=fbPrepareBackup(b);fbRestoreAtomic({[catalogKey]:p.catalog,[key]:p.preferences,[libraryKey]:p.manualArtists,[concertKey]:p.concerts});location.reload()}""",backup)
        page.wait_for_function("document.body.classList.contains('fb-locked')")
        login(page);waitstatus(page,"Restauración pendiente")
        page.evaluate("()=>{const now=Date.now.bind(Date);Date.now=()=>now()+3600000}")
        mode="hold_refresh";page.get_by_role("button",name="Comprobar resultado original (solo lectura)",exact=True).click()
        route,data=waitheld(page);assert data["refresh_token"].startswith("refresh-")
        old_bearer="Bearer "+data["access_token"]
        logout(page);signedout(page);login(page);waitstatus(page,"Restauración pendiente")
        new_bearer="Bearer synthetic-"+str(auth_num);n=len(requests)
        assert new_bearer!=old_bearer
        route.fulfill(json=data);page.wait_for_timeout(500)
        if os.environ.get("R65_BASELINE"):
            assert any(b==old_bearer and name.endswith("epoch") for name,b in requests[n:]),requests[n:]
            print("REPRODUCED BASELINE: delayed refresh installs tokens of old login and resumes its read",flush=True)
        else:
            assert not page.locator("fb-account form button").is_visible()
            assert not any(b==old_bearer for name,b in requests[n:]),requests[n:]
            page.get_by_role("button",name="Comprobar resultado original (solo lectura)",exact=True).click()
            page.locator("fb-account p").filter(has_text="recibo histórico").wait_for()
            assert any(b==new_bearer and name.endswith("receipt_v2") for name,b in requests[n:]),requests[n:]
            print("PASS stale refresh response cannot install previous login tokens; new explicit read uses new bearer",flush=True)
        page.context.close()
        if not os.environ.get("R65_BASELINE"):
            page=newpage();rows.append(dict(kind="artist_preference",record_key=artist,payload={"favorite":True},seq=str(len(rows)+1),revision="2",deleted=False))
            mode="hold_pull";pull(page);route,data=waitheld(page)
            logout(page);cut=len(requests);route.fulfill(json=data);signedout(page)
            assert not any(n.endswith("epoch") or n.endswith("pull_v2") or n.endswith("write_v2") or n.endswith("profile_get") for n,b in requests[cut:])
            assert not favorite(page)
            print("PASS in-flight read at sign-out does not apply data or continue profile requests",flush=True)
            login(page);ready(page);assert favorite(page)
            mode="current_denied";pull(page)
            page.locator("fb-account form button").wait_for()
            assert page.evaluate("document.body.classList.contains('fb-locked')")
            print("PASS genuine 401 for current session still closes it",flush=True)
            page.context.close()
            # Targeted primitive probe: append a test hook to the actual
            # account module (service worker disabled for this case only).
            page=newpage(expose=True)
            page.evaluate("()=>{const now=Date.now.bind(Date);Date.now=()=>now()+3600000}")
            mode="hold_refresh";n=len(refreshes);start=len(requests)
            page.evaluate("()=>{window.r65Both=Promise.all([__r65Post('rest/v1/rpc/festibolt_recovery_epoch',{p_account_id:'72000000-0000-4000-8000-000000000001'}),__r65Post('rest/v1/rpc/festibolt_recovery_epoch',{p_account_id:'72000000-0000-4000-8000-000000000001'})])}")
            route,data=waitheld(page);page.wait_for_timeout(150);assert len(refreshes)==n+1
            bearer="Bearer "+data["access_token"];route.fulfill(json=data)
            got=page.evaluate("window.r65Both");assert got==[{"epoch":epoch},{"epoch":epoch}]
            assert sum(name.endswith("epoch") and b==bearer for name,b in requests[start:])>=2
            print("PASS primitive probe: concurrent REST calls share one renewal and use renewed bearer",flush=True)
            mode="hold_epoch"
            page.evaluate("()=>{window.r65Old=__r65Post('rest/v1/rpc/festibolt_recovery_epoch',{p_account_id:'72000000-0000-4000-8000-000000000001'}).catch(e=>e.message)}")
            route,data=waitheld(page)
            page.evaluate("()=>{const now=Date.now.bind(Date);Date.now=()=>now()+3600000}")
            assert page.evaluate("__r65Post('rest/v1/rpc/festibolt_recovery_epoch',{p_account_id:'72000000-0000-4000-8000-000000000001'})")=={"epoch":epoch}
            route.fulfill(status=401,json={});assert page.evaluate("window.r65Old")=="HTTP 401"
            assert not page.locator("fb-account form button").is_visible()
            assert page.evaluate("__r65Post('rest/v1/rpc/festibolt_recovery_epoch',{p_account_id:'72000000-0000-4000-8000-000000000001'})")=={"epoch":epoch}
            print("PASS primitive probe: delayed 401 for previous access token cannot invalidate renewed token",flush=True)
        assert not errors,errors;browser.close();server.shutdown()

if __name__=="__main__":run()
