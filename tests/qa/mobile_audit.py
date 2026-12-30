"""Synthetic beta regression; no network to real services; fixed date of catalogue cut."""
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from urllib.parse import urlparse
import threading,os,json
from playwright.sync_api import sync_playwright
class Handler(SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
assets=Path(__file__).resolve().parents[2]/'myFestival'
rows,errors,grants=[],[],[]
with ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory=str(assets))) as server,sync_playwright() as w:
 threading.Thread(target=server.serve_forever,daemon=True).start(); base=f'http://127.0.0.1:{server.server_port}/'
 def intercept(route):
  req=route.request;u=urlparse(req.url);n=u.path.split('/')[-1]
  if req.url.startswith(base):return route.continue_()
  if not (u.hostname or '').endswith('.supabase.co'):return route.abort()
  if n=='token':
   grants.append(u.query)
   if 'refresh_token' in u.query:
    assert req.post_data_json=={'refresh_token':'qa-rotate'}
   d={'access_token':'synthetic','refresh_token':'qa-rotate','user':{'id':'72000000-0000-4000-8000-000000000001'}}
  elif n=='logout':return route.fulfill(status=204)
  elif n.endswith('epoch'):d={'epoch':'72000000-0000-4000-8000-000000000002'}
  elif n.endswith('music_profile_get'):d={'revision':'1','data':{'done':True,'genres':['family:metal'],'artists':[],'city':'Barcelona','country':'ES','radius':'world'}}
  elif n.endswith('pull_v2'):d={'items':rows[int(req.post_data_json['p_after']):],'next_cursor':str(len(rows)),'has_more':False}
  elif n.endswith('write_v2'):
   p=req.post_data_json;d=dict(revision=str(int(p['p_expected_revision'])+1),seq=str(len(rows)+1),deleted=False);rows.append(dict(**d,kind=p['p_kind'],record_key=p['p_record_key'],payload=p['p_payload']));d['status']='applied'
  else:return route.abort()
  return route.fulfill(json=d)
 b=w.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-proxy-server'])
 p=b.new_page(is_mobile=True,has_touch=True,viewport={'width':390,'height':845},timezone_id='Europe/Madrid',locale='es-ES'); p.clock.set_fixed_time('2026-12-29T07:00:00Z');p.set_default_timeout(60000);p.on('pageerror',lambda e:errors.append(str(e)));p.context.route('**/*',intercept)
 p.goto(base+'?view=home',wait_until='domcontentloaded');assert not p.locator('main').first.is_visible();p.locator('fb-account form button').wait_for();p.get_by_placeholder('Correo de FestiBolt').fill('qa@example.invalid');p.locator('fb-account input[type=password]').fill('synthetic');p.locator('fb-account form button').click();p.locator('fb-account span').filter(has_text='Sincronizado').wait_for();
 if p.locator('dialog[open]').count():p.keyboard.press('Escape')
 for width in [320,390,768]:
  p.set_viewport_size(dict(width=width,height=740))
  for area in ['home','library','concerts','agenda','festivalList']:
   p.evaluate('area=>goArea(area)',area)
   assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'),(width,area)
 print('PASS 15 mobile layouts',flush=True)
 p.set_viewport_size(dict(width=320,height=700))
 before=p.url
 messages=[]
 def dismiss(d):
  messages.append(d.message)
  d.accept()
 p.on('dialog',dismiss)
 p.context.set_offline(True)
 p.wait_for_function('!navigator.onLine')
 p.locator('fb-account span').filter(has_text='Sin conexión').wait_for()
 p.evaluate('openFestival(catalog[0].id)')
 p.evaluate('document.getElementById("refresh-app").click()')
 p.evaluate('''()=>{const el=document.getElementById('fb-language');el.value='ca';el.dispatchEvent(new Event('change'))}''')
 assert p.url==before and len(messages)==3 and p.locator('main').first.is_visible()
 assert p.evaluate("document.getElementById('fb-language').value")== 'es'
 print('PASS offline indicator and navigation guards',flush=True)
 p.context.set_offline(False)
 def synced():
  p.locator('fb-account span').filter(has_text='Sincronizado').wait_for()
  assert p.evaluate("!Object.values(sessionStorage).some(x=>x.includes('qa-rotate'))")
 synced()
 with p.expect_navigation(wait_until='domcontentloaded'):p.evaluate('document.getElementById("refresh-app").click()')
 synced()
 print('PASS refresh',flush=True)
 with p.expect_navigation(wait_until='domcontentloaded'):p.evaluate('''()=>{const el=document.getElementById('fb-language');el.value='ca';el.dispatchEvent(new Event('change'))}''')
 synced()
 assert p.evaluate('fbLanguage')=='ca'
 assert grants==['grant_type=password','grant_type=refresh_token','grant_type=refresh_token'],grants
 p.reload(wait_until='domcontentloaded')
 p.locator('fb-account form button').wait_for()
 _,date,patch=p.locator('meta[name=festibolt-build]').get_attribute('content').split('-')
 assert f'{date[6:]}.{date[4:6]}.{patch}' in p.locator('fb-account form').inner_text()
 assert not errors,errors
 print('PASS language and locked browser reload',flush=True)
 b.close()
