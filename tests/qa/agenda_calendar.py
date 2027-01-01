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
  p=b.new_page(viewport={'width':width,'height':820},locale=lang,timezone_id='America/New_York');p.context.route('**/*',intercept);p.on('pageerror',lambda e:errors.append(str(e)))
  p.set_default_timeout(30000);p.add_init_script('localStorage.setItem("festibolt.language.v1","'+lang+'")')
  p.clock.set_fixed_time("2026-12-31T12:00:00Z");p.goto(base,wait_until='domcontentloaded');p.locator('fb-account input').first.fill('qa@example.invalid');p.locator('fb-account input[type=password]').fill('synthetic');p.locator('fb-account form button').click();p.locator('main').first.wait_for()
  # Synthetic first login uses the fallback profile. Wait for the delayed
  # welcome before navigating so it cannot intercept the first keypress.
  p.locator('#fb-dialog[open] .fb-onboard').wait_for()
  p.keyboard.press('Escape')
  p.locator('#fb-dialog[open]').wait_for(state='hidden')
  p.evaluate("""()=>{
    for(const id of ['fb-f1b561b72aaabc','fb-1682a80295fb46','fb-26ea99309083be','fb-1ed0872fce0532'])
      if(!fbShowRadarSave(id,true))throw Error('bookmark');
    goArea('agenda')
  }""")
  p.context.set_offline(True)
  agenda=p.locator('#agenda-page')
  agenda.locator('.ma-sources button').last.click()
  agenda.locator('.ma-options-toggle').click()
  agenda.locator('.ma-option-actions button').first.focus()
  with p.expect_download() as job:p.keyboard.press('Enter')
  def read(job):
   raw=job.value.path().read_bytes()
   assert all(len(line)<=75 and b'\r' not in line and b'\n' not in line for line in raw.split(b'\r\n'))
   return raw.decode().replace('\r\n ','')
  data=read(job)
  assert data.count('BEGIN:VEVENT')==4 and data.count('STATUS:TENTATIVE')==4
  assert 'DTSTART:20270108T190000Z' in data, data[:400]
  assert 'DTSTART:20270123T163000Z' in data and 'DTSTART:20270123T200000Z' in data
  assert data.count('DTSTART;VALUE=DATE:20270123')==1 and 'DTEND;VALUE=DATE:20270124' in data
  assert 'UID:fb-26ea99309083be@showradar.festibolt' in data
  assert data.count('TRANSP:TRANSPARENT')==4 and data.count('DESCRIPTION:')==4
  assert all(t in data for t in ('19:30','20:00','21:00',dict(es='Inicio pendiente',en='Start pending',fr='Début à confirmer',ca='Inici pendent')[lang]))
  assert p.evaluate("""()=>{
   const base={kind:'concert',city:'Barcelona',country:'ES',time:'20:30',date:'2027-07-14'};
   return fbConcertUTC(base)==='20270714T183000Z'&&
    [ {time:'25:00'},{time:''},{date:'2027-03-28',time:'02:30'},{date:'2027-10-31',time:'02:30'},
      {city:'Las Palmas'},{country:'US'},{kind:'festival'},{end:'2027-07-15'} ].every(x=>!fbConcertUTC({...base,...x}))
  }""")
  # The device is in New York. Offsets must follow the venue, including the previous UTC day.
  assert p.evaluate("""()=>{
    const base={kind:'concert',date:'2027-01-01',time:'00:30'};
    return [['DE','Bremen'],['SE','Huskvarna']].every(([country,city])=>{
      const utc=x=>fbConcertUTC({...base,country,city,...x});
      return utc({})==='20261231T233000Z'&&utc({date:'2027-03-28',time:'03:00'})==='20270328T010000Z'&&
        !utc({date:'2027-03-28',time:'02:30'})&&!utc({date:'2027-10-31',time:'02:30'})&&
        !utc({city:'Madrid'})&&!utc({time:null,doors:'18:00',agendaTime:'19:00'})
    })
  }""")
  with p.expect_download() as foreign:
   p.evaluate("""()=>{
     const [a,b]=['fb-0e6db6b71adf28','fb-5d2240b6fde86a'].map(id=>fbRadarListings.find(e=>e.id===id));
     concerts=[{id:'showradar-'+a.id,title:a.artist,date:a.date,city:a.city,venue:a.venue,artists:[resolveConcertArtist(a.artist)],status:'ticket'}];
     if(!fbShowRadarSave(b.id,true))throw Error('bookmark');
     agendaExport([...agendaEvents(),...fbAgendaBookmarks().filter(e=>e.id===b.id)])
   }""")
  abroad=read(foreign)
  assert abroad.count('BEGIN:VEVENT')==2 and 'DTSTART:20270706T173000Z' in abroad and 'DTSTART:20270802T180000Z' in abroad
  assert 'DTEND' not in abroad and abroad.count('STATUS:CONFIRMED')==1
  estimate=dict(es='Hora orientativa',en='Estimated time',ca='Hora orientativa',fr='Heure indicative')[lang]
  pending=dict(es='Inicio pendiente',en='Start pending',ca='Inici pendent',fr='Début à confirmer')[lang]
  with p.expect_download() as provisional:
   p.evaluate("""()=>{
     const e=fbRadarListings.find(e=>e.id==='fb-3fdd086dde594f');
     if(!fbShowRadarSave(e.id,true))throw Error('bookmark');
     agendaExport(fbAgendaBookmarks().filter(x=>x.id===e.id));
     concerts=[{id:'showradar-'+e.id,title:e.artist,date:e.date,city:e.city,venue:e.venue,artists:[resolveConcertArtist(e.artist)],status:'ticket',notes:'PRIVATE'}];
     agendaMode='list';agendaSelected=agendaMonth='';agendaRadar=false;renderAgenda()
   }""")
  entry=read(provisional)
  assert 'DTSTART;VALUE=DATE:20270124' in entry and 'DTSTART:' not in entry and estimate+' 19:00' in entry and pending in entry
  row=agenda.locator('.ma-event').filter(has_text='Spheres')
  assert estimate+' 19:00' in row.inner_text() and pending in row.inner_text()
  link=agenda.locator('a.ma-source')
  assert link.count()==1 and link.get_attribute('href')=='https://sala-upload.com/en/conciertos/spheres-exessus-matten/'
  assert 'Spheres' in link.get_attribute('aria-label') and 'noreferrer' in link.get_attribute('rel')
  assert link.bounding_box()['height']>=44 and p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
  row.focus();p.keyboard.press('Tab')
  assert link.evaluate('a=>a===document.activeElement')
  row.press('Enter')
  detail=p.locator('#help-dialog[open] #help-content')
  assert estimate+' 19:00' in detail.inner_text() and 'PRIVATE' in detail.inner_text() and detail.locator('a.ma-source').count()==1
  p.keyboard.press('Escape')
  assert p.evaluate("""()=>{
   const div=document.createElement('div');
   for(const scheduleSource of ['http://example.invalid','https://user@example.invalid','javascript:void(0)'])
    fbAgendaSource(div,{kind:'concert',scheduleSource});
   concerts[0].venue='Edit';renderAgenda();
   const edited=agendaEvents()[0];
   return !div.children.length&&!edited.agendaTime&&!edited.scheduleSource&&!('scheduleSource' in concerts[0])
  }""")
  assert link.count()==0 and estimate not in row.inner_text() and pending in row.inner_text()
  print('PASS provisional time, source, offline export and personal edits',lang,width)
  with p.expect_download() as personal:
   p.evaluate("""()=>{
    const e=fbRadarListings.find(e=>e.id==='fb-26ea99309083be');
    concerts=[{id:'showradar-'+e.id,title:e.artist,date:e.date,city:e.city,venue:e.venue,artists:[resolveConcertArtist(e.artist)],status:'ticket',notes:'PRIVATE'}];
    agendaExport([...agendaEvents(),{kind:'concert',id:'manual',name:'À🎵'.repeat(50)+'\\rEXTRA:1',place:'A,B',start:'2027-02-28',end:'2027-02-28',status:'planned'}])
   }""")
  export=read(personal)
  assert 'PRIVATE' not in export and 'DTSTART:20270108T190000Z' in export
  assert 'DTEND;VALUE=DATE:20270301' in export and 'STATUS:CONFIRMED' in export and 'À🎵'*50 in export
  assert export.count('BEGIN:VEVENT')==2 and '\r\nEXTRA:' not in export
  assert 'UID:concert-showradar-fb-26ea99309083be@myfestival.local' in export
  print('PASS',lang,width,'offline calendar, two sessions, pending doors, DST, unicode and privacy')
  p.close()
 assert not errors,errors
 b.close()
