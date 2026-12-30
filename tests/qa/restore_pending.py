"""R61 backup/outbox regression. python tests/qa/restore_pending.py from repo root.
Requires Playwright Chromium, or CHROMIUM_PATH set to its executable.
No API requests leave localhost. All test identities and changes are synthetic.
"""
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
import os
import copy
import json
from pathlib import Path
import threading
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass

def run():
    assets=Path(__file__).resolve().parents[2]/"myFestival"
    with ThreadingHTTPServer(("127.0.0.1",0),partial(Quiet,directory=str(assets))) as server, sync_playwright() as pw:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        path=os.environ.get("CHROMIUM_PATH")
        browser=pw.chromium.launch(executable_path=path or None,args=["--disable-background-networking","--no-proxy-server","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"])
        base=f"http://127.0.0.1:{server.server_port}/"
        rows,errors=[],[]
        deny=None
        profile={"revision":"0","data":None}
        def mock(route):
            req=route.request
            if req.url.startswith(base):return route.continue_()
            if not (urlparse(req.url).hostname or "").endswith(".supabase.co"):return route.abort()
            name=urlparse(req.url).path.split("/")[-1]
            if name=="token":
                if deny=="password":return route.fulfill(status=400,json={})
                data={"access_token":"synthetic","user":{"id":"72000000-0000-4000-8000-000000000001"}}
            elif name=="logout":return route.fulfill(status=204)
            elif name.endswith("epoch"):
                if deny in (401,403):return route.fulfill(status=deny,json={})
                data={"epoch":"72000000-0000-4000-8000-000000000002"}
            elif name=="festibolt_music_profile_get":
                data=copy.deepcopy(profile)
            elif name=="festibolt_music_profile_save":
                args=req.post_data_json
                if args["p_revision"]==profile["revision"]:
                    profile.update(revision=str(int(profile["revision"])+1),data=copy.deepcopy(args["p_data"]))
                    data={**profile,"status":"applied"}
                else:data={**profile,"status":"conflict"}
            elif name.endswith("pull_v2"):
                data={"items":rows[int(req.post_data_json["p_after"]):],"next_cursor":str(len(rows)),"has_more":False}
            elif name.endswith("write_v2"):
                args=req.post_data_json
                data=dict(revision=str(int(args["p_expected_revision"])+1),seq=str(len(rows)+1),deleted=False)
                rows.append(dict(**data,kind=args["p_kind"],record_key=args["p_record_key"],payload=args["p_payload"]))
                data["status"]="applied"
                if deny=="lost_write":return route.abort()
            else: return route.abort()
            route.fulfill(json=data)
        def newpage(width=390):
            page=browser.new_context(viewport={"width":width,"height":820}).new_page()
            if os.environ.get("R61_NO_LOCKS"):
                page.add_init_script("Object.defineProperty(navigator,'locks',{value:undefined})")
            page.on("pageerror",lambda e: errors.append(str(e)))
            page.set_default_timeout(12000)
            page.context.route("**/*",mock)
            page.goto(base,wait_until="domcontentloaded")
            page.locator("fb-account form button").wait_for()
            assert not page.locator("main").first.is_visible()
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
            return page
        def login(page):
            page.get_by_placeholder("Correo de FestiBolt").fill("tester@example.invalid")
            page.locator("fb-account input[type=password]").fill("synthetic")
            page.locator("fb-account form button").click()
        def ready(page):
            page.locator("fb-account span").filter(has_text="Sincronizado").wait_for()
            if page.locator("dialog[open]").count():page.keyboard.press("Escape")
            assert page.locator("main").first.is_visible()
        def pull(page):
            page.evaluate("window.dispatchEvent(new Event('online'))")

        # Same priority conflict twice. Restore must identify the exact date or set
        # and a mixed decision must upload only the selected performance.
        if not os.environ.get("R61_BASELINE"):
            for fid,stem,suffixes,labels in [
                ("starlite-marbella-2027","a23d8692184c21",["0804","0805"],["2027-08-04","2027-08-05"]),
                ("asot-rotterdam-2027","39a7780216cd86",["2","3"],["Solo Set","Vinyl Set"]),
            ]:
                ids=[f"{fid}-{stem}-{suffix}" for suffix in suffixes]
                for i,ident in enumerate(ids):
                    rows.append(dict(kind="event_preference",record_key=json.dumps([fid,ident],separators=(",",":")),
                                     payload={"priority":"must"},seq=str(i+1),revision="1",deleted=False))
                p=newpage()
                login(p)
                ready(p)
                fixture=p.evaluate("fbBackupData()")
                for ident in ids:
                    fixture["preferences"]["events"][fid][ident]["priority"]="no"
                p.on("dialog",lambda d:d.accept())
                p.locator("#backup-file").set_input_files({"name":"paired.json","mimeType":"application/json","buffer":json.dumps(fixture).encode()})
                p.wait_for_function("document.body.classList.contains('fb-locked')")
                login(p)
                cloud=p.locator('fb-account button[data-sync-choice="initial-cloud"]')
                cloud.nth(1).wait_for()
                titles=cloud.evaluate_all("a=>a.map(b=>b.previousElementSibling.textContent)")
                assert len(rows)==2 and len(titles)==2 and all(label in titles[i] for i,label in enumerate(labels)),titles
                cloud.first.click()
                cloud.nth(1).wait_for(state="detached")
                p.locator('fb-account button[data-sync-choice="initial-local"]').click()
                ready(p)
                assert len(rows)==3 and json.loads(rows[-1]["record_key"])==[fid,ids[1]] and rows[-1]["payload"]["priority"]=="no"
                assert p.evaluate("([f,ids])=>ids.map(id=>state.events[f][id].priority)",[fid,ids])==["must","no"]
                p.context.close()
                rows.clear()
                profile.update(revision="0",data=None)
                print("PASS independent restore choices",fid,flush=True)

        artist="name:fleetwood mac"
        rows.append(dict(kind="artist_preference",record_key=artist,payload={"favorite":False},seq="1",revision="1",deleted=False))
        a=newpage()
        login(a)
        ready(a)
        assert not a.evaluate("globalPrefs('name:fleetwood mac').favorite")
        # Actual IndexedDB outbox and actual local restore. All network calls synthetic.
        def queued(page):
            return page.evaluate("""async()=>{const {openIndexedDBOutbox}=await import('./import-outbox.js');
                const db=await openIndexedDBOutbox({name:'festibolt-private-beta-qa'});
                try{return await db.transact(JSON.stringify(['festibolt-sync-v2','wcctmuykerwodgzmxdvl','72000000-0000-4000-8000-000000000001','72000000-0000-4000-8000-000000000002']),s=>({next:s,result:s.queue.map(x=>({status:x.status,payload:x.payload,operationId:x.operationId}))}));}finally{db.close()}}""")
        def wait_queued(page):
            for _ in range(60):
                q=queued(page)
                if q:return q
                page.wait_for_timeout(100)
            raise AssertionError("no queued row; pending keys="+str(page.evaluate("Object.keys(localStorage).filter(k=>k.startsWith('fb.pending.'))")))
        backup=a.evaluate("fbBackupData()")
        backup["preferences"]["artists"][artist]={"favorite":False,"note":"Nota de copia sintética"}
        a.context.set_offline(True)
        a.wait_for_function("!navigator.onLine")
        a.evaluate("saveGlobal('name:fleetwood mac',{favorite:true})")
        a.locator("fb-account span").filter(has_text="Sin conexión").wait_for()
        before=wait_queued(a)
        assert len(before)==1 and before[0]["status"]=="queued" and before[0]["payload"]["favorite"] is True,before
        assert len(rows)==1
        print("PASS offline edit is durably queued in real IndexedDB",flush=True)
        a.on("dialog",lambda d:d.accept())
        a.locator("#backup-file").set_input_files({"name":"synthetic.json","mimeType":"application/json","buffer":json.dumps(backup).encode()})
        if os.environ.get("R61_BASELINE"):
            a.wait_for_function("document.body.classList.contains('fb-locked')")
            assert a.evaluate("state.artists['name:fleetwood mac'].favorite") is False
            a.context.set_offline(False)
            login(a)
            for _ in range(80):
                if len(rows)>1:break
                a.wait_for_timeout(100)
            print("baseline status",a.locator("fb-account span").text_content(),"writes",len(rows)-1,"local",a.evaluate("state.artists['name:fleetwood mac'].favorite"),flush=True)
            assert len(rows)==2 and rows[-1]["payload"]["favorite"] is True
            print("REPRODUCED: old offline outbox automatically sent on login after restore, before any review or consent",flush=True)
        else:
            a.locator("fb-account span").filter(has_text="Copia no restaurada").wait_for()
            assert a.evaluate("state.artists['name:fleetwood mac'].favorite") is True
            assert queued(a)==before and len(rows)==1
            print("PASS restore blocked before replacing data while unsent IndexedDB operation exists",flush=True)
            a.context.set_offline(False);ready(a)
            assert len(rows)==2 and rows[-1]["payload"]["favorite"] is True and not queued(a)
            # Original backup can now be restored; remote conflict requires an explicit choice.
            a.locator("#backup-file").set_input_files({"name":"synthetic.json","mimeType":"application/json","buffer":json.dumps(backup).encode()})
            a.wait_for_function("document.body.classList.contains('fb-locked')")
            login(a);a.get_by_role("button",name="Conservar y subir mi cambio").wait_for()
            assert len(rows)==2 and a.evaluate("state.artists['name:fleetwood mac'].favorite") is False
            a.get_by_role("button",name="Conservar y subir mi cambio").click()
            ready(a)
            assert len(rows)==3 and rows[-1]["payload"]["favorite"] is False
            print("PASS after acknowledgement, restore and explicit local/nube review still work",flush=True)
            # Simulate legacy restore or a second-tab race that bypassed the new preflight.
            a.context.set_offline(True);a.wait_for_function("!navigator.onLine")
            a.evaluate("saveGlobal('name:fleetwood mac',{favorite:true})")
            a.locator("fb-account span").filter(has_text="Sin conexión").wait_for()
            old=wait_queued(a)
            assert len(old)==1 and old[0]["status"]=="queued"
            a.evaluate("""b=>{const p=fbPrepareBackup(b);fbRestoreAtomic({[catalogKey]:p.catalog,[key]:p.preferences,[libraryKey]:p.manualArtists,[concertKey]:p.concerts});location.reload()}""",backup)
            a.wait_for_function("document.body.classList.contains('fb-locked')")
            a.context.set_offline(False);login(a)
            a.locator("fb-account span").filter(has_text="Restauración pendiente").wait_for()
            assert len(rows)==3 and queued(a)==old
            assert a.evaluate("state.artists['name:fleetwood mac'].favorite") is False
            pull(a);a.wait_for_timeout(800)
            assert len(rows)==3 and queued(a)==old
            print("PASS legacy/racing restore quarantines old outbox without replay, preserves restored data and operation UUID",flush=True)
            a.reload(wait_until="domcontentloaded");login(a)
            a.locator("fb-account span").filter(has_text="Restauración pendiente").wait_for()
            assert len(rows)==3 and queued(a)==old
            print("PASS restore-outbox quarantine persists after reload/login",flush=True)
            # A different fresh synthetic browser contains an old localStorage patch
            # that did not reach IndexedDB before the restore.
            p=newpage(320);login(p);ready(p)
            p.context.set_offline(True);p.wait_for_function("!navigator.onLine")
            pending_key='fb.pending.72000000-0000-4000-8000-000000000001.72000000-0000-4000-8000-000000000002.'+json.dumps(["artist_preference",artist],separators=(',',':'))
            p.evaluate("""([k,b])=>{localStorage.setItem(k,JSON.stringify({favorite:true}));const data=fbPrepareBackup(b);fbRestoreAtomic({[catalogKey]:data.catalog,[key]:data.preferences,[libraryKey]:data.manualArtists,[concertKey]:data.concerts});location.reload()}""",[pending_key,backup])
            p.wait_for_function("document.body.classList.contains('fb-locked')")
            p.context.set_offline(False);login(p)
            p.locator("fb-account span").filter(has_text="Restauración pendiente").wait_for()
            assert len(rows)==3 and not queued(p)
            assert p.evaluate("(k)=>JSON.parse(localStorage.getItem(k)).favorite",pending_key) is True
            assert p.evaluate("state.artists['name:fleetwood mac'].favorite") is False
            print("PASS pending localStorage patch also quarantined without staging or sending",flush=True)
            # A request can have committed before its response is lost. No
            # automatic retry, archive, or reversal is justified by restoring.
            u=newpage(390);login(u);ready(u)
            deny="lost_write"
            u.evaluate("saveGlobal('name:fleetwood mac',{favorite:true})")
            for _ in range(80):
                qrow=queued(u)
                if qrow and qrow[0]["status"]=="uncertain":break
                u.wait_for_timeout(100)
            assert len(rows)==4 and rows[-1]["payload"]["favorite"] is True
            assert len(qrow)==1 and qrow[0]["status"]=="uncertain",qrow
            u.context.set_offline(True);u.wait_for_function("!navigator.onLine")
            u.on("dialog",lambda d:d.accept())
            u.locator("#backup-file").set_input_files({"name":"synthetic.json","mimeType":"application/json","buffer":json.dumps(backup).encode()})
            u.locator("fb-account span").filter(has_text="Copia no restaurada").wait_for()
            assert queued(u)==qrow and u.evaluate("state.artists['name:fleetwood mac'].favorite") is True
            print("PASS restore blocked on uncertain operation after simulated committed write with lost response",flush=True)
            u.evaluate("""b=>{const p=fbPrepareBackup(b);fbRestoreAtomic({[catalogKey]:p.catalog,[key]:p.preferences,[libraryKey]:p.manualArtists,[concertKey]:p.concerts});location.reload()}""",backup)
            u.wait_for_function("document.body.classList.contains('fb-locked')")
            deny=None
            u.context.set_offline(False);login(u)
            u.locator("fb-account span").filter(has_text="Restauración pendiente").wait_for()
            assert len(rows)==4 and queued(u)==qrow
            assert u.evaluate("state.artists['name:fleetwood mac'].favorite") is False
            print("PASS uncertain operation preserved with same UUID; no repeat or simulated reversal after legacy restore",flush=True)
        assert not errors,errors
        browser.close()
        server.shutdown()

if __name__=="__main__":run()
