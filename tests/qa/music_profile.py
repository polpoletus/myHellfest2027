"""Private beta regression. python tests/qa/private_beta.py from repo root.
Requires Playwright Chromium, or CHROMIUM_PATH set to its executable.
No API requests leave localhost. All test identities and changes are synthetic.
"""
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
import os
import copy
import subprocess
import json
from contextlib import ExitStack
from pathlib import Path
import threading
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass

def run():
    assets=Path(__file__).resolve().parents[2]/"myFestival"
    with ExitStack() as stack:
        sql=None
        if os.environ.get("FESTIBOLT_TEST_SQL")=="1":
            sql=stack.enter_context(subprocess.Popen(["node","tests/qa/profile_sql_rpc_bridge.mjs"],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True))
            # Close stdin before Popen.__exit__ waits, including on assertion failure.
            stack.callback(sql.stdin.close)
            assert json.loads(sql.stdout.readline())=={"ready":True}
            print("SQL backend: real ephemeral PGlite; Auth claims are synthetic",flush=True)
        return run_browser(assets,sql)
def run_browser(assets,sql):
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
            elif sql is not None:
                assert name.startswith("festibolt_")
                sql.stdin.write(json.dumps({"name":name,"args":req.post_data_json})+"\n")
                sql.stdin.flush()
                reply=json.loads(sql.stdout.readline())
                if reply["status"]==200:
                    profile.update(reply["profile"]);rows[:]=reply["rows"]
                return route.fulfill(status=reply["status"],json=reply["data"])
            elif name.endswith("epoch"):
                if deny in (401,403):return route.fulfill(status=deny,json={})
                data={"epoch":"72000000-0000-4000-8000-000000000002"}
            elif name=="festibolt_music_profile_get":
                if os.environ.get("R65_NO_PROFILE_RPC"):return route.fulfill(status=404,json={"code":"PGRST202"})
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
            page=browser.new_page(locale="es-ES",viewport={"width":width,"height":820})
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
        if sql is not None:
            messages=[]
            def dismiss(d):
                messages.append(d.message)
                d.accept()
            a.on("dialog",dismiss)
            before=a.evaluate("fbProfile()")
            result=a.evaluate("""()=>{const p=fbProfile();return fbProfileSave(p,{...p,done:true,artists:Array.from({length:50},(_,i)=>'name:'+i+':'+ '€'.repeat(280))})}""")
            assert result is False and a.evaluate("fbProfile()")==before and messages
            print("PASS oversized profile rejected before saving; local profile unchanged")
        login(a)
        a.locator("fb-account span").filter(has_text="Perfil local" if os.environ.get("R65_NO_PROFILE_RPC") else "Sincronizado").wait_for()
        a.get_by_role("heading",name="¿Qué música te mueve?").wait_for()
        a.locator(".fb-onboard-genres button").filter(has_text="Metal").click()
        a.get_by_role("button",name="Continuar",exact=True).click()
        a.locator(".fb-onboard input[type=search]").fill("Fleetwood Mac")
        a.locator(".fb-onboard-artist").filter(has_text="Fleetwood Mac").first.click()
        a.get_by_role("button",name="Continuar",exact=True).click()
        a.locator(".fb-onboard input[placeholder='Escribe tu ciudad']").fill("Barcelona")
        a.locator(".fb-city-suggestions button").filter(has_text="Barcelona").first.click()
        a.get_by_role("button",name="Continuar",exact=True).click()
        a.get_by_role("button",name="Guardar y empezar",exact=True).click()
        if os.environ.get("R56_BASELINE"):
            a.wait_for_function("state.fbMusicProfile.done")
            assert not a.evaluate("globalPrefs('name:fleetwood mac').favorite")
            assert profile["data"] is None
            b=newpage(320);login(b)
            b.get_by_role("heading",name="¿Qué música te mueve?").wait_for()
            print("REPRODUCED both defects: favorite absent and independent device repeats welcome")
            browser.close();server.shutdown();return
        a.wait_for_function("state.fbMusicProfile.done && globalPrefs('name:fleetwood mac').favorite")
        if os.environ.get("R56_FAVORITE_ONLY") or os.environ.get("R65_NO_PROFILE_RPC"):
            a.locator("fb-account span").filter(has_text="Perfil local" if os.environ.get("R65_NO_PROFILE_RPC") else "Sincronizado").wait_for()
            assert any(r["record_key"]=="name:fleetwood mac" and r["payload"]["favorite"] for r in rows)
            assert profile["data"] is None
            b=newpage(320);login(b)
            b.get_by_role("heading",name="¿Qué música te mueve?").wait_for()
            assert b.evaluate("globalPrefs('name:fleetwood mac').favorite")
            print("PASS independent favorites-only patch on original account backend: onboarded favorite syncs, profile still local")
            browser.close();server.shutdown();return
        a.wait_for_function("document.querySelector('fb-account').shadowRoot.querySelector('span').textContent==='Sincronizado'")
        assert profile["data"]["city"]=="Barcelona" and profile["data"]["country"]=="ES"
        assert profile["data"]["genres"]==["family:metal"]
        assert profile["data"]["artists"]==["name:fleetwood mac"]
        assert any(r["record_key"]=="name:fleetwood mac" and r["payload"]["favorite"] for r in rows)
        print("PASS actual welcome UI persists profile and selected artist is a synced library favorite")
        b=newpage(320);login(b)
        ready(b)
        assert not b.locator(".fb-onboard").is_visible()
        assert b.evaluate("state.fbMusicProfile.city")=="Barcelona"
        assert b.evaluate("state.fbMusicProfile.genres")==["family:metal"]
        assert b.evaluate("globalPrefs('name:fleetwood mac').favorite")
        print("PASS new independent 320px mobile context inherits completed profile and favorite")
        b.evaluate("""()=>{let p=fbProfile();return fbProfileSave(p,{...p,city:"Madrid"})}""")
        b.wait_for_function("document.querySelector('fb-account').shadowRoot.querySelector('span').textContent==='Sincronizado'")
        assert profile["data"]["city"]=="Madrid"
        pull(a);a.wait_for_function("state.fbMusicProfile.city==='Madrid'")
        print("PASS later profile edit syncs back without resetting other fields")
        # Removing an onboarding selection is separate from unfavouriting in Biblioteca.
        a.evaluate("""()=>{let p=fbProfile();return fbProfileSave(p,{...p,artists:[]})}""")
        a.wait_for_function("document.querySelector('fb-account').shadowRoot.querySelector('span').textContent==='Sincronizado'")
        assert a.evaluate("globalPrefs('name:fleetwood mac').favorite")
        assert profile["data"]["artists"]==[]
        print("PASS removing profile selection does not erase an independent library favorite")
        pull(b);b.wait_for_function("state.fbMusicProfile.artists.length===0")
        ready(b)
        b.context.set_offline(True)
        b.wait_for_function("!navigator.onLine")
        b.evaluate("""()=>{let p=fbProfile();return fbProfileSave(p,{...p,city:"Bilbao"})}""")
        b.locator("fb-account span").filter(has_text="Sin conexión").wait_for()
        assert profile["data"]["city"]=="Madrid"
        b.context.set_offline(False);ready(b)
        assert profile["data"]["city"]=="Bilbao"
        pull(a);a.wait_for_function("state.fbMusicProfile.city==='Bilbao'")
        print("PASS offline profile edit retained locally and synced after reconnection")
        # Existing profile on another device must not be silently overwritten.
        c=newpage(375)
        c.evaluate("""()=>{let p=fbProfile();return fbProfileSave(p,{...p,done:true,city:"París",country:"FR",genres:["family:rock"]})}""")
        login(c);c.get_by_role("button",name="Usar perfil de la nube").wait_for()
        assert c.evaluate("state.fbMusicProfile.city")=="París"
        rev=profile["revision"]
        c.get_by_role("button",name="Usar perfil de la nube").click()
        ready(c)
        assert c.evaluate("state.fbMusicProfile.city")=="Bilbao" and profile["revision"]==rev
        print("PASS first device with conflicting pre-existing profile gets explicit choice; no write on cloud choice")
        assert not errors,errors
        browser.close()
        server.shutdown()
if __name__=="__main__":run()
