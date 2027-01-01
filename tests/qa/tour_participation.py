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
 p=b.new_page(viewport={'width':390,'height':845},timezone_id='Europe/Madrid',locale='es-ES'); p.clock.set_fixed_time('2026-12-30T07:00:00Z');p.set_default_timeout(45000);p.on('pageerror',lambda e:errors.append(str(e)));p.context.route('**/*',intercept)
 p.goto(base+'?view=concerts',wait_until='domcontentloaded');assert not p.locator('main').first.is_visible();p.locator('fb-account form button').wait_for();p.get_by_placeholder('Correo de FestiBolt').fill('qa@example.invalid');p.locator('fb-account input[type=password]').fill('synthetic');p.locator('fb-account form button').click();p.locator('fb-account span').filter(has_text='Sincronizado').wait_for();
 if p.locator('dialog[open]').count():p.keyboard.press('Escape')
 host=p.locator('#fb-showradar')
 # Library > tour > date. Dismissal must restore the exact artist control.
 p.context.set_offline(True)
 for width,action in [(320,'escape'),(1280,'native'),(390,'close')]:
  p.set_viewport_size(dict(width=width,height=820))
  p.evaluate('goArea("library")')
  p.locator('.lb-search input').fill('Cryptic Shift')
  p.locator('.lb-tour').first.click()
  tour=p.locator('#band-page .fb-tour').first
  tour.wait_for()
  url=p.url
  target=tour if action!='close' else p.locator('#band-page button[data-event]').first
  target.evaluate("b=>b.scrollIntoView({block:'center'})");target.focus()
  y=target.bounding_box()['y']
  target.press('Enter')
  host.locator('dialog[open]').wait_for()
  if action!='close':
   host.locator('#tourCountry').select_option('ES')
   host.locator('#tourDates .line').first.click()
  if action=='escape':p.keyboard.press('Escape')
  elif action=='native':p.go_back()
  else:host.locator('dialog [data-a="close"]').press('Enter')
  p.wait_for_function("url=>location.href===url&&document.querySelector('#band-page')?.offsetWidth>0",arg=url,timeout=5000)
  p.wait_for_function("document.activeElement?.matches('#band-page .fb-tour,#band-page [data-event]')",timeout=5000)
  assert target.evaluate("b=>document.activeElement===b") and abs(target.bounding_box()['y']-y)<5
  assert p.evaluate("area==='library'&&!document.querySelector('#fb-showradar').shadowRoot.querySelector('dialog').open")
  p.locator('#band-page > button').first.click()
  p.locator('.lb-search input').wait_for()
  assert p.locator('.lb-search input').input_value()=='Cryptic Shift'
  print('PASS offline artist return',width,action)
 p.context.set_offline(False)
 def dates():
  host.locator('#tourCountry').wait_for()
  return host.locator('#tourDates .event').evaluate_all('(rows)=>rows.map(e=>e.dataset.id)')
 def open_artist(name):
  p.evaluate('n=>{goArea("library");openArtist(resolveConcertArtist(n))}',name)
  p.locator('#band-page .fb-tour').first.click()
 def expected(name):
  return p.evaluate("""n=>fbRadarListings.filter(e=>e.tourId==='tour-terminalviolence'&&[e.artist,...e.guests].includes(n)).map(e=>e.id)""",name)
 # A touring festival has its own feed and must not inflate the individual concert count.
 assert p.evaluate("!fbRadarListings.some(e=>e.kind==='festival')")
 assert p.evaluate("""()=>{
  const entries=fbArtistDates(),shred=entries.filter(x=>x.e.tourId==='tour-obscura');
  if(shred.length!==195||new Set(shred.map(x=>x.key)).size!==5)return false;
  const es=shred.filter(x=>x.e.country==='ES');
  return es.length===20&&es.every(({e})=>e.doors==='17:30'&&!e.time&&new URL(e.sources[0]).hostname==='www.madnesslive.es')
    && ['Obscura','Pestilence','Cryptic Shift','Thus','DVRK'].every(n=>{
     const k=resolveConcertArtist(n),a=registry.get(k);
     return !!a.country&&!!a.genre&&new Set(shred.filter(x=>x.key===k).map(x=>x.e.id)).size===39
    })
 }""")
 p.set_viewport_size(dict(width=320,height=740))
 for name,day in [('Pthumulhu','22'),('Sætaier','23')]:
  p.evaluate('n=>{goArea("library");openArtist(resolveConcertArtist(n))}',name)
  btn=p.locator('#band-page button[data-event="fb-070686a3be950b"]')
  assert btn.count()==1 and btn.get_attribute('data-day')=='2027-01-'+day and day in btn.inner_text()
  assert btn.evaluate("b=>b.scrollWidth<=b.clientWidth+1")
  btn.focus();p.keyboard.press('Enter')
  assert 'Catalonia Extreme Gathering' in host.locator('dialog[open]').inner_text()
  p.keyboard.press('Escape')
 p.set_viewport_size(dict(width=390,height=845))
 open_artist('Cryptic Shift')
 assert len(dates())==39
 host.locator('#tourCountry').select_option('ES')
 assert len(dates())==4
 p.keyboard.press('Escape')
 assert p.evaluate("""()=>{
  const data=fbRadarDataSource.events, names=['Balmog','Udûn'];
  const mock={id:'qa-days',kind:'festival',status:'listed',artist:'QA',date:'2027-01-21',end:'2027-01-23',guests:names,artistDays:{Balmog:'2027-01-22'}};
  data.push(mock);
  try{
   const matches=day=>fbArtistDates(day).filter(x=>x.e===mock);
   const rows=matches('2027-01-22');
   if(rows.length!==1||rows[0].key!=='name:balmog'||rows[0].day!=='2027-01-22'||matches('2027-01-23').length)return false;
   mock.status='cancelled';return matches('2027-01-21').length===0
  }finally{data.pop()}
 }""")
 print('PASS touring festival, single confirmed day, no inferred day, past and cancelled slots excluded')
 open_artist('Radity')
 actual=dates()
 print('Radity',len(actual),'expected',len(expected('Radity')),host.locator('dialog .details').inner_text(),flush=True)
 assert set(actual)==set(expected('Radity')) and len(actual)==4
 assert 'Barcelona ·' not in host.locator('dialog .details').inner_text()
 host.locator('#tourCountry').select_option('ES')
 host.locator('[data-a="tdist"]').click()
 assert set(dates())==set(actual)
 host.locator('#tourDates .line').first.click()
 host.locator('dialog .dtop [data-a="back"]').click()
 assert set(dates())==set(actual)
 host.locator('dialog [data-a="tour:tour-terminalviolence"]').first.click()
 assert len(dates())==5
 host.locator('dialog .dtop [data-a="back"]').click()
 assert set(dates())==set(actual) and host.locator('#tourCountry').input_value()=='ES'
 p.keyboard.press('Escape')
 p.set_viewport_size(dict(width=1280,height=800))
 open_artist('Machete Law')
 assert dates()==expected('Machete Law') and len(dates())==1
 p.keyboard.press('Escape')
 open_artist('Terminal Violence')
 assert len(dates())==5
 p.keyboard.press('Escape')
 # Controlled variation: move the guest to a different date in memory.
 p.evaluate("""()=>{const tour=fbRadarListings.filter(e=>e.tourId==='tour-terminalviolence');
 const old=tour.find(e=>e.guests.includes('Machete Law')),other=tour.find(e=>!e.guests.includes('Machete Law'));
 [old.guests,other.guests]=[other.guests,old.guests]}""")
 open_artist('Machete Law')
 assert dates()==expected('Machete Law') and len(dates())==1
 assert not rows and not errors,(len(rows),errors)
 print('PASS mobile guest, nearest, sort, filter, back, full tour, desktop, synthetic substitution')
 b.close()
