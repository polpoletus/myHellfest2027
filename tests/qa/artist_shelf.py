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
  elif n.endswith('music_profile_get'):d={'revision':'1','data':{'done':True,'genres':['family:metal'],'artists':[],'city':'Barcelona','country':'ES','radius':'world'}}
  elif n.endswith('pull_v2'):d={'items':rows[int(req.post_data_json['p_after']):],'next_cursor':str(len(rows)),'has_more':False}
  elif n.endswith('write_v2'):
   p=req.post_data_json;d=dict(revision=str(int(p['p_expected_revision'])+1),seq=str(len(rows)+1),deleted=False);rows.append(dict(**d,kind=p['p_kind'],record_key=p['p_record_key'],payload=p['p_payload']));d['status']='applied'
  else:return route.abort()
  return route.fulfill(json=d)
 b=w.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-proxy-server'])
 p=b.new_page(viewport={'width':390,'height':845},timezone_id='Europe/Madrid',locale='es-ES'); p.clock.set_fixed_time('2026-12-29T07:00:00Z');p.set_default_timeout(12000);p.on('pageerror',lambda e:errors.append(str(e)));p.context.route('**/*',intercept)
 p.goto(base+'?view=concerts',wait_until='domcontentloaded');assert not p.locator('main').first.is_visible();p.locator('fb-account form button').wait_for();p.get_by_placeholder('Correo de FestiBolt').fill('qa@example.invalid');p.locator('fb-account input[type=password]').fill('synthetic');p.locator('fb-account form button').click();p.locator('fb-account span').filter(has_text='Sincronizado').wait_for();
 if p.locator('dialog[open]').count():p.keyboard.press('Escape')
 p.evaluate("()=>{window.testKey=[...registry.keys()][0];openArtist(testKey)}")
 shelf=p.locator('.artist-shelf');shelf.wait_for()
 for width in [320,390,768,1280]:
  p.set_viewport_size({'width':width,'height':860})
  assert shelf.evaluate('e=>e.scrollWidth<=e.clientWidth+1 && e.getBoundingClientRect().right<=innerWidth'),width
  if width in (390,1280):shelf.evaluate("e=>e.scrollIntoView({block:'center'})");shelf.screenshot(path='/tmp/shelf'+str(width)+'.png')
 assert not shelf.locator('textarea').is_visible()
 for field in ['favorite','wishlist','seen','listened']:
  shelf.locator('[data-cloud-field='+field+']').check()
 shelf.locator('select').select_option('8.5')
 shelf.locator('summary').click();shelf.locator('textarea').fill('Mi nota')
 for i,title in enumerate(['Song A','Album A']):
  sec=shelf.locator('.artist-music section').nth(i);sec.locator('.add-chip').click();sec.locator('input').fill(title);sec.locator('input').press('Enter');assert sec.locator('.music-chip').count()==1
 p.evaluate('renderArtist(testKey)')
 assert shelf.locator('textarea').input_value()=='Mi nota' and shelf.locator('select').input_value()=='8.5'
 assert shelf.locator('input:checked').count()==4 and shelf.locator('.music-chip').count()==2
 p.evaluate("saveGlobal(testKey,{songs:['Other','Song A']})")
 shelf.locator('.music-chip button').first.click()
 assert p.evaluate('globalPrefs(testKey).songs')==['Other']
 p.evaluate('window.origSave=saveGlobal;saveGlobal=()=>false')
 sec=shelf.locator('.artist-music section').first;sec.locator('.add-chip').click();sec.locator('input').fill('Retry');sec.locator('input').press('Enter')
 assert sec.locator('input').is_visible() and sec.locator('input').input_value()=='Retry'
 p.evaluate('()=>{saveGlobal=origSave}');sec.locator('input').press('Enter');assert sec.locator('.music-chip').count()==2
 assert not errors,errors
 print('PASS artist layout, flags, rating, notes, music, stale list and retry')
