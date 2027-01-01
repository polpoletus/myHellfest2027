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
 assert p.evaluate("""()=>{
  const base={artist:'QA',country:'ES',city:'Barcelona',date:'2027-01-21',kind:'concert',status:'listed',
   verifiedAt:'2027-01-01',sources:['https://example.invalid/']};
  const source={...base,id:'a',soldOut:true};
  const others=[{artist:'QA (other)'},{postponed:true},{soldOut:true},{kind:'festival'},{date:'2026-12-31'},
   {status:'review'},{status:'cancelled'},{verifiedAt:null},{sources:[]},{artist:'other',guests:['QA']}];
  const events=[source,...others.map((x,i)=>({...base,id:'bad'+i,...x})),
   {...base,id:'b',city:'Madrid'},{...base,id:'c',artist:'alias',date:'2027-01-24'}];
  const pick=(event,key)=>fbOtherConcerts(event,events,'2027-01-01',key,()=>Infinity).map(e=>e.id).join();
  return pick(source,n=>n==='alias'?'QA':n)==='c,b'&&!pick(source,()=>null)&&!pick(base,n=>n)
 }""")
 # Discovery ranks the eligible bills before truncation, including support slots.
 assert p.evaluate("""()=>{
  const profile={...fbProfile(),done:true,genres:['family:metal']};
  const event=(id,artist,guest='Whitechapel')=>({id,artist,guests:[guest],date:'2027-01-05',city:'Barcelona'});
  const events=Array.from({length:13},(_,i)=>event('qa'+i,'QA '+i,'Muse'));
  events.push(event('plan','QA plan'),event('saved','QA saved','Muse'),event('again','QA saved'),event('new','QA new'),event('repeat','QA new'));
  const picks=on=>fbConcertPicks(events,profile,new Set([resolveConcertArtist('Muse')]),new Set(['saved']),
   [{artists:[resolveConcertArtist('QA plan')]}],()=>true,12,[],()=>0,on);
  const old=picks(false),fresh=picks(true);
  return old.length===12&&old.every(m=>m.score>1)&&fresh.length===1&&fresh[0].event.id==='new'&&fresh[0].matched==='Whitechapel'
 }""")
 assert p.evaluate("""()=>{
  const profile={...fbProfile(),done:true,city:"Barcelona",country:"ES",radius:"country"};
  const events=fbRadarListings.filter(e=>e.artist==="Tini");
  const pick=(agenda=[],saved=[],distance)=>fbConcertPicks(events,profile,new Set([resolveConcertArtist("Tini")]),new Set(saved),[],()=>true,1,agenda,distance)[0];
  const bcn=events.find(e=>e.city==="Barcelona"),first=events[0];
  const plans=events.map(e=>({name:"QA",kind:"concert",start:e.date,end:e.date,city:e.city,country:"ES",status:"ticket",time:"20:00"}));
  const other=plans.map(e=>({...e,city:"Bilbao",time:"18:00"}));
  const same=other.map(e=>e.start===first.date?{...e,city:first.city}:e);
  return pick().event===bcn&&pick([],[],e=>e.city==="Madrid"?0:500).event.city==="Madrid"&&
   pick([],[],()=>Infinity).event===first&&pick(plans,[first.id]).event===first&&
   pick([...plans.filter(e=>e.start!==first.date)]).event===first&&
   pick(other).travel.city==="Bilbao"&&pick(same).event===first&&pick(plans).simultaneous.name==="QA"&&
   pick([...plans.filter(e=>e.start!==first.date),other[0]]).event===first
 }"""),"prioritise a nearby stop without losing explicit saves or dates with fewer conflicts"
 print('PASS tour distance, temporary origin, no location, other cities, exact starts and saved stops')
 assert p.evaluate("""()=>{
  const events=fbRadarListings.filter(e=>e.artist==="Bulsara"&&e.date>"2026-12-31");
  const plan={name:"QA",kind:"concert",start:events[0].date,end:events[0].date,status:"ticket"};
  const pick=(plans,saved=[])=>fbConcertPicks(events,fbProfile(),new Set([resolveConcertArtist("Bulsara")]),new Set(saved),[],()=>true,1,plans)[0].event.id;
  const [a,b]=events;
  return pick([])===a.id&&pick([plan])===b.id&&pick([plan],[a.id])===a.id&&
   pick([{...plan,status:"interested"}])===a.id&&pick([{...plan,status:"ticketPending"}])===a.id&&
   pick([{...plan,kind:"festival",start:"2027-01-08",end:"2027-01-10"}])===b.id
 }"""),"free tour date should beat same artist on occupied day"
 print('PASS free dates within same priority, saved choice, festival and pending days')
 event=p.evaluate("""()=>{
 const e=fbRadarListings.find(e=>e.city==='Barcelona'&&e.guests.length&&e.date>travelToday());
 const prev=fbProfile();
 if(!fbProfileSave(prev,{...prev,done:true,city:'Barcelona',country:'ES',radius:'50',artists:[resolveConcertArtist(e.guests[0])],genres:['family:metal']}))throw Error('profile');
 goArea('home');return e
 }""")
 assert p.evaluate("""()=>{
  const profile={...fbProfile(),city:"Mollet del Vallès",country:"ES",radius:"50"};
  const events=fbRadarListings.filter(e=>e.date>=travelToday());
  const saved=concerts.length;
  try{
   for(const e of events)concerts.push({id:"showradar-"+e.id,city:e.city,venue:e.venue,date:e.date,title:e.artist,artists:[],status:"ticket"});
   for(const radius of ["50","250","country","europe","world"]){
    const v={...profile,radius},expected=events.filter(e=>fbProfileLocationMatches(v,e.country,fbProfileDistance(v,e.coords),e.city)).map(e=>"showradar-"+e.id);
    const actual=fbProfileConcerts(v).map(r=>r.c.id);
    if(!expected.length||actual.length!==expected.length||expected.some(id=>!actual.includes(id)))return false;
   }
   const local=fbProfileConcerts(profile).find(r=>r.c.city==="Viladecans").c;
   local.city="Madrid";
   concerts.push({...local,id:"manual",city:"Barcelona"});
   const ids=fbProfileConcerts(profile).map(r=>r.c.id);
   return !ids.includes(local.id)&&ids.includes("manual")
  }finally{concerts.splice(saved)}
 }""")
 print('PASS saved concerts match discovery across five scopes and respect city edits',flush=True)
 card=p.locator('.fb-concert-picks');card.wait_for()
 print(card.inner_text(),flush=True)
 assert event['guests'][0] in card.inner_text()
 assert card.locator('[data-event]').count()==3
 toggle=card.locator('[aria-expanded]');toggle.click();assert card.locator('[data-event]').count()>3
 toggle.click();assert card.locator('[data-event]').count()==3
 card.locator('[data-event="'+event['id']+'"]').click()
 host=p.locator('#fb-showradar')
 assert event['artist'] in host.locator('dialog[open]').inner_text()
 assert event['artist'] in host.locator('#featured').inner_text()
 host.locator('[data-a=close]').first.click()
 card.wait_for(timeout=5000)
 p.evaluate("""e=>{goArea('home');const c={id:'mock',date:e.date,title:'Mi otro concierto',status:'ticket',city:'Madrid',artists:[]};concerts.push(c);renderHome()}""",event)
 assert 'Mi otro concierto' in card.inner_text()
 assert 'Revisa el desplazamiento' in card.inner_text() and 'Madrid' in card.inner_text()
 p.evaluate("""()=>{concerts.pop();const prev=fbProfile();fbProfileSave(prev,{...prev,city:'Inexistente QA'});renderHome()}""")
 assert card.count()==0
 p.evaluate("goArea('concerts')")
 assert host.locator('#featured').inner_text()==''
 p.evaluate("""()=>{
   const v=fbProfile();
   if(!fbProfileSave(v,{...v,city:"Barcelona",country:"ES",radius:"50",done:true,artists:[resolveConcertArtist("Alison Darwin")],genres:[]}))throw Error('profile');
   const e=fbRadarListings.find(e=>e.artist==="Mikel Erentxun"&&e.date==="2027-01-15");
   concerts=[{id:"mock",date:e.date,title:"QA",artists:[],status:"going"},
     {id:"showradar-"+e.id,title:e.artist,date:e.date,city:e.city,venue:e.venue,artists:[resolveConcertArtist(e.artist)],status:"ticket"}];
   goArea("home")
 }""")
 p.context.set_offline(True)
 pick=p.locator('.fb-concert-picks [data-event="fb-b7934e4d931e85"]')
 assert 'Empieza a la misma hora que Mikel Erentxun' in pick.inner_text() and '20:30' in pick.inner_text()
 assert p.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
 p.evaluate("concerts[1].venue='otra';renderHome()")
 assert 'Empieza a la misma hora que' not in pick.inner_text() and 'QA' in pick.inner_text()
 pick.focus();p.keyboard.press("Enter")
 assert 'Alison Darwin' in p.locator('#fb-showradar dialog[open]').inner_text()
 print('PASS simultaneous starts, fallback after edit and offline keyboard navigation')
 assert not errors,errors
 print('PASS support, toggle, deep link, same day, unknown location')
 p.context.close()
 for lang,width,label in [('es',320,'Hasta 50 km'),('ca',360,'Fins a 50 km'),('fr',390,'À 50 km ou moins'),('en',1280,'Within 50 km')]:
  rows.clear()
  p=b.new_page(viewport={'width':width,'height':845},locale=lang)
  p.add_init_script('localStorage.setItem("festibolt.language.v1","'+lang+'")')
  p.context.route('**/*',intercept);p.on('pageerror',lambda e:errors.append(str(e)))
  p.clock.set_fixed_time('2026-12-31T12:00:00Z')
  p.goto(base,wait_until='domcontentloaded')
  p.locator('fb-account input').first.fill('qa@example.invalid')
  p.locator('fb-account input[type=password]').fill('synthetic')
  p.locator('fb-account form button').click()
  p.locator('#fb-dialog[open] .fb-onboard').wait_for()
  p.keyboard.press('Escape')
  p.context.set_offline(True)
  before=p.evaluate("""()=>{
    const v=fbProfile();
    if(!fbProfileSave(v,{...v,done:true,artists:[resolveConcertArtist('Muse')],genres:[],city:'Mollet del Vallès',country:'ES',radius:'country'}))throw Error('save');
    const qa=(id,city,coords,date)=>({id,artist:'QA '+id,guests:['Muse'],date,city,coords,country:'ES',venue:'QA'});
    window.fbRadarListings=Array.from({length:13},(_,i)=>qa('far'+i,'Madrid',[40.42,-3.7],'2027-01-02'));
    fbRadarListings.push(qa('unknown','QA',null,'2027-01-03'),qa('near','Barcelona',[41.39,2.17],'2027-01-04'));
    concerts=[{id:'qa',title:'QA ticket',date:'2027-01-04',city:'Barcelona',artists:[],status:'ticket'}];
    goArea('home');return fbProfile()
  }""")
  card=p.locator('.fb-concert-picks');near=card.get_by_role('button',name=label)
  free=card.locator('[aria-pressed]').last
  assert card.locator('[data-event]').count()==3
  near.press('Enter')
  assert near.get_attribute('aria-pressed')=='true' and near.evaluate('b=>document.activeElement===b')
  assert card.locator('[data-event]').count()==1 and 'QA ticket' in card.inner_text()
  assert not card.locator('[aria-expanded]').is_visible()
  free.press('Space')
  assert not card.locator('[data-event]').count() and card.get_by_role('status').inner_text()
  assert p.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
  near.press('Enter')
  card.locator('[aria-expanded]').press('Enter')
  assert card.locator('[data-event]').count()==12 and card.locator('[data-event=near]').count()==0
  assert p.evaluate('fbProfile()')==before
  p.evaluate("concerts=[];renderHome()")
  assert near.get_attribute('aria-pressed')=='false' and card.locator('[aria-pressed]').count()==1
  assert not errors,errors
  print('PASS local filter before limit, ticket conflict, offline keyboard, empty reset, unchanged profile',lang,width,flush=True)
  # Real date IDs, deterministic selection. Check the fifth recommendation
  # after crossing the collapsed limit and coming back from ShowRadar.
  p.evaluate("""()=>{
    window.fbRadarListings=fbRadarDataSource.events.filter(e=>e.status==='listed'&&e.kind==='concert');
    const v=fbProfile();
    fbProfileSave(v,{...v,genres:['family:metal'],artists:[]});
    renderHome()
  }""")
  discover=card.get_by_role('button',name={'es':'Por descubrir','en':'Discover artists','fr':'À découvrir','ca':'Per descobrir'}[lang])
  profile=p.evaluate('fbProfile()')
  discover.press('Enter')
  assert discover.get_attribute('aria-pressed')=='true' and discover.evaluate('b=>document.activeElement===b')
  assert card.get_by_role('status').inner_text() and p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
  near.press('Enter')
  card.locator('[aria-expanded]').press('Enter')
  target=card.locator('[data-event]').nth(4)
  eid=target.get_attribute('data-event')
  target.evaluate("b=>b.scrollIntoView({block:'center'})")
  top=target.bounding_box()['y']
  target.press('Enter')
  dlg=p.locator('#fb-showradar dialog[open]');dlg.wait_for()
  if lang=='es':p.go_back()
  elif lang=='fr':p.keyboard.press('Escape')
  else:dlg.locator('[data-a=close]').press('Enter')
  card.wait_for(timeout=5000)
  assert near.get_attribute('aria-pressed')=='true' and card.locator('[aria-expanded]').get_attribute('aria-expanded')=='true'
  assert discover.get_attribute('aria-pressed')=='true' and p.evaluate('fbProfile()')==profile
  assert not dlg.count() and target.get_attribute('data-event')==eid
  p.wait_for_function("id=>document.activeElement?.dataset.event===id",arg=eid)
  assert abs(target.bounding_box()['y']-top)<5
  print('PASS return to filtered recommendations, position and focus',lang,width,flush=True)
  # A second date outside a named tour. Browsing does not move the original save.
  p.evaluate("goArea('concerts')")
  host=p.locator('#fb-showradar')
  host.locator('#q').fill('Dame Area')
  original='fb-e3ac3084062d3b'
  other='fb-6ecf7a4e143663'
  host.locator('#body [data-a="detail:'+original+'"]').press('Enter')
  save=dlg.locator('[data-a="save:'+original+'"]')
  save.press('Enter')
  assert save.get_attribute('aria-pressed')=='true'
  before=p.evaluate('[fbShowRadarSaved(),concerts,fbProfile()]')
  assert original in before[0] and other not in before[0]
  alternative=dlg.locator('.alternatives button')
  assert alternative.count()==1 and alternative.get_attribute('data-a')=='detail:'+other
  assert dict(es='Otras fechas',ca='Altres dates',fr='Autres dates',en='Other dates')[lang] in dlg.locator('.alternatives').inner_text()
  assert '19:30' in alternative.inner_text() and 'Sala Upload' in alternative.inner_text()
  assert dlg.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
  alternative.press('Enter')
  back=dlg.locator('[data-a=back]')
  assert back.evaluate('e=>e.getRootNode().activeElement===e')
  assert 'Caramuerto' in dlg.inner_text() and not alternative.count()
  back.press('Enter')
  assert alternative.evaluate('e=>e.getRootNode().activeElement===e')
  assert p.evaluate('[fbShowRadarSaved(),concerts,fbProfile()]')==before
  assert not errors,errors
  print('PASS offline second date and focus without moving saved plan',lang,width,flush=True)
  p.context.close()
 b.close()
