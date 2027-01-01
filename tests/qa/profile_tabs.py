"""Same-origin editor races, synthetic local profiles, no remote server."""
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from urllib.parse import urlparse
import threading,os,json
from playwright.sync_api import sync_playwright
class Handler(SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
assets=Path.cwd()/'myFestival'
rows,errors=[],[]
with ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory=str(assets))) as server,sync_playwright() as w:
 threading.Thread(target=server.serve_forever,daemon=True).start(); base=f'http://127.0.0.1:{server.server_port}/'
 def intercept(route):
  req=route.request;u=urlparse(req.url);n=u.path.split('/')[-1]
  if req.url.startswith(base):return route.continue_()
  if not (u.hostname or '').endswith('.supabase.co'):return route.abort()
  if n=='token':d={'access_token':'synthetic','user':{'id':'72000000-0000-4000-8000-000000000001'}}
  elif n=='logout':return route.fulfill(status=204)
  elif n.endswith('epoch'):d={'epoch':'72000000-0000-4000-8000-000000000002'}
  elif n.endswith('music_profile_get'):return route.fulfill(status=404,json={'code':'PGRST202'})
  elif n.endswith('pull_v2'):d={'items':rows[int(req.post_data_json['p_after']):],'next_cursor':str(len(rows)),'has_more':False}
  elif n.endswith('write_v2'):
   p=req.post_data_json;d=dict(revision=str(int(p['p_expected_revision'])+1),seq=str(len(rows)+1),deleted=False);rows.append(dict(**d,kind=p['p_kind'],record_key=p['p_record_key'],payload=p['p_payload']));d['status']='applied'
  else:return route.abort()
  return route.fulfill(json=d)
 b=w.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-proxy-server'])

 for lang,width in [('es',320),('en',1280),('fr',390),('ca',360)]:
  p=b.new_context(viewport={'width':width,'height':820},locale=lang).new_page();p.context.route('**/*',intercept);p.on('pageerror',lambda e:errors.append(str(e)))
  p.set_default_timeout(12000);p.add_init_script('localStorage.setItem("festibolt.language.v1","'+lang+'")')
  p.goto(base,wait_until='domcontentloaded');p.locator('fb-account input').first.fill('qa@example.invalid');p.locator('fb-account input[type=password]').fill('synthetic');p.locator('fb-account form button').click();p.locator('main').first.wait_for()
  # First login opens welcome asynchronously after the shell is visible.
  # Finish dismissal before seeding the synthetic completed profile.
  p.locator('#fb-dialog[open] .fb-onboard').wait_for()
  p.keyboard.press('Escape')
  p.locator('#fb-dialog[open]').wait_for(state='hidden')
  p.evaluate('()=>{const v=fbProfile();fbProfileSave(v,{...v,done:true,genres:["family:metal"],city:"Barcelona",country:"ES",artists:["name:iron maiden"]});renderHome()}')
  q=p.context.new_page();q.on('pageerror',lambda e:errors.append(str(e)))
  q.goto(base,wait_until='domcontentloaded');q.locator('fb-account input').first.fill('qa@example.invalid');q.locator('fb-account input[type=password]').fill('synthetic');q.locator('fb-account form button').click();q.locator('main').first.wait_for()
  alerts=[];p.on('dialog',lambda d:(alerts.append(d.message),d.dismiss()))
  p.locator('.fb-profile-fields button').nth(2).click()
  city=p.locator('.fb-onboard input[type=text]');city.fill("Madrid")
  q.evaluate('()=>{const v=fbProfile();if(!fbProfileSave(v,{...v,genres:["family:rock"]}))throw Error("write")}')
  p.wait_for_function("fbProfile().genres[0]==='family:rock'")
  p.locator('.fb-onboard-next').click()
  panel=p.locator('.fb-tab-review')
  panel.wait_for(timeout=5000)
  assert 'Iron Maiden' in panel.inner_text() and 'Madrid' in panel.inner_text()
  assert panel.locator('h2').evaluate('e=>e===document.activeElement')
  assert not panel.locator('input').count()
  panel.locator('button').last.press('Enter')
  p.locator('#fb-dialog[open]').wait_for(state='detached')
  assert p.evaluate("fbProfile().city==='Madrid'&&fbProfile().genres[0]==='family:rock'")
  p.locator('.fb-profile-fields button').nth(2).click();city.fill("Barcelona")
  q.evaluate('()=>{const v=fbProfile();fbProfileSave(v,{...v,city:"Bilbao"})}')
  p.wait_for_function("fbProfile().city==='Bilbao'")
  p.locator('.fb-onboard-next').click();panel.wait_for()
  confirm=panel.locator('button').last
  assert confirm.is_disabled() and panel.get_by_role('radio').count()==2
  panel.locator('button').first.press('Enter')
  assert city.input_value()=='Barcelona'
  p.locator('.fb-onboard-next').click()
  # The previous review is hidden until the asynchronous lock is acquired.
  # Press Space only on the newly rendered conflict, never on a hidden radio.
  panel.wait_for(state='visible')
  panel.locator('input[value=draft]').press('Space')
  assert panel.locator('input[value=draft]').is_checked() and confirm.is_enabled()
  q.evaluate('()=>{const v=fbProfile();fbProfileSave(v,{...v,city:"Valencia"})}')
  p.wait_for_function("fbProfile().city==='Valencia'")
  confirm.press('Enter')
  panel.get_by_text('Valencia',exact=False).wait_for()
  assert confirm.is_disabled() and not panel.locator('input:checked').count()
  assert p.evaluate("document.querySelector('#fb-dialog').scrollWidth<=document.querySelector('#fb-dialog').clientWidth+1")
  panel.locator('input[value=draft]').press('Space');confirm.press('Enter')
  q.wait_for_function("fbProfile().city==='Barcelona'")
  # Cancel must expose what the other tab actually saved, not the old Home summary.
  p.locator('.fb-profile-fields button').nth(2).click();city.fill("Madrid")
  q.evaluate('()=>{const v=fbProfile();fbProfileSave(v,{...v,city:"Bilbao"})}')
  p.wait_for_function("fbProfile().city==='Bilbao'")
  p.keyboard.press("Escape")
  p.locator('.fb-profile-fields').filter(has_text="Bilbao").wait_for()
  q.reload(wait_until='domcontentloaded')
  q.wait_for_function("typeof fbProfile==='function' && fbProfile().city==='Bilbao'")
  assert q.evaluate("fbProfile().artists[0]==='name:iron maiden' && fbProfile().genres[0]==='family:rock'")
  assert not errors and not alerts,(errors,alerts)
  print(lang,width,'PASS')
  p.context.close()
 b.close()
