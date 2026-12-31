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

 for lang,width in [('es',320),('en',1280),('ca',360),('fr',390)]:
  p=b.new_page(viewport={'width':width,'height':820},locale=lang);p.context.route('**/*',intercept);p.on('pageerror',lambda e:errors.append(str(e)))
  p.set_default_timeout(30000);p.add_init_script('localStorage.setItem("festibolt.language.v1","'+lang+'")')
  p.clock.set_fixed_time("2026-12-31T12:00:00Z");p.goto(base,wait_until='domcontentloaded');p.locator('fb-account input').first.fill('qa@example.invalid');p.locator('fb-account input[type=password]').fill('synthetic');p.locator('fb-account form button').click();p.locator('main').first.wait_for()
  if p.locator('dialog[open]').count():p.keyboard.press('Escape')
  p.evaluate("""()=>{
    for(const id of ['fb-f1b561b72aaabc','fb-1682a80295fb46','fb-26ea99309083be'])
      if(!fbShowRadarSave(id,true))throw Error('bookmark');
    goArea('agenda')
  }""")
  p.context.set_offline(True)
  agenda=p.locator('#agenda-page')
  tab=agenda.locator('.ma-sources button').last
  tab.focus();p.keyboard.press('Enter')
  gigs=agenda.locator('.ma-event')
  assert gigs.count()==3
  print(lang,width,gigs.first.inner_text(),flush=True)
  assert '19:30' in gigs.first.inner_text() and '20:00' in gigs.first.inner_text()
  assert gigs.first.locator('.ma-coincidence').count()==0
  assert agenda.locator('.ma-coincidence').count()==2
  assert '17:30' in gigs.nth(1).inner_text() and '21:00' in gigs.nth(2).inner_text()
  assert agenda.locator('.ma-coincidence').first.inner_text().startswith(dict(es='Misma fecha',ca='Mateixa data',fr='Même date',en='Same date')[lang])
  assert p.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
  agenda.locator('.ma-compact-toolbar .ma-compact-switch button').last.click()
  agenda.locator('.ma-day').nth(22).click()
  assert gigs.count()==2 and agenda.locator('.ma-coincidence').count()==2
  assert p.evaluate("""()=>{
    const e=fbRadarListings.find(e=>e.id==='fb-26ea99309083be');
    concerts=[{id:'showradar-'+e.id,title:e.artist,date:e.date,city:e.city,venue:e.venue,artists:[resolveConcertArtist(e.artist)],status:'going'}];
    const imported=agendaEvents()[0];
    if(imported.time!=='20:00') return false;
    for(const field of ['date','venue','city','title']){
     const old=concerts[0][field];concerts[0][field]='edited';
     if(agendaEvents()[0].time)return false;
     concerts[0][field]=old
    }
    const a={start:'2027-01-21',end:'2027-01-24'},b={start:'2027-01-23',end:'2027-01-28'};
    if(fbAgendaCoincidences([a,b],'2027-01-21').size||fbAgendaCoincidences([b,a],'2027-01-23').size!==2)return false;
    const base={name:'A',timeSource:'Programa oficial',day:a.start,start:'23:30',end:'00:30'};
    const f={...a,id:'qa',kind:'festival',lineup:[{...base,id:'a'},{...base,id:'b',name:'B',start:'00:15',end:'01:00'}]};
    state.events.qa={a:{priority:'must'},b:{priority:'yes'}};
    if(fbAgendaClash(f,'')?.minutes!==15||fbAgendaClash(f,'2027-01-22'))return false;
    for(const patch of [{start:'00:30'},{timeSource:'Clashfinder'},{timeSource:''},{end:''}]){
     if(fbAgendaClash({...f,lineup:[f.lineup[0],{...f.lineup[1],...patch}]},''))return false
    }
    state.events.qa.b.priority='maybe';
    return !fbAgendaClash(f,'')&&fbShowRadarSaved().length===3
  }""")
  assert p.evaluate("fbShowRadarSave('fb-1ed0872fce0532',true)")
  p.evaluate("renderAgenda()")
  udo=gigs.filter(has=p.locator('.ma-event-copy strong').filter(has_text='U.D.O.')).locator('.ma-timing')
  assert '19:00' in udo.inner_text() and dict(es='Inicio pendiente',en='Start pending',fr='Début à confirmer',ca='Inici pendent')[lang] in udo.inner_text()
  assert gigs.count()==3
  print('PASS',lang,width,'separate sessions, personal edits, calendar, overnight, missing times')
  p.close()
 assert not errors,errors
 b.close()
