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
  elif n.endswith('music_profile_get'):return route.fulfill(status=404,json={'code':'PGRST202'})
  elif n.endswith('pull_v2'):d={'items':rows[int(req.post_data_json['p_after']):],'next_cursor':str(len(rows)),'has_more':False}
  elif n.endswith('write_v2'):
   p=req.post_data_json;d=dict(revision=str(int(p['p_expected_revision'])+1),seq=str(len(rows)+1),deleted=False);rows.append(dict(**d,kind=p['p_kind'],record_key=p['p_record_key'],payload=p['p_payload']));d['status']='applied'
  else:return route.abort()
  return route.fulfill(json=d)
 b=w.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-proxy-server'])
 p=b.new_page(viewport={'width':390,'height':845},timezone_id='Europe/Madrid',locale='es-ES'); p.clock.set_fixed_time('2026-12-29T07:00:00Z');p.set_default_timeout(12000);p.on('pageerror',lambda e:errors.append(str(e)));p.context.route('**/*',intercept)
 p.goto(base,wait_until='domcontentloaded');assert not p.locator('main').first.is_visible();p.locator('fb-account form button').wait_for();p.get_by_placeholder('Correo de FestiBolt').fill('qa@example.invalid');p.locator('fb-account input[type=password]').fill('synthetic');p.locator('fb-account form button').click();p.locator('fb-account span').filter(has_text='Perfil local').wait_for();
 if p.locator('dialog[open]').count():p.keyboard.press('Escape')
 p.evaluate("goArea('concerts')");host=p.locator('#fb-showradar');host.wait_for();
 def click(a):host.locator('[data-a="'+a+'"]').first.click()
 def count():return int(host.locator('#body .meta strong').first.inner_text().split()[0])
 # Profile scopes must not silently collapse to 50 km around Barcelona.
 def profile(city,country,radius):
  p.evaluate("""([city,country,radius])=>{const prev=fbProfile();if(!fbProfileSave(prev,{...prev,done:true,city,country,radius}))throw Error('profile save');goArea('home');goArea('concerts')}""",[city,country,radius]);host.wait_for()
 profile('Barcelona','ES','world'); assert count()==987, ('world',count())
 print('PASS world starts with all 987 individual events',flush=True)
 profile('Barcelona','ES','country'); national=count(); assert national>231 and national<987; assert 'España' in host.locator('#scope option:checked').inner_text(); print('PASS country uses saved country',national,flush=True)
 profile('Barcelona','ES','europe'); european=count(); assert national<=european<=987; assert 'Europa' in host.locator('#scope option:checked').inner_text(); print('PASS Europe uses regional scope',european,flush=True)
 profile('Madrid','ES','50'); madrid=count(); assert madrid>0 and madrid<987 and 'Madrid' in host.locator('#origin').inner_text(); print('PASS known city radius',madrid,flush=True)
 profile('Ciudad QA inexistente','ES','50'); assert count()==0 and 'Ciudad QA inexistente' in host.locator('#origin').inner_text(); print('PASS unrecognized city does not pretend to be Barcelona',flush=True)
 profile('','','world'); assert count()==987 and 'Sin ciudad definida' in host.locator('#origin').inner_text(); print('PASS no artificial location for worldwide profile without city',flush=True)
 profile('Barcelona','ES','world'); click('place'); host.locator('#citySel').select_option('Madrid'); host.locator('#radius').select_option('50'); click('apply'); assert count()==madrid and 'Madrid' in host.locator('#origin').inner_text(); print('PASS temporary radius override swaps regional filter to distance',flush=True)
 assert not errors,errors; b.close()
