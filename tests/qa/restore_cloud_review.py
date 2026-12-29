"""Private beta regression. python tests/qa/private_beta.py from repo root.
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
            else: return route.abort()
            route.fulfill(json=data)
        def newpage(width=390):
            page=browser.new_context(viewport={"width":width,"height":820}).new_page()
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

        artist="name:fleetwood mac"
        rows.append(dict(kind="artist_preference",record_key=artist,payload={"favorite":False},seq="1",revision="1",deleted=False))
        a=newpage()
        login(a)
        ready(a)
        assert not a.evaluate("globalPrefs('name:fleetwood mac').favorite")
        def restore(favorite):
            backup=a.evaluate("fbBackupData()")
            backup["preferences"]["artists"][artist]={"favorite":favorite,"note":"Nota sintética conservada"}
            a.once("dialog",lambda d:d.accept())
            a.locator("#backup-file").set_input_files({"name":"synthetic.json","mimeType":"application/json","buffer":json.dumps(backup).encode()})
            a.locator("fb-account form button").wait_for()
            a.wait_for_function("document.body.classList.contains('fb-locked')")
            assert a.evaluate("state.artists['name:fleetwood mac'].favorite") is favorite
            login(a)
        stale=None
        if not os.environ.get("R55_SKIP_STALE_TAB"):
            stale=a.context.new_page()
            stale.goto(base,wait_until="domcontentloaded")
            stale.locator("fb-account form button").wait_for()
            login(stale);ready(stale)
        restore(True)
        if stale:
            stale.evaluate("window.dispatchEvent(new Event('online'))")
            stale.locator("fb-account span").filter(has_text="Restauración pendiente").wait_for()
            assert len(rows)==1
            print("PASS old tab pauses synchronization after a restore in another tab")
            stale.close()
        a.wait_for_function("document.querySelector('fb-account').shadowRoot.querySelector('span').textContent==='Revisar cambios'||document.querySelector('fb-account').shadowRoot.querySelector('span').textContent==='Sincronizado'")
        assert a.evaluate("state.artists['name:fleetwood mac'].favorite") is True,"DEFECT: favorite restored true silently overwritten by remote false"
        assert len(rows)==1,"Restore must never push a change without consent"
        a.get_by_role("button",name="Conservar y subir mi cambio").click()
        ready(a)
        assert len(rows)==2 and rows[-1]["payload"]["favorite"] is True
        print("PASS restored local value protected, then explicitly uploaded")
        restore(False)
        a.get_by_role("button",name="Usar la nube").click()
        ready(a)
        assert len(rows)==2 and a.evaluate("state.artists['name:fleetwood mac'].favorite") is True
        assert a.evaluate("state.artists['name:fleetwood mac'].note")=="Nota sintética conservada"
        print("PASS second restore triggers review, choosing cloud does not write or remove note")
        a.reload(wait_until="domcontentloaded")
        a.locator("fb-account form button").wait_for()
        login(a);ready(a)
        assert not a.locator("fb-account aside button").count()
        print("PASS subsequent login does not ask again for same restore")
        assert not errors,errors
        browser.close()
        server.shutdown()

if __name__=="__main__":run()
