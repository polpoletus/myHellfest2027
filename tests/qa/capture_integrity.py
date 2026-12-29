"""R64: synthetic storage interruption and exact capture recovery. Nothing accesses production."""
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
        path=os.environ.get("CHROMIUM_PATH")
        browser=pw.chromium.launch(executable_path=path or None,args=["--disable-background-networking","--no-proxy-server","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"])
        base=f"http://127.0.0.1:{server.server_port}/"
        artist="name:fleetwood mac"; other="name:metallica"
        account="72000000-0000-4000-8000-000000000001"
        epoch="72000000-0000-4000-8000-000000000002"
        prefix=f"fb.pending.{account}.{epoch}."
        rows=[]; errors=[]; profile={"revision":"0","data":None}; writes=[]; held=[]; pause_pull=False
        def reset():
            rows[:]=[dict(kind="artist_preference",record_key=k,payload={"favorite":False},seq=str(i+1),revision="1",deleted=False) for i,k in enumerate([artist,other])]
            profile.update(revision="0",data=None);writes.clear()
        def mock(route):
            nonlocal pause_pull
            req=route.request
            if req.url.startswith(base):return route.continue_()
            if not (urlparse(req.url).hostname or "").endswith(".supabase.co"):return route.abort()
            name=urlparse(req.url).path.split("/")[-1]
            if name=="token":data={"access_token":"synthetic","user":{"id":account}}
            elif name=="logout":return route.fulfill(status=204)
            elif name.endswith("epoch"):data={"epoch":epoch}
            elif name=="festibolt_music_profile_get":data=copy.deepcopy(profile)
            elif name=="festibolt_music_profile_save":
                args=req.post_data_json
                if args["p_revision"]==profile["revision"]:
                    profile.update(revision=str(int(profile["revision"])+1),data=copy.deepcopy(args["p_data"]))
                    data={**profile,"status":"applied"}
                else:data={**profile,"status":"conflict"}
            elif name.endswith("pull_v2"):
                data={"items":rows[int(req.post_data_json["p_after"]):],"next_cursor":str(len(rows)),"has_more":False}
                if pause_pull:
                    pause_pull=False;held.append((route,copy.deepcopy(data)));return
            elif name.endswith("write_v2"):
                args=req.post_data_json;writes.append(args)
                data=dict(revision=str(int(args["p_expected_revision"])+1),seq=str(len(rows)+1),deleted=False)
                rows.append(dict(**data,kind=args["p_kind"],record_key=args["p_record_key"],payload=args["p_payload"]))
                data["status"]="applied"
            else:return route.abort()
            route.fulfill(json=data)
        def newpage():
            reset()
            page=browser.new_context(viewport={"width":390,"height":820}).new_page()
            if os.environ.get("R64_NO_LOCKS"):page.add_init_script("Object.defineProperty(navigator,'locks',{value:undefined})")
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
        def pending(page):return page.evaluate("p=>Object.entries(localStorage).filter(([k])=>k.startsWith(p))",prefix)
        def intents(page):return page.evaluate("()=>Object.entries(localStorage).filter(([k])=>k.startsWith('myFestival.journal.v2.myFestival.preferences.v1.')).map(([k,v])=>[k,JSON.parse(v)]).filter(([,v])=>v.cloudIntent)")
        def fault(page,mode):
            page.evaluate("""mode=>{window.r64Mode=mode;window.r64Count=0; if(window.r64Set)return;window.r64Set=Storage.prototype.setItem;
            Storage.prototype.setItem=function(k,v){
              if(window.r64Mode==='journal'&&k.startsWith('myFestival.journal.v2.myFestival.preferences.v1.'))throw new DOMException('synthetic journal quota','QuotaExceededError');
              if(k.startsWith('fb.pending.')&&(window.r64Mode==='quota'||(window.r64Mode==='partial'&&++window.r64Count===2)))throw new DOMException('synthetic quota','QuotaExceededError');
              if(window.r64Mode==='clear'&&k.startsWith('myFestival.journal.v2.myFestival.preferences.v1.')&&JSON.parse(this.getItem(k)||'null')?.cloudIntent&&!JSON.parse(v).cloudIntent)throw new DOMException('synthetic clear failure','QuotaExceededError');
              return window.r64Set.call(this,k,v);
            }}""",mode)
        def export(page):
            with page.expect_download() as got:page.get_by_role("button",name="Descargar cambios protegidos",exact=True).click()
            return json.loads(Path(got.value.path()).read_text())
        page=newpage()
        fault(page,"quota")
        assert setfav(page) is True and favorite(page) is True and not pending(page)
        if os.environ.get("R64_BASELINE"):
            waitstatus(page,"Solo local")
            pull(page);ready(page)
            assert favorite(page) is False and len(writes)==0
            print("REPRODUCED BASELINE: confirmed local favorite lost on next pull after synthetic pending-storage quota failure; false Sync status; zero cloud writes",flush=True)
            assert not errors,errors;browser.close();server.shutdown();return
        waitstatus(page,"Cambios locales protegidos")
        assert len(intents(page))==1 and favorite(page) is True and not writes
        pull(page);page.wait_for_timeout(400);assert favorite(page) is True and not writes
        data=export(page);assert data["intents"]==intents(page) and data["pending"]==[] and data["queue"]==[]
        assert page.evaluate("(k)=>saveGlobal(k,{favorite:false})",artist) is False
        assert page.evaluate("(k)=>saveGlobal(k,{artistNotes:'Synthetic local note'})",artist) is True
        page.reload(wait_until="domcontentloaded");login(page);waitstatus(page,"Cambios locales protegidos")
        assert favorite(page) is True and not writes and len(intents(page))==1
        print("PASS quota failure: durable journal marker survives reload; local favorite and notes retained; remote and false synced blocked; exact export",flush=True)
        if os.environ.get("R64_NO_LOCKS"):
            assert page.get_by_role("button",name="Reintentar captura local",exact=True).count()==0
            print("PASS no Web Locks: manual retry unavailable; export and protection remain",flush=True)
        else:
            page.get_by_role("button",name="Reintentar captura local",exact=True).click();ready(page)
            assert favorite(page) is True and not intents(page) and len(writes)==1 and writes[0]["p_payload"]["favorite"] is True
            print("PASS explicit retry after storage recovered: exactly one cloud write, no marker left",flush=True)
        page.context.close()
        if os.environ.get("R64_NO_LOCKS"):
            assert not errors,errors;browser.close();server.shutdown();return
        for mode in ("partial","clear","crash"):
            page=newpage()
            if mode=="crash":
                page.evaluate("()=>{window.fbCloudJournalCommitted=()=>{throw Error('synthetic interruption after durable write')}}")
                assert setfav(page) is True
            else:
                fault(page,mode)
                assert page.evaluate("([a,b])=>fbCommit({},[{p:['artists',a,'favorite'],v:true},{p:['artists',b,'favorite'],v:true}])",[artist,other]) is True
            pull(page);waitstatus(page,"Cambios locales protegidos");assert not writes
            assert favorite(page) is True and len(intents(page))==1
            if mode!="crash":assert favorite(page,other) is True
            expected=0 if mode=="crash" else 1 if mode=="partial" else 2
            assert len(pending(page))==expected,(mode,pending(page))
            fault(page,"none")
            page.reload(wait_until="domcontentloaded");login(page);waitstatus(page,"Cambios locales protegidos")
            page.get_by_role("button",name="Reintentar captura local",exact=True).click();ready(page)
            assert len(writes)==(1 if mode=="crash" else 2) and len(intents(page))==0
            assert all(x["p_payload"]["favorite"] is True for x in writes)
            print("PASS",mode,"durable marker, no early network, verified explicit retry without duplicate writes",flush=True)
            page.context.close()
        page=newpage();fault(page,"journal")
        assert setfav(page) is False and favorite(page) is False and not writes and not intents(page)
        print("PASS initial journal quota rejects edit, no misleading local success or pending marker",flush=True)
        page.context.close()
        page=newpage()
        pause_pull=True;pull(page)
        for _ in range(60):
            if held:break
            page.wait_for_timeout(50)
        assert held,"pull not held"
        fault(page,"quota");assert setfav(page) is True
        route,data=held.pop();route.fulfill(json=data)
        waitstatus(page,"Cambios locales protegidos");page.wait_for_timeout(400)
        assert favorite(page) is True and not writes and len(intents(page))==1
        print("PASS in-flight pull returns after fault: no overwrite or falsely synchronized status",flush=True)
        page.context.close()
        page=newpage();second=page.context.new_page()
        second.on("dialog",lambda d:d.accept());second.on("pageerror",lambda e: errors.append(str(e)))
        second.goto(base,wait_until="domcontentloaded");login(second);ready(second)
        fault(page,"quota");assert setfav(page) is True
        pull(second);waitstatus(second,"Cambios locales protegidos")
        assert second.evaluate("(k)=>fbFreshLocal(key,state).artists[k].favorite",artist) is True
        assert second.evaluate("(k)=>saveGlobal(k,{favorite:false})",artist) is False
        assert not writes and len(intents(second))==1
        print("PASS second current-version tab sees durable protection, cannot overwrite pending favorite",flush=True)
        page.context.close()
        page=newpage();fault(page,"partial")
        assert page.evaluate("([a,b])=>fbCommit({},[{p:['artists',a,'favorite'],v:true},{p:['artists',b,'favorite'],v:true}])",[artist,other]) is True
        waitstatus(page,"Cambios locales protegidos");fault(page,"none")
        # A concurrent/legacy writer changed the raw value; do not overwrite it.
        page.evaluate("([p,k])=>localStorage.setItem(p+JSON.stringify(['artist_preference',k]),JSON.stringify({favorite:false,rating:7}))",[prefix,artist])
        page.get_by_role("button",name="Reintentar captura local",exact=True).click()
        page.wait_for_timeout(600);assert not writes and len(intents(page))==1
        assert any(json.loads(v)=={"favorite":False,"rating":7} for k,v in pending(page))
        # A direct legacy restore must retain the marker; its stale stamp precludes retry.
        page.evaluate("""()=>{const p=fbPrepareBackup(fbBackupData());fbRestoreAtomic({[catalogKey]:p.catalog,[key]:p.preferences,[libraryKey]:p.manualArtists,[concertKey]:p.concerts});location.reload()}""")
        login(page);waitstatus(page,"Cambios locales protegidos")
        assert len(intents(page))==1 and not writes
        assert page.get_by_role("button",name="Reintentar captura local",exact=True).count()==0
        print("PASS changed raw and legacy restore: no retry/replay, marker export preserved",flush=True)
        assert not errors,errors;browser.close();server.shutdown()

if __name__=="__main__":run()
