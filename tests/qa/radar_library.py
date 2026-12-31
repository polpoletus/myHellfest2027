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
 host=p.locator('#fb-showradar');host.wait_for()
 audit=p.evaluate("""()=>{
 const all=fbRadarListings.flatMap(e=>[e.artist,...e.guests]), keys=all.map(resolveConcertArtist);
 const fresh=new Set(fbBillNames.map(n=>resolveConcertArtist(n))),main=new Set(fbRadarListings.map(e=>resolveConcertArtist(e.artist)));
 return [fbRadarListings.length,all.length,new Set(keys).size,keys.filter(k=>!registry.has(k)).length,libraryArtists().length,fresh.size,[...fresh].filter(k=>!main.has(k)).length,
 fbRadarListings.filter(e=>new Set([e.artist,...e.guests].map(resolveConcertArtist)).size!==1+e.guests.length).length,
 resolveConcertArtist('Heavensgate')!==resolveConcertArtist("Heaven's Gate"),new Set(['Airbag','Airbag (España)','Airbag (Noruega)'].map(resolveConcertArtist)).size]
 }""")
 print('Audit',audit,flush=True)
 assert audit==[951,1877,567,0,8858,385,206,0,True,3]
 def event(name):
  p.evaluate("""name=>document.querySelector('#fb-showradar').openEvent(fbRadarListings.find(e=>e.artist===name&&e.city!=='Madrid').id)""",name)
  host.locator("dialog [data-a^='draft:']").click()
 f=p.locator('#concert-page form')
 for attempt in range(2):
  event('Angèle')
  assert f.locator('input[type=date]').input_value()=='2027-04-28'
  f.locator('button[type=submit]').click();host.wait_for()
 assert p.evaluate("""()=>{const a=concerts.filter(c=>c.title==='Angèle');return a.length===1&&a[0].artists.join('|')==='name:angèle'&&!manualArtists['name:angèle']}""")
 print('PASS Angèle linked to existing artist on repeated import',flush=True)
 event('Scars Rock')
 assert not f.locator('input[placeholder="País"]').count()
 f.locator('select').first.select_option('going');f.locator('button[type=submit]').click();host.wait_for()
 assert p.evaluate("concerts.some(c=>c.title==='Scars Rock'&&c.status==='going'&&c.artists[0]==='name:scars rock') && !manualArtists['name:scars rock']")
 event('Scars Rock');f.locator('button[type=submit]').click();host.wait_for()
 assert p.evaluate("concerts.filter(c=>c.title==='Scars Rock').length===1")
 event('Vandenberg');f.locator('button[type=submit]').click();host.wait_for()
 assert p.evaluate("concerts.some(c=>c.title==='Vandenberg'&&c.artists.join('|')==='name:vandenberg|name:tabu')")
 print('PASS Scars Rock, repeated import, Tabü support',flush=True)
 p.evaluate("openArtist('name:tabu')")
 p.locator('#band-page .library-event').filter(has_text='Vandenberg').first.click()
 host.locator('dialog[open]').wait_for()
 host.locator('dialog [data-a="artist:tabu"]').click();host.locator('dialog [data-a="library:tabu"]').click()
 p.locator('.artist-shelf').wait_for()
 assert p.evaluate("decodeURIComponent(location.hash).endsWith('name:tabu')")
 p.evaluate("goArea('concerts')")
 p.locator('#concert-page .concert-primary').first.click()
 f.locator('input[type=date]').fill('2027-01-15');f.locator('input[list]').fill('QA Guest 72; QA GUEST 72')
 f.locator('button[type=submit]').click();host.wait_for()
 assert p.evaluate("manualArtists['name:qa guest 72'].metadataStatus==='provisional' && concerts.some(c=>c.artists.join('|')==='name:qa guest 72')")
 assert not errors,errors
 print('PASS bidirectional links & provisional manual artist without metadata')
