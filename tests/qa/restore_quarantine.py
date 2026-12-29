"""R62 restore quarantine and explicit archival. python tests/qa/restore_quarantine.py from repo root.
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
        receipts={}
        lookup_count=0
        deny=None
        profile={"revision":"0","data":None}
        def mock(route):
            nonlocal lookup_count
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
            elif name.endswith("receipt_v2"):
                lookup_count+=1
                args=req.post_data_json
                if deny=="receipt_error" or not os.environ.get("R63_RECEIPTS"):return route.fulfill(status=404,json={})
                stored=receipts.get(args["p_operation_id"])
                if not stored:data={"status":"unknown"}
                elif stored[0]!=args:return route.fulfill(status=400,json={})
                else:data={"status":"found","outcome":stored[1]}
            elif name.endswith("write_v2"):
                args=req.post_data_json
                if deny=="lost_before":return route.abort()
                data=dict(revision=str(int(args["p_expected_revision"])+1),seq=str(len(rows)+1),deleted=False)
                rows.append(dict(**data,kind=args["p_kind"],record_key=args["p_record_key"],payload=args["p_payload"]))
                data["status"]="applied"
                receipts[args["p_operation_id"]]=(copy.deepcopy(args),copy.deepcopy(data))
                if deny=="lost_write":return route.abort()
            else: return route.abort()
            route.fulfill(json=data)
        def newpage(width=390):
            page=browser.new_context(viewport={"width":width,"height":820}).new_page()
            if os.environ.get("R62_NO_LOCKS"):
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
            # R62 intentionally asks the user before replacing a restored profile.
            # The normal onboarding may have created a default local profile.
            for _ in range(120):
                if page.locator("fb-account span").filter(has_text="Sincronizado").is_visible():break
                btn=page.get_by_role("button",name="Usar perfil de la nube",exact=True)
                if not os.environ.get("R62_PROFILE_RESTORE_ONLY") and btn.is_visible():
                    # It can disappear between visibility and click if sync settles.
                    try:btn.click(timeout=1000)
                    except Exception:
                        if btn.is_visible():raise
                page.wait_for_timeout(100)
            page.locator("fb-account span").filter(has_text="Sincronizado").wait_for()
            if page.locator("dialog[open]").count():page.keyboard.press("Escape")
            assert page.locator("main").first.is_visible()
        def pull(page):
            page.evaluate("window.dispatchEvent(new Event('online'))")

        artist="name:fleetwood mac"
        rows.append(dict(kind="artist_preference",record_key=artist,payload={"favorite":False},seq="1",revision="1",deleted=False))

        pending_key='fb.pending.72000000-0000-4000-8000-000000000001.72000000-0000-4000-8000-000000000002.'+json.dumps(["artist_preference",artist],separators=(',',':'))
        def snapshot(page):
            return page.evaluate("""async()=>{const {openIndexedDBOutbox}=await import('./import-outbox.js');
                const db=await openIndexedDBOutbox({name:'festibolt-private-beta-qa'});
                try{return await db.transact(JSON.stringify(['festibolt-sync-v2','wcctmuykerwodgzmxdvl','72000000-0000-4000-8000-000000000001','72000000-0000-4000-8000-000000000002']),s=>({next:s,result:s}));}finally{db.close()}}""")
        def wait_queue(page,status):
            for _ in range(80):
                q=snapshot(page)["queue"]
                if q and q[0]["status"]==status:return q
                page.wait_for_timeout(100)
            raise AssertionError("queue status "+status+" not reached")
        def restore(page,backup):
            page.evaluate("""b=>{const p=fbPrepareBackup(b);fbRestoreAtomic({[catalogKey]:p.catalog,[key]:p.preferences,[libraryKey]:p.manualArtists,[concertKey]:p.concerts});location.reload()}""",backup)
            page.wait_for_function("document.body.classList.contains('fb-locked')")
            page.context.set_offline(False);login(page)
            page.locator("fb-account span").filter(has_text="Restauración pendiente").wait_for()
        def raw(page,key=pending_key):
            return page.evaluate("(k)=>localStorage.getItem(k)",key)
        if os.environ.get("R62_PROFILE_RESTORE_ONLY"):
            # Legacy/cold restored profile, no account's profile marker has ever existed.
            def cold_restore():
                page=newpage()
                backup=page.evaluate("fbBackupData()")
                backup["preferences"]["fbMusicProfile"]=page.evaluate("""fbProfileValidate({...fbProfileEmpty(),done:true,city:'Barcelona',country:'ES',genres:['family:metal'],artists:['name:fleetwood mac']})""")
                page.evaluate("""b=>{const p=fbPrepareBackup(b);fbRestoreAtomic({[catalogKey]:p.catalog,[key]:p.preferences,[libraryKey]:p.manualArtists,[concertKey]:p.concerts});location.reload()}""",backup)
                page.wait_for_function("document.body.classList.contains('fb-locked')")
                login(page)
                return page
            a=cold_restore()
            if os.environ.get("R62_BASELINE"):
                for _ in range(80):
                    if profile["revision"]!="0":break
                    a.wait_for_timeout(100)
                assert profile["revision"]=="1" and profile["data"]["city"]=="Barcelona"
                print("REPRODUCED: restored local profile auto-uploaded to empty synthetic cloud without choice when marker absent",flush=True)
            else:
                a.get_by_role("button",name="Conservar y subir mi perfil",exact=True).wait_for()
                assert profile["revision"]=="0" and profile["data"] is None and len(rows)==1
                assert a.evaluate("state.fbMusicProfile.city")=="Barcelona"
                a.get_by_role("button",name="Usar perfil de la nube",exact=True).click();ready(a)
                assert profile["revision"]=="0" and not a.evaluate("state.fbMusicProfile.done")
                print("PASS restored profile with empty cloud requires choice; choosing cloud makes no cloud write",flush=True)
                b=cold_restore();b.get_by_role("button",name="Conservar y subir mi perfil",exact=True).wait_for()
                assert profile["revision"]=="0"
                b.get_by_role("button",name="Conservar y subir mi perfil",exact=True).click();ready(b)
                assert profile["revision"]=="1" and profile["data"]["city"]=="Barcelona" and len(rows)==1
                print("PASS choosing restored profile explicitly makes exactly one profile write, no automatic favourite migration",flush=True)
            assert not errors,errors
            browser.close();server.shutdown();return
        a=newpage();login(a);ready(a)
        backup=a.evaluate("fbBackupData()")
        backup["preferences"]["artists"][artist]={"favorite":False,"artistNotes":"Restored synthetic note"}
        a.context.set_offline(True);a.wait_for_function("!navigator.onLine")
        a.evaluate("(k)=>localStorage.setItem(k,JSON.stringify({favorite:true}))",pending_key)
        restore(a,backup)
        assert not snapshot(a)["queue"] and raw(a)=='{"favorite":true}' and len(rows)==1
        dialog_choice={"accept":True}
        a.on("dialog",lambda d:d.accept() if dialog_choice["accept"] else d.dismiss())
        a.evaluate("openArtist('name:fleetwood mac')")
        fav=a.locator('input[data-cloud-field=favorite]')
        fav.wait_for()
        assert not fav.is_checked()
        if os.environ.get("R62_BASELINE"):
            fav.check();fav.uncheck()
            a.wait_for_timeout(300)
            print("baseline pending raw:",raw(a),"original value true; remote writes",len(rows)-1,flush=True)
            assert raw(a)=='{"favorite":false}' and len(rows)==1
            print("REPRODUCED: new UI edits overwrite the only pre-restore raw pending value during quarantine",flush=True)
        else:
            assert a.evaluate("saveGlobal('name:fleetwood mac',{favorite:true})") is False
            assert raw(a)=='{"favorite":true}' and len(rows)==1
            assert a.evaluate("globalPrefs('name:fleetwood mac').favorite") is False
            fav.click();assert not fav.is_checked()
            assert a.evaluate("saveGlobal('name:fleetwood mac',{artistNotes:'Local note retained'})") is True
            assert a.evaluate("globalPrefs('name:fleetwood mac').artistNotes")=="Local note retained"
            assert a.evaluate("fbCommit({},[{p:['fbMusicProfile'],v:{done:true}}])") is False
            assert a.evaluate("(()=>{const f=defaults.find(x=>x.lineup.length);return fbCommit({},[{p:['events',f.id,f.lineup[0].id,'priority'],v:'must'}])})()") is False
            assert raw(a)=='{"favorite":true}' and not snapshot(a)["queue"] and len(rows)==1
            print("PASS quarantine rejects synced edits before local persistence; visual favourite restored, local note still editable",flush=True)
            def download(page,label):
                with page.expect_download() as got:page.get_by_role("button",name=label,exact=True).click()
                return json.loads(Path(got.value.path()).read_text())
            def archive_btn(page):return page.get_by_role("button",name="Archivar cambios anteriores y revisar copia",exact=True)
            data=download(a,"Descargar cola pendiente")
            assert data["queue"]==[] and data["pending"]==[[pending_key,'{"favorite":true}']]
            print("PASS download contains exact raw pending patch, no network write",flush=True)
            if os.environ.get("R62_NO_LOCKS"):
                assert not archive_btn(a).count() and raw(a)=='{"favorite":true}' and len(rows)==1
                print("PASS without Web Locks archive disabled and raw queue remains intact",flush=True)
            else:
                dialog_choice["accept"]=False;archive_btn(a).click();a.wait_for_timeout(300)
                assert raw(a)=='{"favorite":true}' and not snapshot(a).get("restoreArchives") and len(rows)==1
                print("PASS cancelled archive changes nothing",flush=True)
                dialog_choice["accept"]=True
                # Simulate another tab/legacy writer changing the raw patch after the review was shown.
                a.evaluate("""k=>{localStorage.setItem(k,JSON.stringify({favorite:true,rating:9}));[...document.querySelector('fb-account').shadowRoot.querySelectorAll('aside button')].find(b=>b.textContent==='Archivar cambios anteriores y revisar copia').click()}""",pending_key)
                a.locator("fb-account small[role=alert]").filter(has_text="No se completó el archivo").wait_for()
                assert raw(a)=='{"favorite":true,"rating":9}' and not snapshot(a).get("restoreArchives") and len(rows)==1
                print("PASS stale review blocked; new raw patch preserved without archival or sends",flush=True)
                a.evaluate("window.dispatchEvent(new Event('online'))")
                a.locator("fb-account aside").get_by_text('Pendiente',exact=False).first.wait_for()
                a.wait_for_function("document.querySelector('fb-account').shadowRoot.querySelector('aside').textContent.includes('rating')")
                # Hold the common lock and start a periodic read. The confirmed
                # archive click must wait rather than be silently ignored.
                a.evaluate("""()=>{void navigator.locks.request('festibolt-sync',()=>new Promise(r=>{window.r62Release=r}));}""")
                a.wait_for_function("typeof window.r62Release==='function'")
                a.evaluate("window.dispatchEvent(new Event('online'))")
                archive_btn(a).click()
                a.evaluate("window.r62Release()")
                ready(a)
                ss=snapshot(a);aa=ss["restoreArchives"]
                assert len(aa)==1 and aa[0]["queue"]==[] and aa[0]["pending"]==[[pending_key,'{"favorite":true,"rating":9}']]
                assert not ss["queue"] and raw(a) is None and len(rows)==1 and a.evaluate("globalPrefs('name:fleetwood mac').favorite") is False
                print("PASS acknowledged raw-only quarantine waits for active sync, archives before removal; local restored value and cloud unchanged",flush=True)
                a.reload(wait_until="domcontentloaded");login(a);ready(a)
                a.locator("fb-account details").evaluate("d=>d.open=true")
                archive_export=download(a,"Descargar cambios archivados")
                assert archive_export["archives"]==aa
                a.evaluate("saveGlobal('name:fleetwood mac',{favorite:true})")
                for _ in range(80):
                    if len(rows)>1:break
                    a.wait_for_timeout(100)
                ready(a)
                assert len(rows)==2 and rows[-1]["payload"]["favorite"] is True and snapshot(a)["restoreArchives"]==aa
                print("PASS archived data survives reload and is downloadable; new post-review edit syncs normally",flush=True)
            # IndexedDB queued operation plus pending localStorage patch are both archived verbatim.
            q=newpage();login(q);ready(q)
            remote_before=rows[-1]["payload"]["favorite"]
            qbackup=q.evaluate("fbBackupData()")
            qbackup["preferences"]["artists"][artist]={"favorite":remote_before}
            q.context.set_offline(True);q.wait_for_function("!navigator.onLine")
            q.evaluate("(v)=>saveGlobal('name:fleetwood mac',{favorite:!v})",remote_before)
            oldq=wait_queue(q,"queued")
            q.evaluate("(k)=>localStorage.setItem(k,JSON.stringify({rating:8}))",pending_key)
            count=len(rows);restore(q,qbackup)
            assert snapshot(q)["queue"]==oldq and raw(q)=='{"rating":8}' and len(rows)==count
            q.on("dialog",lambda d:d.accept())
            if os.environ.get("R62_NO_LOCKS"):
                assert not archive_btn(q).count()
                assert download(q,"Descargar cola pendiente")["queue"]==oldq
                print("PASS without locks queued IndexedDB and localStorage raw both remain exportable and unchanged",flush=True)
            else:
                archive_btn(q).click();ready(q)
                ss=snapshot(q);entry=ss["restoreArchives"][0]
                assert entry["queue"]==oldq and entry["pending"]==[[pending_key,'{"rating":8}']]
                assert not ss["queue"] and raw(q) is None and len(rows)==count
                assert q.evaluate("globalPrefs('name:fleetwood mac').favorite")==remote_before
                print("PASS explicit archive preserves exact queued operation ID, base/payload/status and raw patch, sends nothing",flush=True)
            # A request may have committed; never archive it or replay automatically.
            u=newpage();login(u);ready(u)
            ubackup=u.evaluate("fbBackupData()")
            ubackup["preferences"]["artists"][artist]={"favorite":remote_before}
            deny="lost_write"
            u.evaluate("(v)=>saveGlobal('name:fleetwood mac',{favorite:!v})",remote_before)
            uncertain=wait_queue(u,"uncertain")
            assert len(rows)==count+1
            u.context.set_offline(True);u.wait_for_function("!navigator.onLine")
            deny=None;restore(u,ubackup)
            assert not archive_btn(u).count() and snapshot(u)["queue"]==uncertain and len(rows)==count+1
            assert download(u,"Descargar cola pendiente")["queue"]==uncertain
            u.reload(wait_until="domcontentloaded");login(u)
            u.locator("fb-account span").filter(has_text="Restauración pendiente").wait_for()
            assert not archive_btn(u).count() and snapshot(u)["queue"]==uncertain and len(rows)==count+1
            print("PASS uncertain write preserved with same UUID across reload, export only, no archive or repeat",flush=True)
            if os.environ.get("R63_RECEIPTS"):
                check=lambda page:page.get_by_role("button",name="Comprobar resultado original (solo lectura)",exact=True)
                def review_text(page,message):
                    page.wait_for_function("(t)=>document.querySelector('fb-account').shadowRoot.querySelector('aside').textContent.includes(t)",arg=message)
                deny="receipt_error";check(u).click();review_text(u,"No se pudo comprobar el recibo original")
                assert not archive_btn(u).count() and snapshot(u)["queue"]==uncertain
                deny=None;before_lookup=lookup_count;check(u).click();review_text(u,"recibo histórico no equivale")
                assert lookup_count==before_lookup+1 and snapshot(u)["queue"]==uncertain and len(rows)==count+1
                if os.environ.get("R62_NO_LOCKS"):
                    assert not archive_btn(u).count()
                    print("PASS R63 exact receipt visible without Web Locks, archive still disabled",flush=True)
                else:
                    archive_btn(u).wait_for()
                    u.on("dialog",lambda d:d.accept())
                    # The verified receipt becomes unavailable AFTER review; archive must recheck.
                    deny="receipt_error";archive_btn(u).click()
                    u.locator("fb-account small[role=alert]").filter(has_text="No se completó el archivo").wait_for()
                    assert snapshot(u)["queue"]==uncertain and len(rows)==count+1
                    deny=None;archive_btn(u).click()
                    u.wait_for_function("document.querySelector('fb-account').shadowRoot.querySelector('#exportRestoreArchive').hidden===false")
                    ss=snapshot(u);aa=ss["restoreArchives"];assert not ss["queue"] and aa[0]["queue"]==uncertain
                    assert aa[0]["receiptReviews"][0]["outcome"]["status"]=="applied" and len(rows)==count+1
                    print("PASS R63 missing endpoint then valid exact receipt; independent recheck blocks archival on failure; durable archive without write",flush=True)
                # Prove unknown receipt stays blocked even with capable endpoint.
                v=newpage();login(v);ready(v)
                vbackup=v.evaluate("fbBackupData()")
                rv=rows[-1]["payload"]["favorite"]
                deny="lost_before";v.evaluate("(value)=>saveGlobal('name:fleetwood mac',{favorite:!value})",rv)
                unknown=wait_queue(v,"uncertain");v.context.set_offline(True);v.wait_for_function("!navigator.onLine")
                deny=None;restore(v,vbackup);check(v).click();review_text(v,"desconocido")
                assert not archive_btn(v).count() and snapshot(v)["queue"]==unknown and len(rows)==count+1
                print("PASS R63 absent receipt remains unknown and exportable, no archive or replay",flush=True)

        assert not errors,errors
        browser.close()
        server.shutdown()

if __name__=="__main__":run()
