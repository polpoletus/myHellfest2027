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
            # Freeze only the periodic trigger during the stale-choice scenario.
            # Otherwise a Playwright locator may click a *new* comparison after
            # the other device saves, legitimately accepting its new revision.
            page.add_init_script("""(()=>{
                const timer=window.setInterval;
                window.setInterval=function(callback,ms,...args){
                    if(ms!==8000)return timer.call(this,callback,ms,...args)
                    return timer.call(this,()=>{if(!window.qaHoldPoll)callback(...args)},ms)
                };
            })()""")
            if os.environ.get("R77_SLOW_POLL"):
                # Accelerate the eight-second periodic callback at each held
                # profile read. A real slow cycle crosses this timer while busy.
                page.add_init_script("""(()=>{
                    const timer=window.setInterval,original=window.fetch;
                    window.setInterval=function(callback,ms,...args){
                        if(ms===8000)window.qaPeriodicPoll=()=>callback(...args);
                        return timer.call(this,callback,ms,...args)
                    };
                    window.fetch=async(...args)=>{
                        if(String(args[0]).endsWith('festibolt_music_profile_get')&&window.qaPeriodicPoll){
                            window.qaPeriodicPoll();window.qaPolls=(window.qaPolls||0)+1;
                        }
                        return original(...args)
                    };
                })()""")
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
        if os.environ.get("R77_SLOW_POLL"):
            a.wait_for_function("(window.qaPolls||0)>0")
            a.locator("fb-account span").filter(has_text="Sincronizado").wait_for(timeout=5000)
            a.get_by_role("heading",name="¿Qué música te mueve?").wait_for()
            print("PASS periodic poll during every slow read does not create false pending state; onboarding appears",flush=True)
            browser.close();server.shutdown();return
        a.locator("fb-account span").filter(has_text="Perfil local" if os.environ.get("R65_NO_PROFILE_RPC") else "Sincronizado").wait_for()
        a.get_by_role("heading",name="¿Qué música te mueve?").wait_for()
        a.locator(".fb-onboard-genres button").filter(has_text="Metal").click()
        a.get_by_role("button",name="Continuar",exact=True).click()
        a.locator(".fb-onboard input[type=search]").fill("Fleetwood Mac")
        result=a.locator(".fb-onboard-artist").filter(has_text="Fleetwood Mac").first
        result.press("Enter")
        assert result.evaluate("b=>b===document.activeElement && b.ariaPressed==='true'"),a.evaluate("document.activeElement.tagName")
        pick=a.locator(".fb-onboard-picks button").first
        assert pick.get_attribute("aria-label")=="Quitar Fleetwood Mac"
        pick.press("Enter")
        assert a.locator(".fb-onboard input[type=search]").evaluate("s=>s===document.activeElement")
        result.press("Space")
        a.locator(".fb-artist-clear").click()
        assert a.locator(".fb-onboard input[type=search]").evaluate("s=>s===document.activeElement && s.value===''")
        assert pick.count()==1
        print("PASS keyboard focus, removal and search reset preserve artist choice")
        a.get_by_role("button",name="Continuar",exact=True).click()
        a.locator(".fb-onboard input[type=text]").fill("Vila QA")
        a.get_by_role("button",name="Continuar",exact=True).click()
        assert a.locator("[data-profile-radius]").evaluate("s=>s===document.activeElement && s.getAttribute('aria-invalid')==='true'")
        assert a.locator(".fb-area-choices button").count()==1
        print("PASS unknown onboarding city does not silently select worldwide")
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
        # Editing is independent of onboarding. Switching sections never clears data.
        card=b.locator(".fb-personal-profile")
        assert "Fleetwood Mac" in card.inner_text() and "Barcelona" in card.inner_text()
        card.locator(".fb-profile-fields button").nth(1).click()
        assert b.locator(".fb-onboard-picks button").first.inner_text().startswith("Fleetwood Mac")
        assert not b.locator(".fb-onboard-progress").count()
        b.locator(".fb-onboard-picks button").first.click()
        b.locator(".fb-profile-nav button").first.click()
        assert b.locator(".fb-onboard-genres [aria-pressed=true]").inner_text()=="Metal"
        assert b.evaluate("document.querySelector('#fb-dialog').scrollWidth<=document.querySelector('#fb-dialog').clientWidth+1")
        b.get_by_role("button",name="Cancelar",exact=True).click()
        assert b.evaluate("fbProfile().artists")==["name:fleetwood mac"]
        card.locator(".fb-profile-fields button").nth(2).click()
        original=b.evaluate("fbProfile()")
        b.locator(".fb-onboard input[type=text]").fill("Vila QA")
        b.locator("[data-profile-radius]").select_option("50")
        b.locator(".fb-profile-nav button").first.click()
        b.get_by_role("button",name="Guardar cambios",exact=True).click()
        assert b.locator("[data-profile-radius]").input_value()=="50"
        assert b.evaluate("fbProfile()")==original
        b.locator(".fb-area-choices button").first.click()
        assert b.locator("[data-profile-radius]").input_value()=="country"
        assert b.evaluate("fbProfile()")==original
        b.get_by_role("button",name="Cancelar",exact=True).click()
        assert b.evaluate("fbProfile()")==original
        print("PASS no silent country fallback across tabs, explicit choice stays a draft until save")
        card.locator(".fb-profile-fields button").nth(2).click()
        b.locator(".fb-onboard input[placeholder='Escribe tu ciudad']").fill("Madrid")
        b.get_by_role("button",name="Guardar cambios",exact=True).click()
        assert b.evaluate("fbProfile().genres")==["family:metal"]
        assert b.evaluate("fbProfile().artists")==["name:fleetwood mac"]
        print("PASS 320px direct editing, navigation, cancel and single-section save")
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
        # Concurrent offline edits to distinct profile sections must be preservable.
        ready(a);ready(b)
        common=copy.deepcopy(profile["data"])
        b.evaluate("window.qaHoldPoll=true")
        b.context.set_offline(True)
        b.wait_for_function("!navigator.onLine")
        b.evaluate("""()=>{let p=fbProfile();return fbProfileSave(p,{...p,genres:["family:rock"]})}""")
        b.locator("fb-account span").filter(has_text="Sin conexión").wait_for()
        a.evaluate("""()=>{let p=fbProfile();return fbProfileSave(p,{...p,city:"París",country:"FR",radius:"country"})}""")
        ready(a)
        assert profile["data"]["city"]=="París" and profile["data"]["country"]=="FR"
        b.context.set_offline(False)
        b.get_by_role("button",name="Usar perfil de la nube").wait_for()
        rev=profile["revision"]
        merge=b.get_by_role("button",name="Combinar cambios del perfil")
        if not merge.count():
            assert b.evaluate("state.fbMusicProfile.genres")==["family:rock"]
            assert profile["data"]["genres"]==common["genres"]
            assert b.get_by_role("button",name="Conservar y subir mi perfil").count()
            print("REPRODUCED: only whole-profile choices; distinct offline edits cannot both survive the conflict resolution",flush=True)
        merge.wait_for()
        assert profile["revision"]==rev
        assert b.locator("fb-account").get_by_text("Combinación:",exact=False).count()==1
        # The review is stale if the cloud changes again before confirmation.
        a.evaluate("""()=>{let p=fbProfile();return fbProfileSave(p,{...p,radius:"world"})}""")
        ready(a)
        assert int(profile["revision"])==int(rev)+1 and profile["data"]["radius"]=="world"
        rev=profile["revision"]
        assert "world" not in b.locator("fb-account aside").inner_text()
        merge.click()
        b.locator("fb-account").get_by_text("Combinación:",exact=False).filter(has_text="world").wait_for()
        assert profile["revision"]==rev
        assert b.evaluate("state.fbMusicProfile.genres")==["family:rock"]
        # A refreshed comparison is visible before the engine releases the
        # sync lock. Wait for the actionable control on that exact revision.
        b.locator("fb-account [data-sync-choice=merge]:enabled").wait_for()
        assert profile["revision"]==rev
        merge.click()
        ready(b)
        b.evaluate("window.qaHoldPoll=false")
        expected={**common,"genres":["family:rock"],"city":"París","country":"FR","radius":"world"}
        assert profile["data"]==expected and int(profile["revision"])==int(rev)+1
        pull(a);a.wait_for_function("state.fbMusicProfile.genres[0]==='family:rock'")
        assert a.evaluate("state.fbMusicProfile")==expected and b.evaluate("state.fbMusicProfile")==expected
        assert a.evaluate("globalPrefs('name:fleetwood mac').favorite") and b.evaluate("globalPrefs('name:fleetwood mac').favorite")
        print("PASS stale review does not write; explicit fresh merge preserves independent edits, with a single revision increment and existing favorite")
        # Location must be treated as one unit: changing city/country and radius differently is not safe to combine.
        ready(a);ready(b)
        b.context.set_offline(True);b.wait_for_function("!navigator.onLine")
        b.evaluate("""()=>{let p=fbProfile();return fbProfileSave(p,{...p,radius:"50"})}""")
        b.locator("fb-account span").filter(has_text="Sin conexión").wait_for()
        a.evaluate("""()=>{let p=fbProfile();return fbProfileSave(p,{...p,city:"Bilbao",country:"ES"})}""")
        ready(a)
        b.context.set_offline(False)
        b.get_by_role("button",name="Usar perfil de la nube").wait_for()
        assert not b.get_by_role("button",name="Combinar cambios del perfil").count()
        rev=profile["revision"]
        b.get_by_role("button",name="Usar perfil de la nube").click();ready(b)
        assert profile["revision"]==rev and b.evaluate("state.fbMusicProfile.city")=="Bilbao"
        print("PASS overlapping location changes require explicit whole-profile choice; cloud choice does not write")
        # A local edit made while the combined save is in flight must not be
        # overwritten or silently undo the newly combined remote location.
        ready(a);ready(b)
        b.context.set_offline(True);b.wait_for_function("!navigator.onLine")
        b.evaluate("""()=>{let p=fbProfile();return fbProfileSave(p,{...p,genres:["family:metal"]})}""")
        b.locator("fb-account span").filter(has_text="Sin conexión").wait_for()
        a.evaluate("""()=>{let p=fbProfile();return fbProfileSave(p,{...p,city:"París",country:"FR"})}""")
        ready(a)
        b.context.set_offline(False);merge.wait_for()
        b.evaluate("""()=>{const original=window.fetch;window.fetch=async(...args)=>{
            if(String(args[0]).endsWith('festibolt_music_profile_save')){
                window.fetch=original;await new Promise(resolve=>window.releaseCombinedSave=resolve);
            }return original(...args)
        }}""")
        rev=profile["revision"]
        merge.click()
        b.wait_for_function("typeof window.releaseCombinedSave==='function'")
        assert b.evaluate("""()=>{let p=fbProfile();return fbProfileSave(p,{...p,genres:["family:metal","family:pop"]})}""")
        b.evaluate("window.releaseCombinedSave()")
        b.get_by_role("button",name="Usar perfil de la nube").wait_for()
        b.locator("fb-account aside p").filter(has_text="Nube:").filter(has_text="París").wait_for()
        assert profile["data"]["genres"]==["family:metal"] and profile["data"]["city"]=="París"
        assert int(profile["revision"])==int(rev)+1
        assert b.evaluate("state.fbMusicProfile.genres")==["family:metal","family:pop"]
        assert b.evaluate("state.fbMusicProfile.city")=="Bilbao"
        assert not merge.count()
        # Explicitly finish this conflict with the already-confirmed cloud
        # version, then return to Bilbao for the following upgrade scenario.
        b.get_by_role("button",name="Usar perfil de la nube").click();ready(b)
        assert b.evaluate("state.fbMusicProfile.city")=="París"
        b.evaluate("""()=>{let p=fbProfile();return fbProfileSave(p,{...p,city:"Bilbao",country:"ES"})}""")
        ready(b)
        assert profile["data"]["city"]=="Bilbao"
        print("PASS edits made during merge save survive locally; no implicit cloud overwrite after the new conflict")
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
        # Restored local data can be valid without the completed-onboarding flag.
        d=newpage(320)
        assert d.evaluate("""()=>{const p=fbProfile();return fbProfileSave(p,{...p,done:false,city:"París",country:"FR",genres:["family:rock"],artists:["name:fleetwood mac"]})}""")
        draft=d.evaluate("fbProfile()")
        d.reload(wait_until="domcontentloaded")
        login(d)
        d.locator("fb-account span").filter(has_text="Perfil pendiente").wait_for()
        assert not d.locator("dialog[open]").count()
        assert d.evaluate("fbProfile()")==draft and profile["revision"]==rev
        assert 'Perfil sin terminar' in d.locator('.fb-personal-profile').inner_text()
        edit=d.locator(".fb-profile-head button")
        edit.press("Enter");d.keyboard.press("Escape")
        assert d.evaluate("fbProfile()")==draft and profile["revision"]==rev
        edit.press("Enter");d.locator(".fb-onboard-next").click()
        pull(d)
        d.get_by_role("button",name="Usar perfil de la nube").wait_for()
        assert d.evaluate("fbProfile()")==dict(draft,done=True) and profile["revision"]==rev
        d.get_by_role("button",name="Usar perfil de la nube").click();ready(d)
        assert d.evaluate("fbProfile()")==profile["data"] and profile["revision"]==rev
        print("PASS unfinished profile survives hydration, reload and Escape; review precedes explicit cloud choice")
        if sql is None:
            for previous in (a,b,c,d):previous.close()
            # Simulate connectivity returning during the first cloud read.
            p=newpage(320)
            profile.update(revision='1',data=dict(done=True,artists=['name:fleetwood mac'],genres=['family:metal'],city='Barcelona',country='ES',radius='250'))
            p.evaluate("""()=>{
              const base=fbProfile();
              fbProfileSave(base,{...base,done:true,city:"París",country:"FR",genres:["family:rock"]});
              const original=window.fetch;
              window.qaReadCount=0;window.qaUnlocked=[];
              window.fetch=async(...args)=>{
               if(String(args[0]).endsWith('festibolt_music_profile_get')&&++window.qaReadCount===1)
                window.dispatchEvent(new Event('online'));
               return original(...args)
              };
              const account=document.querySelector('fb-account').shadowRoot;
              new MutationObserver(()=>{
                if(account.querySelector('[data-sync-choice=cloud]:enabled'))window.qaUnlocked.push(window.qaReadCount)
              }).observe(account,{subtree:true,attributes:true,attributeFilter:['disabled']});
            }""")
            login(p)
            p.wait_for_function("window.qaUnlocked.some(count=>count>=2)")
            print('Enabled after reads',p.evaluate('window.qaUnlocked'))
            assert 1 not in p.evaluate('window.qaUnlocked')
            # Background sync rebuilds the review. Keyboard users must not
            # lose the selected action or accept a different revision by Enter.
            choice=p.locator('fb-account [data-sync-choice=cloud]')
            def refresh_review(move=False):
                count=p.evaluate("window.qaReadCount")
                choice.focus()
                if move:
                    p.evaluate('''()=>{
                      window.dispatchEvent(new Event('online'));
                      document.querySelector('fb-account').shadowRoot.querySelector('summary').focus()
                    }''')
                else:pull(p)
                p.wait_for_function("n=>window.qaUnlocked.some(count=>count>n)",arg=count)
                return choice.evaluate("b=>b.getRootNode().activeElement===b")
            assert refresh_review(), "unchanged profile review lost keyboard focus"
            assert p.evaluate("fbProfile().city")=="París" and profile["revision"]=="1"
            assert not refresh_review(move=True)
            assert p.evaluate("document.querySelector('fb-account').shadowRoot.activeElement?.matches('summary')")
            profile.update(revision="2",data={**profile["data"],"city":"Madrid"})
            assert not refresh_review(), "stale choice must not regain focus"
            p.keyboard.press("Enter")
            assert p.evaluate("fbProfile().city")=="París" and profile["revision"]=="2"
            print("PASS focus retained only for an identical profile decision")
            choice.press("Enter")
            ready(p)
            assert p.evaluate("fbProfile()")==profile['data'] and profile['revision']=='2'
            print("PASS queued sync keeps profile choices disabled until fresh review")
            p.close()
            # Delay only the profile response, leaving the rest of the app interactive.
            for lang,width,cancel in [('es',320,False),('en',1280,True),('fr',390,False),('ca',360,True)]:
                p=browser.new_page(locale=lang,viewport={'width':width,'height':820})
                p.context.route('**/*',mock)
                p.on("pageerror",lambda e: errors.append(str(e)))
                p.on("dialog",lambda d:(errors.append(d.message),d.dismiss()))
                p.set_default_timeout(16000)
                profile.update(revision='1',data=dict(done=True,artists=['name:fleetwood mac'],genres=['family:metal'],city='Barcelona',country='ES',radius='250'))
                p.add_init_script('localStorage.setItem("festibolt.language.v1","'+lang+'")')
                p.goto(base,wait_until='domcontentloaded')
                p.locator('fb-account input').first.fill('tester@example.invalid')
                p.locator('fb-account input[type=password]').fill('synthetic')
                p.locator('fb-account form button').click()
                p.wait_for_function("fbProfile().city==='Barcelona'")
                p.evaluate("""()=>{
                 const original=window.fetch;
                 window.fetch=async(...args)=>{
                  const response=await original(...args);
                  if(String(args[0]).endsWith('festibolt_music_profile_get')&&!window.releaseRead)
                   await new Promise(resolve=>window.releaseRead=resolve);
                  return response
                 }
                }""")
                profile.update(revision='2',data=dict(profile['data'],genres=['family:rock']))
                pull(p);p.wait_for_function("typeof window.releaseRead==='function'")
                p.locator('.fb-profile-fields button').nth(2).press('Enter')
                city=p.locator('.fb-onboard input[type=text]')
                city.fill('Madrid')
                p.evaluate('window.releaseRead()')
                p.wait_for_function("document.querySelector('fb-account').dataset.profileStatus==='editing'")
                assert p.evaluate("fbProfile().genres[0]")=="family:metal" and city.input_value()=="Madrid"
                notice=p.locator('.fb-edit-notice[role=status]').inner_text()
                assert notice.startswith(dict(es="Hay cambios",en="Cloud changes",fr="Des modifications",ca="Hi ha canvis")[lang]),notice
                assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
                if cancel:profile.update(revision='3',data=dict(profile['data'],genres=['family:pop']))
                if cancel:p.keyboard.press("Escape")
                else:p.locator('.fb-onboard-next').click()
                if cancel:
                    p.wait_for_function("fbProfile().genres[0]==='family:pop'")
                    assert profile['data']['city']=='Barcelona'
                else:
                    merge=p.locator('fb-account [data-sync-choice=merge]')
                    merge.wait_for()
                    assert p.evaluate('fbProfile().city')=='Madrid' and profile['revision']=='2'
                    merge.click()
                    p.wait_for_function("fbProfile().genres[0]==='family:rock'")
                    assert profile['data']['city']=='Madrid'
                assert p.evaluate('fbProfile()')==profile['data'] and profile['revision']=='3'
                assert profile['data']['artists']==['name:fleetwood mac']
                print("PASS delayed cloud read during profile edit",lang,width,"cancel" if cancel else "merge")
                p.close()
        assert not errors,errors
        browser.close()
        server.shutdown()
if __name__=="__main__":run()
