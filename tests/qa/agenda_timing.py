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
  ctx=b.new_context(viewport={'width':width,'height':820},locale=lang);p=ctx.new_page();p.context.route('**/*',intercept);p.on('pageerror',lambda e:errors.append(str(e)))
  p.set_default_timeout(30000);p.add_init_script('localStorage.setItem("festibolt.language.v1","'+lang+'")')
  p.clock.set_fixed_time("2026-12-31T12:00:00Z");p.goto(base,wait_until='domcontentloaded');p.locator('fb-account input').first.fill('qa@example.invalid');p.locator('fb-account input[type=password]').fill('synthetic');p.locator('fb-account form button').click();p.locator('main').first.wait_for()
  # Synthetic first login uses the fallback profile. Wait for the delayed
  # welcome before navigating so it cannot intercept the first keypress.
  p.locator('#fb-dialog[open] .fb-onboard').wait_for()
  p.keyboard.press('Escape')
  p.locator('#fb-dialog[open]').wait_for(state='hidden')
  warning={'es':'Revisa el desplazamiento','en':'Check travel time','fr':'Vérifiez le trajet','ca':'Revisa el desplaçament'}[lang]
  simultaneous={'es':'Misma hora de inicio','en':'Same start time','fr':'Même heure de début','ca':"Mateixa hora d’inici"}[lang]
  names=p.evaluate("""()=>{
    const a={kind:'concert',city:'Barcelona',country:'ES',start:'2027-01-21',end:'2027-01-21',status:'ticket',name:'AAA',time:'19:30'};
    const b={...a,name:'BBB',city:'Madrid',time:'22:15',status:'going'};
    const c={...a,name:'CCC',start:'2027-01-19',end:'2027-01-23',kind:'festival',status:'interested',time:undefined};
    const d={...a,name:'DDD'};
    const render=(rows,e,day='')=>{
      const copy=document.createElement('div'),peer=fbAgendaCoincidences(rows,day).get(e);
      fbAgendaTiming(copy,e,peer,day,'');
      return copy.querySelector('.ma-coincidence')?.textContent||''
    };
    return [render([a,b,c],a),render([c,b,a],b),render([a,b,c,d],a),render([c,b,a,d],a,'2027-01-21'),
      render([c,b,a],c,'2027-01-22'),render([c,a],a),render([a,{...b,time:a.time}],a),
      render([a,{...d,time:undefined,doors:a.time}],a),render([a,...Array.from({length:99},(_,i)=>({...c,name:'QA'+i}))],a)]
  }""")
  assert warning in names[0] and 'Madrid' in names[0] and warning in names[1] and 'Barcelona' in names[1],names
  assert names[2]==names[3] and all(x in names[2] for x in [warning,simultaneous,'BBB','DDD','+1']),names
  assert not names[4] and warning not in names[5] and all(x in names[6] for x in [simultaneous,warning]),names
  assert simultaneous not in names[7] and '+98' in names[8] and len(names[8])<120,names
  print('PASS multiple plans, travel, same start, filters, bounded summary',lang,flush=True)
  result=p.evaluate("""()=>{
    const old=state.festivals,days=state.fbTicketDays;
    try{
      const id="resurrection-fest-2027",local="cruilla-2027";
      state.festivals={[id]:"ticket",[local]:"going"};
      state.fbTicketDays={[id]:["2027-07-01"]};
      const e=fbRadarListings.find(e=>e.artist==="Rodrigo Cuevas"&&e.date==="2027-07-01");
      const plan={name:"QA",kind:"concert",start:e.date,end:e.date,city:e.city,status:"ticket"};
      const pick=(event=e,agenda=agendaEvents())=>fbConcertPicks([event],fbProfile(),new Set(),new Set(),[],()=>true,1,agenda)[0];
      const festival=agendaEvents().find(f=>f.id===id);
      const note=(a,b)=>{const copy=document.createElement("div");fbAgendaTiming(copy,a,fbAgendaCoincidences([a,b],"").get(a),"","");return copy.querySelector(".ma-coincidence").textContent};
      const text=note(plan,festival);
      const other=pick({...e,date:"2027-07-02"}),near=pick({...e,date:catalog.find(f=>f.id===local).startDate});
      state.fbTicketDays={};
      const pending=pick();
      const custom=fbPersonalFestivalEvents({...catalog.find(f=>f.id===local),place:"Recinto por confirmar"})[0];
      return [pick(e,[festival]).travel?.city,other.conflict,near.conflict,pending.pending?.id,pending.conflict,
       pick({...e,date:custom.start},[custom]).conflict,text,note(plan,pending.pending),note(festival,plan)]
    }finally{state.festivals=old;state.fbTicketDays=days}
  }""")
  assert result[:6]==['Viveiro',0,1,'resurrection-fest-2027',0,1],result
  warning={'es':'Revisa el desplazamiento','en':'Check travel time','fr':'Vérifiez le trajet','ca':'Revisa el desplaçament'}[lang]
  assert warning in result[6] and 'Viveiro' in result[6] and warning not in result[7] and warning in result[8] and 'Barcelona' in result[8],result
  print('PASS festival travel, city, selected day, pending day, unknown location',lang,flush=True)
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
  sold=dict(es='Entradas agotadas',en='Sold out',fr='Complet',ca='Entrades exhaurides')[lang]
  assert gigs.locator('.ma-sale').all_inner_texts()==[sold,sold]
  dates=p.evaluate("""()=>Object.fromEntries([...fbBillDates(resolveConcertArtist('Dame Area')).querySelectorAll('.library-event')].map(b=>[b.dataset.event,b.textContent]))""")
  assert sold in dates['fb-e3ac3084062d3b'] and sold not in dates['fb-6ecf7a4e143663'],dates
  assert agenda.locator('.ma-coincidence').first.inner_text().startswith(dict(es='Misma fecha',ca='Mateixa data',fr='Même date',en='Same date')[lang])
  assert p.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
  mode=agenda.locator('.ma-compact-toolbar .ma-compact-switch button').last
  mode.press('Enter')
  assert mode.evaluate('b=>document.activeElement===b')
  buttons=agenda.locator('.ma-calendar-head button')
  buttons.nth(1).press('Enter')
  assert buttons.nth(1).evaluate('b=>document.activeElement===b') and agenda.locator('.ma-day').count()==28
  agenda.locator('.ma-day').first.press('ArrowLeft')
  assert agenda.locator('.ma-day').nth(30).evaluate('b=>document.activeElement===b')
  p.keyboard.press('ArrowUp')
  assert agenda.locator('.ma-day').nth(23).evaluate('b=>document.activeElement===b')
  assert agenda.locator('.ma-day[aria-pressed=true]').count()==0
  assert agenda.locator('.ma-day').nth(22).get_attribute('aria-label').endswith(dict(es='2 eventos',en='2 events',ca='2 esdeveniments',fr='2 événements')[lang])
  assert p.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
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
  p.context.set_offline(True)
  p.evaluate("""()=>{
    const sample=fbRadarListings.filter(e=>e.date==='2027-01-23'&&['La Cifra Negra','Dead Poet Society','Muse','Crim'].includes(e.artist));
    concerts=sample.map(e=>({id:'showradar-'+e.id,title:e.artist+(e.session?' · Pase '+e.session:''),city:e.city,venue:e.venue,artists:[resolveConcertArtist(e.artist)],status:e.artist==='Muse'?'interested':'ticket',date:e.date}));
    if(concerts.length!==5)throw Error('5 events including both Crim sessions expected');agendaMode='list';agendaSelected=agendaMonth='';agendaRadar=false;agendaKind='all';agendaPeriod='upcoming';goArea('agenda');renderAgenda()
  }""")
  assert p.evaluate("""()=>{
    const c=concerts.find(x=>x.title.startsWith('Crim')),venue=c.venue;
    const notice=()=>fbSaleNotice(agendaEvents().find(x=>x.id===c.id));
    if(!notice())return false;
    c.venue='edited';const hidden=!notice();c.venue=venue;
    return hidden&&c.status==='ticket'&&!('soldOut' in c)&&!fbSaleNotice({soldOut:true,date:'2000-01-01'})
  }""")
  page=p.locator('#agenda-page')
  for mode in ('list','calendar'):
   if mode=='calendar':
    page.locator('.ma-compact-toolbar .ma-compact-switch button').last.press('Enter')
    page.locator('.ma-day').nth(22).press('Enter')
   row=page.locator('.ma-event').filter(has=p.locator('.ma-event-copy strong').filter(has_text='La Cifra Negra')).first
   notice=row.locator('.ma-coincidence').inner_text(timeout=5000)
   print(lang,mode,width,notice)
   assert all(x in notice for x in [simultaneous,warning,'Madrid','Dead Poet Society','+3']),notice
   assert p.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
   assert row.locator('.ma-coincidence').evaluate('n=>n.scrollWidth<=n.clientWidth+1 && n.scrollHeight<=n.clientHeight+1')
   action=row.locator('xpath=following-sibling::*[1][contains(@class,"ma-compare")]')
   caption=dict(es='Comparar planes',en='Compare plans',fr='Comparer les sorties',ca='Compara els plans')[lang]
   assert action.count()==1 and action.inner_text().startswith(caption)
   assert action.get_attribute('aria-haspopup')=='dialog' and 'La Cifra Negra' in action.get_attribute('aria-label')
   action.press('Enter')
   dialog=p.locator('#fb-dialog[open]')
   assert dialog.get_attribute('aria-label')==caption
   details=dialog.locator('.ma-detail')
   assert details.count()==5 and 'La Cifra Negra' in details.first.inner_text()
   assert details.filter(has_text='Crim').count()==2
   notices=details.filter(has_text='Crim').locator('.ma-sale').all_inner_texts()
   assert len(notices)==2 and all(x.startswith(sold+' · ') for x in notices),notices
   assert all(x in details.filter(has_text='Dead Poet Society').inner_text() for x in [simultaneous,warning,'Madrid'])
   pending=details.filter(has_text='Muse').inner_text()
   assert warning not in pending and simultaneous not in pending
   assert dict(es='Inicio pendiente',en='Start pending',fr='Début à confirmer',ca='Inici pendent')[lang] in pending
   assert dialog.evaluate('d=>d.scrollWidth<=d.clientWidth+1 && [...d.querySelectorAll(".ma-detail")].every(n=>n.scrollWidth<=n.clientWidth+1)')
   p.keyboard.press('Escape')
   dialog.wait_for(state='hidden')
   assert action.evaluate('n=>n===document.activeElement')
   action.press('Enter')
   assert details.locator('.ma-open-plan').count()==5
   pair=details.filter(has_text='Crim')
   names=pair.locator('h3').all_text_contents()
   assert len(set(names))==2
   select=pair.last.locator('button')
   assert names[-1] in select.get_attribute('aria-label')
   assert select.inner_text()==dict(es='Abrir concierto',en='Open concert',ca='Obre el concert',fr='Ouvrir le concert')[lang]
   assert select.bounding_box()['height']>=44
   select.press('Enter')
   assert not dialog.count() and p.locator('#help-dialog[open] #help-content h3').inner_text()==names[-1]
   p.keyboard.press('Escape')
   assert action.evaluate('n=>n===document.activeElement')
   assert p.evaluate("agendaMode") == mode
  # The festival route needs a new document. A rejected offline navigation
  # must keep the original comparison usable.
  messages=[]
  p.once('dialog',lambda msg:(messages.append(msg.message),msg.dismiss()))
  p.evaluate("""()=>{
    const f={id:'cruilla-2027',kind:'festival',name:'QA Festival',status:'ticket',start:'2027-01-23',end:'2027-01-24'};
    fbAgendaCompare('QA',f,[f,agendaEvents().find(e=>e.name==='Muse')],'','',{ticket:'Entrada comprada'})
  }""")
  details.first.locator('button').press('Enter')
  assert messages and dialog.is_visible() and details.count()==2
  p.keyboard.press('Escape')
  print('PASS',lang,width,'offline comparison, keyboard and focus in list and calendar')
  if lang=='es':
   p.context.set_offline(False)
   p.evaluate("concerts=readLocal(concertKey,[]);agendaMode='list';agendaRadar=false;agendaSelected=agendaMonth=''")
   # Both pages read the same initial record. The detail dialog stays open
   # while the second tab changes attendance and a private note.
   assert p.evaluate("""()=>putConcert({id:'qa-status',title:'QA Live',status:'planned',date:'2027-01-19',
     venue:'QA',city:'Barcelona',artists:[],notes:'before',rating:null})""")
   p.evaluate("goArea('agenda')")
   other=p.context.new_page()
   other.goto(base,wait_until='domcontentloaded')
   other.wait_for_function("typeof putConcert==='function'")
   actions=p.locator('#help-dialog[open] .ma-actions button')
   p.locator('.ma-event').filter(has_text='QA Live').press('Enter')
   assert other.evaluate("""()=>putConcert({...concerts.find(x=>x.id==='qa-status'),status:'ticket',notes:'other tab'})""")
   actions.first.press('Enter')
   saved=p.evaluate("fbFreshLocal(concertKey,[]).find(x=>x.id==='qa-status')")
   assert (saved['status'],saved['notes'])==('ticket','other tab'),saved
   p.locator('#help-dialog[open] [role=alert]').wait_for()
   p.keyboard.press('Escape')
   p.locator('.ma-event').filter(has_text='QA Live').press('Enter')
   assert 'other tab' in p.locator('#help-content').inner_text()
   actions.first.press('Enter')
   saved=other.evaluate("fbFreshLocal(concertKey,[]).find(x=>x.id==='qa-status')")
   assert (saved['status'],saved['notes'])==('going','other tab'),saved
   p.locator('.ma-event').filter(has_text='QA Live').press('Enter')
   assert other.evaluate("writeLocal(concertKey,concerts.filter(c=>c.id!=='qa-status'))")
   actions.nth(1).press('Enter')
   p.locator('#help-dialog[open] [role=alert]').wait_for()
   assert not p.evaluate("fbFreshLocal(concertKey,[]).some(x=>x.id==='qa-status')")
   p.keyboard.press('Escape')
   assert not p.locator('.ma-event').filter(has_text='QA Live').count()
   other.close()
   print('PASS stale status blocked, deliberate fresh choice kept the note')
  ctx.close()
 assert not errors,errors
 b.close()
