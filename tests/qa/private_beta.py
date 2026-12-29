"""Private beta regression. python tests/qa/private_beta.py from repo root.
Requires Playwright Chromium, or CHROMIUM_PATH set to its executable.
No API requests leave localhost. All test identities and changes are synthetic.
"""
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
import os
import copy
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
        inject_profile_edit=None
        profile={"revision":"0","data":None}
        def mock(route):
            nonlocal inject_profile_edit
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
                if inject_profile_edit is not None:
                    page=inject_profile_edit
                    inject_profile_edit=None
                    # A second user edit arrives while the first sync is awaiting its profile RPC.
                    page.evaluate('()=>{fastApply(null,["name:fleetwood mac"],"favorite",true);window.testUndo=fbLastPreferenceUndo}')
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
            else: return route.abort()
            route.fulfill(json=data)
        def newpage(width=390):
            page=browser.new_page(viewport={"width":width,"height":820})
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
        a=newpage()
        for deny in ("password",403):
            login(a)
            a.locator("fb-account small").filter(has_text="Revisa tus credenciales").wait_for()
            assert not a.locator("main").first.is_visible()
        deny=None
        login(a)
        ready(a)
        assert a.evaluate("[defaults.length,libraryArtists().length]")==[92,8848]
        assert "Descargado" in a.evaluate('async()=>{const n=document.createElement("p");await fbOfflineStatus(n,true);return n.textContent}')
        inject_profile_edit=a
        pull(a)
        a.wait_for_function("!!window.testUndo")
        # Never report 'Sincronizado' while the captured favourite is still pending.
        ready(a)
        assert len(rows)==1 and rows[-1]["payload"]["favorite"], ("false sync status",len(rows),a.evaluate("Object.keys(localStorage).filter(k=>k.startsWith('fb.pending.')).length"))
        print("PASS concurrent edit during profile fetch: sync status only after favourite receipt")
        assert a.evaluate("fbUndoPreference(window.testUndo)")
        ready(a)
        assert len(rows)==2 and not rows[-1]["payload"]["favorite"]
        b=newpage(320)
        b.evaluate('()=>saveGlobal("name:fleetwood mac",{favorite:true})')
        login(b)
        b.get_by_role("button",name="Conservar y subir mi cambio").wait_for()
        assert len(rows)==2 and b.evaluate('globalPrefs("name:fleetwood mac").favorite')
        b.get_by_role("button",name="Conservar y subir mi cambio").click()
        ready(b)
        assert len(rows)==3 and rows[-1]["payload"]["favorite"]
        pull(a)
        a.wait_for_function('globalPrefs("name:fleetwood mac").favorite')
        b.context.set_offline(True)
        b.wait_for_function("!navigator.onLine")
        b.evaluate('()=>fastApply(null,["name:fleetwood mac"],"rating",9)')
        b.locator("fb-account span").filter(has_text="Sin conexión").wait_for()
        assert len(rows)==3
        b.context.set_offline(False)
        ready(b)
        pull(a)
        a.wait_for_function('globalPrefs("name:fleetwood mac").rating===9')
        deny=401
        pull(a)
        a.locator("fb-account form button").wait_for()
        assert not a.locator("main").first.is_visible()
        assert not errors,errors
        print("PASS private beta login, catalog, offline status, quick edit + undo, first review, reconnect, revocation")
        browser.close()
        server.shutdown()

if __name__=="__main__":run()
