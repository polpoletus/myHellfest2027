"""Synthetic sign-in, offline cold restart, network changes and profile recovery."""
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from urllib.parse import urlparse
import threading,os,json
from playwright.sync_api import sync_playwright
class Handler(SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
assets=Path(__file__).resolve().parents[2]/'myFestival'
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
 import tempfile
 with tempfile.TemporaryDirectory() as prof:
  def launch():
   ctx=w.chromium.launch_persistent_context(prof,executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-proxy-server'],viewport={'width':320,'height':785},locale='es-ES')
   ctx.set_default_timeout(18000)
   ctx.route('**/*',intercept)
   p=ctx.pages[0];p.on('pageerror',lambda e:errors.append(str(e)))
   return ctx,p,p.locator('fb-account')
  def login():
   f.locator('input[type=email]').fill('qa@example.invalid')
   f.locator('input[type=password]').fill('synthetic')
   f.locator('form button').click()
   p.locator('main').first.wait_for()
   if p.locator('dialog[open]').count():p.keyboard.press('Escape')
  ctx,p,f=launch()
  p.goto(base,wait_until='domcontentloaded')
  login()
  p.evaluate("""()=>{const v=fbProfile();fbProfileSave(v,{...v,done:true,genres:['family:metal'],city:'Barcelona',country:'ES',artists:['name:iron maiden']});renderHome()}""")
  before=p.evaluate("fbProfile()")
  assert before['done'] and before['city']=='Barcelona'
  p.evaluate("navigator.serviceWorker.register('./sw.js')")
  p.wait_for_function('navigator.serviceWorker.controller!==null')
  ctx.close()
  ctx,p,f=launch();ctx.set_offline(True)
  r=p.goto(base,wait_until='domcontentloaded')
  assert r.from_service_worker and r.status==200
  btn=f.locator('form button');btn.wait_for()
  assert not p.locator('main').first.is_visible() and btn.is_disabled()
  assert f.locator('#loginNetwork').inner_text().startswith('Sin conexión')
  assert btn.get_attribute('aria-describedby')=='loginNetwork'
  print('PASS cold launch with previous login stays locked offline')
  ctx.set_offline(False);p.wait_for_function('navigator.onLine')
  f.locator('input[type=email]').fill('qa@example.invalid')
  pw=f.locator('input[type=password]');pw.fill('synthetic')
  ctx.set_offline(True);f.locator('#loginNetwork[data-offline]').wait_for()
  pw.press('Enter');f.locator('form').evaluate('el=>el.requestSubmit()')
  assert btn.is_disabled() and pw.input_value()=='synthetic'
  ctx.set_offline(False);f.locator('form button:enabled').wait_for()
  assert 'recuperada' in f.locator('#loginNetwork').inner_text()
  assert not p.locator('main').first.is_visible()
  pw.press('Enter');p.locator('main').first.wait_for()
  assert p.evaluate("fbProfile()")==before and not errors,errors
  print('PASS explicit keyboard sign-in after reconnect preserves profile')
  ctx.close()
 # Other supported languages on fresh sessions, including desktop.
 b=w.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-proxy-server'])
 for lang,width,off,on in [('en',1280,'Offline','Back online'),('fr',390,'Hors ligne','Connexion rétablie'),('ca',360,'Sense connexió','Connexió recuperada')]:
  p=b.new_page(locale=lang,viewport={'width':width,'height':800})
  p.context.route('**/*',intercept)
  p.goto(base,wait_until='domcontentloaded')
  f=p.locator('fb-account');f.locator('form button').wait_for()
  p.context.set_offline(True)
  f.locator('#loginNetwork[data-offline]').wait_for()
  assert f.locator('#loginNetwork').inner_text().startswith(off)
  assert p.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
  p.context.set_offline(False)
  f.locator('form button:enabled').wait_for()
  assert f.locator('#loginNetwork').inner_text().startswith(on)
  p.close()
 print('PASS network notice and layout EN FR CA')
 b.close()
