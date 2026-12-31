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
 p=b.new_page(viewport={'width':390,'height':845},timezone_id='Europe/Madrid',locale='es-ES'); p.clock.set_fixed_time('2026-12-29T07:00:00Z');p.set_default_timeout(12000);p.on('pageerror',lambda e:errors.append(str(e)));p.context.route('**/*',intercept)
 p.goto(base+'?view=concerts',wait_until='domcontentloaded');assert not p.locator('main').first.is_visible();p.locator('fb-account form button').wait_for();p.get_by_placeholder('Correo de FestiBolt').fill('qa@example.invalid');p.locator('fb-account input[type=password]').fill('synthetic');p.locator('fb-account form button').click();p.locator('fb-account span').filter(has_text='Sincronizado').wait_for();
 if p.locator('dialog[open]').count():p.keyboard.press('Escape')
 with p.expect_navigation(wait_until='domcontentloaded'):p.evaluate('openFestival(catalog[0].id)')
 def synced():
  p.locator('fb-account span').filter(has_text='Sincronizado').wait_for()
  assert not p.locator('fb-account form button').is_visible()
  assert p.evaluate("!Object.values(sessionStorage).some(x=>x.includes('qa-rotate'))")
 synced()
 with p.expect_navigation(wait_until='domcontentloaded'):p.evaluate('openHubSection("bands")')
 synced()
 p.evaluate('goArea("library")')
 assert p.evaluate("fbActiveTours().has('name:tabu') && !fbActiveTours().has('name:shakra')")
 assert p.evaluate("resolveConcertArtist('Saetaier')==='name:sætaier'")
 for spelling in ('Saetaier','Sætaier'):
  p.locator('.lb-search input').fill(spelling)
  assert p.locator('.lb-shell').get_by_text('Sætaier',exact=True).count()==1
 p.locator('.lb-search input').fill('')
 p.locator('.lb-filters select[aria-label="Colección"]').select_option('tour')
 assert p.locator('.lb-tour').count()>0
 p.locator('.lb-search input').fill('Mastodon')
 p.locator('.lb-tour').first.click()
 p.locator('.fb-tour').first.click()
 p.locator('#fb-showradar #tourCountry').wait_for()
 p.keyboard.press('Escape')
 p.locator('fb-account summary').click()
 p.get_by_role('button',name='Salir de la cuenta').click()
 p.locator('fb-account form button').wait_for()
 p.go_back(wait_until='domcontentloaded')
 p.locator('fb-account form button').wait_for()
 assert not errors,errors
 assert grants==['grant_type=password','grant_type=refresh_token','grant_type=refresh_token'],grants
 assert p.evaluate("!Object.values(localStorage).some(x=>x.includes('qa-rotate'))")
 print('PASS navigation, tour and logout')
 b.close()
