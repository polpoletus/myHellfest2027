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
 assert count()>0;print('PASS visible nearby concerts',count(),flush=True)
 click('tab:all');assert count()==987
 assert p.evaluate("""()=>{
  const dates=fbArtistDates('2027-01-01');
  const stops=['fb-f20eadbc6d155f','fb-e1da256a224f60','fb-2932e8e8ebfa41'].map(id=>fbRadarListings.find(e=>e.id===id));
  const [upload,aclam,nau]=stops;
  return stops.every((e,i)=>{
   const keys=[e.artist,...e.guests].map(n=>resolveConcertArtist(n));
   return e.city==='Barcelona'&&e.date==='2027-01-'+['08','24','28'][i]&&
    e.venue===['Sala Upload','Aclam Club','La Nau'][i]&&e.artist===['Spawn of Disgust','The Young Fresh Fellows','Minibús Intergalàctic'][i]&&
    fbRadarListings.filter(r=>r.artist===e.artist&&r.date===e.date&&r.venue===e.venue).length===1&&
    e.verifiedAt==='2027-01-01'&&!e.postponed&&e.sources.every(u=>new URL(u).protocol==='https:')&&
    new URL(e.sources[0]).hostname===['sala-upload.com','www.aclamclub.cat','lanaubarcelona.es'][i]&&
    new Set(keys).size===keys.length&&dates.filter(d=>d.e.id===e.id).map(d=>d.key).join()===keys.join()&&
    fbConcertUTC(e)===[null,'20270124T190000Z',null][i]
  })&&upload.guests.join()==='Disposal,King of Pain,Pit of Despair,Goliath'&&
   upload.agendaTime==='20:00'&&!upload.time&&!upload.doors&&aclam.doors==='19:00'&&aclam.time==='20:00'&&
   nau.doors==='20:00'&&!nau.time&&!nau.agendaTime
 }""")
 print('PASS Barcelona venue listings, published slot vs doors vs confirmed start')
 assert p.evaluate("""()=>{
  const keys=['Amorphis','Insomnium','Unto Others'].map(n=>resolveConcertArtist(n));
  const dates=fbArtistDates('2027-01-01');
  const stops=['fb-eb70a150360ff4','fb-5f6e72882cbad2','fb-d1578974942557','fb-05a35c2ff7c512']
   .map(id=>fbRadarListings.find(e=>e.id===id));
  return new Set(keys).size===3&&stops.every((e,i)=>
   e.artist==='Amorphis'&&e.tourId==='tour-amorphis'&&e.guests.join()==='Insomnium,Unto Others'&&
   e.city===['Hamburgo','Leipzig','Berlín','Barcelona'][i]&&e.date==='2027-'+['01-22','01-23','01-24','02-09'][i]&&
   e.venue===['Große Freiheit 36','Haus Auensee','Huxleys Neue Welt','Sala Apolo'][i]&&
   fbRadarListings.filter(r=>r.artist===e.artist&&r.date===e.date&&r.venue===e.venue).length===1&&
   e.verifiedAt==='2027-01-01'&&!e.postponed&&e.sources.every(u=>new URL(u).protocol==='https:')&&
   dates.filter(d=>d.e.id===e.id).map(d=>d.key).join()===keys.join()&&
   fbConcertUTC(e)===['20270122T190000Z',null,'20270124T190000Z',null][i]&&
   e.doors===['19:00',undefined,'19:00','17:30'][i]&&(i%2?!e.time&&!!e.note:e.time==='20:00'))
 }""")
 print('PASS Amorphis and both guests, four distinct stops, confirmed starts only')
 assert p.evaluate("""()=>{
  const dates=fbArtistDates('2027-01-01'),key=resolveConcertArtist('Toto');
  const stops=fbRadarDataSource.events.filter(e=>e.tourId==='tour-toto'&&e.verifiedAt==='2027-01-01');
  const [bcn,bremen,bonn,dalhalla,park]=stops;
  const other=e=>fbOtherConcerts(e,fbRadarListings,'2027-01-01',resolveConcertArtist,()=>Infinity);
  return stops.length===5&&key==='name:toto'&&stops.every((e,i)=>
   e.date==='2027-'+['06-30','07-06','07-12','08-01','08-02'][i]&&
   e.city===['Barcelona','Bremen','Bonn','Rättvik','Huskvarna'][i]&&
   e.venue===['Poble Espanyol · Plaça Major','Seebühne an der Waterfront','Kunst!Rasen','Dalhalla','Folkets Park'][i]&&
   e.time===['21:30','19:30','19:30','20:00','20:00'][i]&&
   e.status==='listed'&&!e.postponed&&
   fbConcertUTC(e)===[null,'20270706T173000Z','20270712T173000Z','20270801T180000Z','20270802T180000Z'][i]&&
   !!e.soldOut===[false,true,false,true,true][i]&&
   e.sources.every(u=>new URL(u).protocol==='https:')&&e.sources.includes('https://totoofficial.com/events/')&&
   dates.filter(d=>d.key===key&&d.e.id===e.id).length===1)&&
   dates.filter(d=>d.e.id===bcn.id&&d.key===resolveConcertArtist('Todd Rundgren')).length===1&&
   bcn.guests.join()==='Todd Rundgren'&&dalhalla.doors==='17:00'&&park.doors==='17:00'&&
   [bremen,dalhalla,park].every(e=>other(e)[0]===bonn&&!other(e).some(x=>x.soldOut))
 }""")
 print('PASS Toto, five stops, guest, local times, sold-out alternatives and venue time zones')
 assert p.evaluate("""()=>{
  const data=fbRadarDataSource,dates=fbArtistDates('2027-01-01'),key=resolveConcertArtist('Crim');
  const stops=fbRadarListings.filter(e=>e.tourId==='tour-crim-bsvc');
  const tour=fbActiveTours(dates).get(key)?.get('tour-crim-bsvc');
  const other=e=>fbOtherConcerts(e,fbRadarListings,'2027-01-01',resolveConcertArtist,()=>Infinity);
  const ed=fbRadarListings.filter(e=>e.artist==='Editors');
  const summer=ed.find(e=>e.city==='Murcia');
  return tour?.events.length===7&&stops.length===7&&data.matches.Crim===key&&
   stops.every((e,i)=>tour.events[i]===e.id&&e.date==='2027-01-'+[21,22,23,23,28,29,30][i]&&
    e.city===['Tarragona','Tarragona','Barcelona','Barcelona','Lleida','Lleida','Sarrià de Ter'][i]&&
    e.venue===['Sala Zero','Sala Zero','Sala Upload','Sala Upload','La Boîte','La Boîte','ATV'][i]&&
    !!e.soldOut===[false,true,true,true,false,true,true][i]&&
    e.verifiedAt==='2027-01-01'&&new URL(e.sources[0]).hostname==='tickets.hfmncrew.com'&&
    e.sources.every(u=>new URL(u).protocol==='https:')&&dates.filter(d=>d.key===key&&d.e.id===e.id).length===1&&
    fbConcertUTC(e)===[null,null,'20270123T163000Z','20270123T200000Z',null,null,null][i])&&
   stops[2].id==='fb-f1b561b72aaabc'&&stops[3].id==='fb-1682a80295fb46'&&
   other(stops[1])[0]===stops[0]&&other(stops[5])[0]===stops[4]&&other(stops[2]).length===3&&
   ed.length===4&&ed.filter(e=>e.soldOut&&other(e)[0]===summer).length===3&&
   !summer.tourId&&!summer.guests.length&&summer.venue==='Mamba Garden'&&summer.doors==='20:00'&&
   fbConcertUTC(summer)==='20270722T193000Z'&&dates.filter(d=>d.e===summer&&d.key===data.matches.Editors).length===1
 }""")
 print('PASS Crim 7 shows, stable two sessions, 5 sold out, Editors summer date distinct from January tour')
 assert p.evaluate("""()=>{
  const dates=fbArtistDates('2027-01-01'),data=fbRadarDataSource;
  const rows=['3c024efdb468b9','11075f5ece7ba3','e3ac3084062d3b','6ecf7a4e143663'].map(id=>fbRadarListings.find(e=>e.id==='fb-'+id));
  const picks=saved=>fbConcertPicks(rows.slice(2),{genres:[]},new Set([resolveConcertArtist('Dame Area')]),new Set(saved),[],()=>true,12,[],()=>0);
  return rows.every((e,i)=>e.city==='Barcelona'&&e.date==='2027-02-0'+(i===3?7:6)&&
   e.artist===['Niña Polaca','Diagnóstico Binario','Dame Area','Dame Area'][i]&&
   e.venue===['Razzmatazz 1','Razzmatazz 3','Sala Upload','Sala Upload'][i]&&
   e.guests.join('|')===['','','Bound by Endogamy|Iannis Anisakis','Bound by Endogamy|Caramuerto'][i]&&
   e.doors===['19:30','20:30',undefined,undefined][i]&&e.verifiedAt==='2027-01-01'&&
   fbConcertUTC(e)===['20270206T200000Z','20270206T203000Z',null,'20270207T183000Z'][i]&&
   new URL(e.sources[0]).hostname===(i<2?'www.salarazzmatazz.com':'sala-upload.com')&&
   e.sources.length>=2&&e.sources.every(u=>new URL(u).protocol==='https:')&&
   [e.artist,...e.guests].every(n=>{
    const k=resolveConcertArtist(n);
    return k===data.matches[n]&&registry.has(k)&&dates.filter(d=>d.key===k&&d.day===e.date&&d.e.city===e.city).length===1
   }))&&rows[2].soldOut&&!rows[3].soldOut&&rows[2].agendaTime==='20:30'&&
   picks([]).length===1&&picks([])[0].event===rows[3]&&picks([rows[2].id])[0].event===rows[2]
 }""")
 print('PASS Razzmatazz rooms, Upload guest change, sold-out selection, unique dates and UTC')
 assert p.evaluate("""()=>{
  const data=fbRadarDataSource,dates=fbArtistDates('2027-01-01');
  const stops=fbRadarListings.filter(e=>e.artist==='Dynamite Shakers');
  const tours=data.tours.filter(t=>t.artist==='Dynamite Shakers');
  return stops.length===7&&stops[3].id==='fb-e40ff7bff61be3'&&tours.length===1&&tours[0].events.length===7&&
   stops.every((e,i)=>e.date==='2027-01-'+[17,19,20,21,22,23,24][i]&&e.id===tours[0].events[i]&&e.tourId===tours[0].id&&
    e.venue===['Dominics Sport Bar (Hotel Poseidón Palace)','El Sol','Loco Club','Razzmatazz 3','Hell Dorado','Almacenes Kuivi','Psilocybenea'][i]&&
    e.city===['Benidorm','Madrid','Valencia','Barcelona','Vitoria-Gasteiz','Oviedo','Hondarribia'][i]&&
    e.guests.join('|')===['','','','','Kinki Boys','Dear Joanne|Pelazo',''][i]&&
    e.verifiedAt==='2027-01-01'&&e.sources.length>=2&&e.sources.every(url=>new URL(url).protocol==='https:')&&
    fbConcertUTC(e)===[null,null,'20270120T200000Z',null,'20270122T203000Z','20270123T190000Z',null][i]&&
    [e.artist,...e.guests].every(n=>{
     const k=resolveConcertArtist(n);
     return k===data.matches[n]&&registry.has(k)&&dates.filter(d=>d.key===k&&d.day===e.date&&d.e.city===e.city).length===1
    }))
 }""")
 print('PASS Dynamite Shakers, 7 stops, 3 local guests and 3 confirmed start times')
 click('genre:Electrónica')
 assert count()==1 and '1111' in host.locator('#body').inner_text()
 assert p.evaluate("""()=>{
  const days=fbArtistDates('2027-01-01'), key=resolveConcertArtist('1111');
  return key==='name:1111'&&registry.get(key)?.country==='España'&&registry.get(key)?.genre==='Electrónica'&&
   fbConcertPicks(fbRadarListings.filter(e=>e.artist==='1111'),{genres:['family:electronic']},new Set(),new Set(),[],()=>true,1,[],()=>0)[0]?.family==='family:electronic'&&
   ['The Soulbreaker Company','1111'].every((name,i)=>{
    const date=['2027-01-09','2027-01-22'][i],k=resolveConcertArtist(name);
    const hits=days.filter(d=>d.key===k&&d.day===date&&d.e.city==='Barcelona');
    const e=hits[0]?.e;
    return hits.length===1&&registry.has(k)&&e.venue==='Laut'&&e.id===['fb-0051098673a126','fb-4f7a7bb66011f6'][i]&&
     e.verifiedAt==='2027-01-01'&&e.sources[1]==='https://laut.es/concert'&&
     e.sources[0]===['https://mutick.com/e/entradas-the-soulbreaker-company-barcelona-2','https://feverup.com/m/695471'][i]&&
     e.doors===['20:00','19:00'][i]&&e.time===['20:30','20:00'][i]&&fbConcertUTC(e)===['20270109T193000Z','20270122T190000Z'][i]
   })
 }""")
 print('PASS Laut artist identity, electronic pick, unique dates and concert times distinct from doors')
 click('genre:Jazz')
 assert count()==2 and all(n in host.locator('#body').inner_text() for n in ('Moisés P. Sánchez','Irene Reig'))
 assert p.evaluate("""()=>{
  const jazz=fbRadarListings.filter(e=>e.family==='Jazz'), dates=fbArtistDates('2027-01-01');
  const picks=fbConcertPicks(jazz,{genres:['family:jazz']},new Set(),new Set(),[],()=>true,2,[],()=>0);
  return picks.length===2&&picks.every(x=>x.family==='family:jazz')&&
   resolveConcertArtist('Moisés P. Sanchez')===resolveConcertArtist('Moisés P. Sánchez')&&
   jazz.every((e,i)=>{
    const key=resolveConcertArtist(e.artist);
    return key===fbRadarDataSource.matches[e.artist]&&registry.get(key)?.genre==='Jazz'&&
     e.venue===['L’Auditori','L’Auditori · Sala 3 Tete Montoliu'][i]&&e.city==='Barcelona'&&
     e.verifiedAt==='2027-01-01'&&e.sources.length===1&&e.sources[0]==='https://entrades.auditori.cat/'+['moises_sanchez_14_01_2027','irene_reig_09_04_2027'][i]&&
     e.time==='20:00'&&!e.doors&&fbConcertUTC(e)===['20270114T190000Z','20270409T180000Z'][i]&&
     dates.filter(d=>d.key===key&&d.day===e.date&&d.e.city===e.city).length===1
   })
 }""")
 print('PASS Jazz recommendations, artist alias, venue, sources and winter/summer start times')
 click('genre:Hip Hop/Rap')
 assert count()==1 and 'Falsalarma' in host.locator('#body').inner_text()
 click('genre:')
 assert p.evaluate("""()=>{
  const days=fbArtistDates('2027-01-01');
  const maloa=fbRadarListings.filter(e=>e.venue==='Maloa Club'&&e.city==='Sabadell');
  const names=['Los Rebeldes','Pedrá','Falsalarma','O’Funk’illo','Crim','Mazoni'];
  const picks=fbConcertPicks(maloa,{genres:['family:rap']},new Set(),new Set(),[],()=>true,6,[],()=>0);
  return picks[0]?.event.artist==='Falsalarma'&&picks[0].family==='family:rap'&&maloa.length===6&&
   maloa.every((e,i)=>{
    const k=resolveConcertArtist(e.artist),hits=days.filter(d=>d.key===k&&d.day===e.date&&d.e.city===e.city);
    return e.artist===names[i]&&registry.has(k)&&hits.length===1&&hits[0].e===e&&
     e.verifiedAt==='2027-01-01'&&e.sources.length===2&&e.sources.every(u=>new URL(u).protocol==='https:')&&
     e.doors===(i===3?'20:30':'21:30')&&fbConcertUTC(e)==='2027'+['0108','0115','0122','0129','0226','0312'][i]+(i===3?'T203000Z':'T213000Z')
   })
 }""")
 print('PASS Sabadell shows, Hip Hop/Rap picks, one library entry per artist and separate doors')
 assert p.evaluate("""()=>{
  const days=fbArtistDates('2027-01-01');
  return [['Amble','10','Folk','www.livenation.es'],['Jacob Banks','16','Blues / Soul','houstonpartymusic.com']].every(([name,day,family,host])=>{
   const key=resolveConcertArtist(name),date='2027-02-'+day;
   const hits=days.filter(r=>r.day===date&&r.key===key&&r.e.city==='Barcelona');
   const e=hits[0]?.e;
   return hits.length===1&&registry.has(key)&&key===fbRadarDataSource.matches[name]&&e.artist===name&&
    e.venue==='Sala Apolo'&&e.family===family&&e.verifiedAt==='2027-01-01'&&!e.time&&!e.doors&&!fbConcertUTC(e)&&
    e.sources.every(u=>new URL(u).protocol==='https:')&&new URL(e.sources[1]).hostname===host&&
    fbRadarListings.filter(x=>x.date===date&&x.city===e.city&&x.venue===e.venue).length===1
  })
 }""")
 print('PASS Apolo folk and soul, unique date-only listings linked to Library')
 assert p.evaluate("""()=>{
  const days=fbArtistDates('2027-01-01');
  return registry.get('name:medalla')?.country==='España'&&[
    ['fb-09928880df3888','2027-01-30','Show Me the Body','Medalla','20270130T193000Z','www.letsfestival.cat,www.salamandra.cat'],
    ['fb-bde9d787c17e17','2027-02-20','She Past Away','Malefixxio','20270220T200000Z','www.salamandra.cat,mutick.com']
  ].every(([id,date,head,guest,utc,hosts])=>{
   const hits=fbRadarDataSource.events.filter(e=>e.venue==='Salamandra'&&e.date===date&&e.status==='listed');
   const e=hits[0];
   return hits.length===1&&e.id===id&&e.city==='L’Hospitalet de Llobregat'&&e.kind==='concert'&&
    e.doors==='20:00'&&fbConcertUTC(e)===utc&&e.verifiedAt==='2027-01-01'&&
    e.sources.every(u=>new URL(u).protocol==='https:')&&e.sources.map(u=>new URL(u).hostname).join()===hosts&&
    e.artist===head&&e.guests.length===1&&e.guests[0]===guest&&[head,guest].every(name=>{
     const key=resolveConcertArtist(name),rows=days.filter(r=>r.day===date&&r.key===key&&r.e.city===e.city);
     return registry.has(key)&&rows.length===1&&rows[0].e===e
    })
  })
 }""")
 print('PASS Salamandra concert dates and guest discovery, doors distinct from start')
 assert p.evaluate("""()=>{
  const data=fbRadarDataSource,dates=fbArtistDates('2027-01-01');
  const stops=fbRadarListings.filter(e=>resolveConcertArtist(e.artist)==='name:aiko el grupo');
  const tour=data.tours.find(t=>t.id==='tour-aikoelgrupo');
  const valid=e=>e.verifiedAt==='2027-01-01'&&e.sources.every(s=>new URL(s).protocol==='https:')&&
   [e.artist,...e.guests].every(n=>{
    const key=resolveConcertArtist(n);
    return registry.has(key)&&dates.filter(x=>x.key===key&&x.day===e.date&&x.e.city===e.city).length===1
   });
  const fito=fbRadarListings.filter(e=>e.artist==='Fito & Fitipaldis'&&e.city==='Barcelona');
  const lag=fbRadarListings.find(e=>e.id==='fb-42b7195f998223');
  return stops.length===4&&!tour.named&&tour.events.length===4&&stops.every((e,i)=>
   valid(e)&&e.tourId===tour.id&&e.id===tour.events[i]&&data.tours.filter(t=>t.events.includes(e.id)).length===1&&
   e.city===['Valencia','Reus','Barcelona','Madrid'][i]&&e.date==='2027-'+['01-16','02-12','02-13','02-18'][i]&&
   e.venue===['Sala Moon','Lo Submarino','Paral·lel 62','La Riviera'][i]&&
   fbConcertUTC(e)===['20270116T194500Z',null,'20270213T193000Z',null][i]&&
   e.doors===(i%2===0?'20:00':undefined)&&e.sources.some(s=>new URL(s).hostname==='primaveralabels.com'))&&
   stops[2].id==='fb-fd0734b355fa65'&&stops[2].guests.join()==='Tetas Frías,Baby Jane'&&
   fito.length===2&&fito.every((e,i)=>valid(e)&&e.venue==='Gran Teatre del Liceu'&&fbConcertUTC(e)==='202702'+(11+i)+'T193000Z')&&
   valid(lag)&&lag.date==='2027-02-21'&&!fbConcertUTC(lag)&&!lag.time&&!lag.doors
 }""")
 print('PASS Aiko linked dates and guests, both Liceu performances, no invented Lagwagon time')
 # The edition date is never substituted for an undocumented source check.
 assert host.locator('.foot time').get_attribute('datetime')==p.evaluate('fbRadarDataSource.asOf')
 click('about')
 assert 'apertura de puertas no se usa como inicio' in host.locator('dialog[open]').inner_text()
 click('close')
 unverified=p.evaluate("fbRadarListings.find(e=>!e.verifiedAt).id")
 for uid,stamp in [('fb-fd0734b355fa65','2027-01-01'),('fb-26ea99309083be','2026-12-31'),(unverified,None)]:
  host.evaluate('(el,id)=>el.openEvent(id)',uid)
  times=host.locator('dialog[open] time')
  assert times.count()==int(bool(stamp))
  if stamp:assert times.get_attribute('datetime')==stamp
  click('close')
 print('PASS dated sources only on checked listings, separate base date and calendar guidance')
 click('genre:Blues / Soul')
 assert count()==2 and all(name in host.locator('#body').inner_text() for name in ('The Cinelli Brothers','Jacob Banks'))
 assert p.evaluate("""()=>{
  const key='name:the cinelli brothers',dates=fbArtistDates('2027-01-01').filter(d=>d.key===key),e=dates[0].e;
  return dates.length===1&&resolveConcertArtist('Cinelli Brothers')===key&&fbRadarDataSource.matches[e.artist]===key&&
   registry.get(key)?.country==='Reino Unido'&&registry.get(key).name===e.artist&&
   e.id==='fb-b63b0c8e37f0ad'&&e.date==='2027-03-06'&&e.city==='Salt'&&e.venue==='La Mirona'&&
   !e.guests.length&&e.doors==='20:30'&&e.time==='21:00'&&fbConcertUTC(e)==='20270306T200000Z'&&
   e.verifiedAt==='2027-01-01'&&e.sources.every(u=>new URL(u).protocol==='https:')&&
   e.sources.map(u=>new URL(u).hostname).join()=== 'lamirona.cat,blackmusicfestival.com'
 }""")
 print('PASS The Cinelli Brothers, Salt, separate doors and local start, alias and sources')
 click('genre:');host.locator('#scope').select_option('city');assert count()==231
 assert p.evaluate("""()=>{
  const days=fbArtistDates('2027-01-01');
  return [
   ['fb-632f8e30a4c4c7','name:larkin poe','Barcelona','Paral·lel 62','19:00','20270507T183000Z','paral-lel62.cat'],
   ['fb-cc70df68500f06','name:larkin poe','Girona','Auditori de Girona',undefined,'20270508T180000Z','blackmusicfestival.com,auditoridegirona.koobin.cat'],
   ['fb-de611fc6a8cbde','name:rod stewart','Tarragona','TarracoArena','19:30','20270708T190000Z','www.tarracoarena.com,tickets.tarracoarena.com']
  ].every(([id,key,city,venue,doors,utc,hosts])=>{
   const e=fbRadarListings.find(x=>x.id===id);
   return e&&e.city===city&&e.venue===venue&&e.doors===doors&&fbConcertUTC(e)===utc&&
    e.verifiedAt==='2027-01-01'&&e.sources.every(u=>new URL(u).protocol==='https:')&&
    e.sources.map(u=>new URL(u).hostname).join()===hosts&&registry.get(key)?.name===e.artist&&
    days.filter(x=>x.key===key&&x.day===e.date&&x.e.city===city).length===1&&
    resolveConcertArtist(e.artist)===key&&(!key.endsWith("poe")||e.tourId==="tour-larkinpoe")
  })
 }""")
 print('PASS Larkin Poe and Rod Stewart, original IDs, unique days, doors and summer times')
 assert p.evaluate("""()=>{
  const days=fbArtistDates('2027-01-01');
  return registry.get('name:axolotes mexicanos')?.country==='España'&&
   artistProfiles73['name:fuji?'].artistReference==='https://www.vidafestival.com/en/artist/fuji/'&&[
    ['fb-267632c4ac123a','20270116T203000Z','name:axolotes mexicanos',null,'lanaubarcelona.es,elefant.com'],
    ['fb-77306c6cae6fda','20270121T183000Z','name:chinese american bear','name:fuji?','www.vidafestival.com,www.ticketmaster.es'],
    ['fb-ae60c3ae0e5d45','20270218T183000Z','name:axolotes mexicanos','name:balma','www.vidafestival.com,elefant.com,www.ticketmaster.es']
   ].every(([id,utc,key,guest,hosts])=>{
    const e=fbRadarListings.find(x=>x.id===id);
    return e&&e.city==='Barcelona'&&e.verifiedAt==='2027-01-01'&&fbConcertUTC(e)===utc&&
     e.venue===(guest?'Antigua Fábrica Estrella Damm':'La Nau')&&e.doors===(guest?'19:00':'21:00')&&
     e.sources.every(u=>new URL(u).protocol==='https:')&&e.sources.map(u=>new URL(u).hostname).join()===hosts&&
     resolveConcertArtist(e.artist)===key&&e.guests.length===Number(!!guest)&&
     (!guest||(e.mainTime==='20:30'&&resolveConcertArtist(e.guests[0])===guest))&&
     [key,guest].filter(Boolean).every(k=>registry.has(k)&&days.filter(x=>x.key===k&&x.day===e.date&&x.e?.city===e.city&&x.e.venue===e.venue).length===1)
   })
 }""")
 assert p.evaluate("""()=>{
  const days=fbArtistDates('2027-01-01');
  return [
   ['3fdd086dde594f','01-24','Spheres|Exessus|Matten','tour-spheres','sala-upload.com|entradium.com'],
   ['9d269326fbc3d1','01-28','Prince Daddy & The Hyena|Yawners',undefined,'sala-upload.com|www.ticketmaster.es'],
   ['53128488d411bb','02-23','Samiam|Fragile','tour-samiam','www.hfmncrew.cat|tickets.hfmncrew.com']
  ].every(([id,date,bill,tour,hosts])=>{
   const e=fbRadarListings.find(x=>x.id==='fb-'+id);
   if(!e||e.city!=='Barcelona'||e.date!=='2027-'+date||e.venue!=='Sala Upload'||e.tourId!==tour)return false;
   const names=[e.artist,...e.guests],keys=names.map(resolveConcertArtist);
   return !e.time&&!e.doors&&!fbConcertUTC(e)&&e.verifiedAt==='2027-01-01'&&
    (date==='01-24'?e.agendaTime==='19:00':!e.agendaTime)&&
    (date!=='01-28'||(e.note.includes('20:00')&&e.note.includes('21:00')))&&
    names.join('|')===bill&&new Set(keys).size===names.length&&
    e.sources.every(u=>new URL(u).protocol==='https:')&&e.sources.map(u=>new URL(u).hostname).join('|')===hosts&&
    keys.every(k=>days.filter(d=>d.key===k&&d.day===e.date&&d.e.venue===e.venue&&d.e.city===e.city).length===1)
  })
 }""")
 print('PASS Upload billing and tour identity, no unconfirmed start in calendar')
 print('PASS Vida and La Nau billing, artist identity, schedules and links')
 assert p.evaluate("""()=>{
  const days=fbArtistDates('2027-01-01');
  return [
   ['389dffb50e0200','08','La Nau','EZEZEZ','21:30',null,'lanaubarcelona.es'],
   ['1a0903e74929f3','14','Sala Upload','Guadalupe Plata','20:30',null,'sala-upload.com'],
   ['c50379d1fbd271','15','La Nau','Astray Valley,Heleven,Kubika','19:30',null,'lanaubarcelona.es'],
   ['f1ac9949e03f52','16','Sala Upload','Trobar de Morte',undefined,null,'sala-upload.com'],
   ['e5ed6aeb7916bf','22','Sala Apolo','Mujeres','19:00','20270122T193000Z','www.cruillaconcerts.cat'],
   ['ddd4478018e42f','23','Almo2bar','La Cifra Negra,Barrena',undefined,'20270123T193000Z','grupalmodobar.com']
  ].every(([id,day,venue,bill,doors,utc,host])=>{
   const e=fbRadarListings.find(x=>x.id==='fb-'+id);
   if(!e||e.city!=='Barcelona'||e.date!=='2027-01-'+day||e.venue!==venue||e.verifiedAt!=='2027-01-01')return false;
   const keys=[e.artist,...e.guests].map(resolveConcertArtist);
   return [e.artist,...e.guests].join()===bill&&e.doors===doors&&fbConcertUTC(e)===utc&&!!e.time===!!utc&&
    new URL(e.sources[0]).hostname===host&&e.sources.every(u=>new URL(u).protocol==='https:')&&
    keys.every(k=>registry.has(k)&&days.filter(d=>d.key===k&&d.day===e.date&&d.e?.city===e.city&&d.e.venue===venue).length===1)
  })
 }""")
 print('PASS six January Barcelona bills, guests, unique library links, doors versus actual starts')
 assert p.evaluate("""()=>{
  const t=fbRadarDataSource.tours.find(t=>t.id==='tour-muse'),days=fbArtistDates('2027-01-01');
  const key=resolveConcertArtist('Marmozets'),links=days.filter(d=>d.key===key);
  return t.named&&t.title==='The Wow! Signal Europa Tour'&&links.length===4&&
   key==='name:marmozets'&&resolveConcertArtist('The Marmozets')===key&&
   registry.get(key)?.country==='Reino Unido'&&fbActiveTours(days).get(key)?.get(t.id)===t&&
   t.events.join()==='fb-5898b3ccbe3d75,fb-ab64b3216dd448,fb-8168efdaaf0e44,fb-edf45d096afebe'&&
   links.every(({e,day},i)=>e.id===t.events[i]&&e.artist==='Muse'&&e.tour===t.title&&e.guests.join()==='Marmozets'&&
    e.date===day&&day==='2027-01-'+[19,20,23,24][i]&&e.city===(i<2?'Madrid':'Valencia')&&
    e.venue===(i<2?'Movistar Arena':'Roig Arena')&&e.verifiedAt==='2027-01-01'&&
    !e.time&&!e.mainTime&&!e.doors&&!fbConcertUTC(e)&&e.note.includes('20:30')&&e.note.includes('21:00')&&
    e.sources.every(u=>new URL(u).protocol==='https:')&&new URL(e.sources[0]).hostname===(i<2?'www.movistararena.es':'entradas.roigarena.com')&&
    days.filter(d=>d.e===e).map(d=>d.key).join()==='name:muse,name:marmozets')
 }""")
 print('PASS Muse and Marmozets, four distinct dates, one guest profile and no speculative start')
 click('genre:Folk')
 assert count()==2 and all(name in host.locator('#body').inner_text() for name in ('Rodrigo Cuevas','Amble'))
 assert p.evaluate("""()=>{
  const key='name:rodrigo cuevas',shows=fbRadarListings.filter(e=>resolveConcertArtist(e.artist)===key);
  const e=shows[0];
  return shows.length===1&&fbRadarDataSource.matches[e.artist]===key&&registry.get(key)?.name===e.artist&&
   e.date==='2027-07-01'&&e.city==='Barcelona'&&e.venue==='Poble Espanyol · Plaça Major'&&
   !e.guests.length&&!e.doors&&e.time==='21:30'&&fbConcertUTC(e)==='20270701T193000Z'&&
   e.verifiedAt==='2026-12-31'&&e.sources.length===3&&e.sources.every(u=>new URL(u).protocol==='https:')&&
   e.sources.map(u=>new URL(u).hostname).join()=== 'www.theproject.es,poble-espanyol.com,barts.cat'&&
   fbArtistDates(e.date).filter(x=>x.e===e&&x.key===key&&x.day===e.date).length===1
 }""")
 print('PASS Folk filter, Rodrigo Cuevas existing artist, unique Barcelona date and summer time')
 click('genre:Pop')
 assert count()==6 and all(name in host.locator('#body').inner_text() for name in ('Angèle','Olivia Bay'))
 assert p.evaluate("""()=>{
  const key='name:olivia bay',dates=fbArtistDates('2027-01-01').filter(d=>d.key===key),e=dates[0].e;
  const [puno,mala]=['fb-2898abdbc341c0','fb-7cce3e2ab103d8'].map(id=>fbRadarDataSource.events.find(r=>r.id===id));
  return dates.length===1&&resolveConcertArtist('Olivia Bay')===key&&fbRadarDataSource.matches[e.artist]===key&&
   registry.get(key)?.country==='España'&&registry.get(key).name===e.artist&&
   e.id==='fb-d84f58b5220fd7'&&e.date==='2027-02-04'&&e.city==='Barcelona'&&e.venue==='La (2) de Apolo'&&
   !e.guests.length&&e.doors==='19:00'&&e.time==='20:00'&&fbConcertUTC(e)==='20270204T190000Z'&&
   puno.date==='2027-02-18'&&puno.agendaTime==='20:30'&&mala.date==='2027-02-19'&&!mala.note.includes('21:00')&&
   [puno,mala].every(r=>!r.doors&&!r.time&&!fbConcertUTC(r))&&
   [e,puno,mala].every(r=>r.verifiedAt==='2027-01-01'&&r.sources.length&&r.sources.every(u=>
    new URL(u).protocol==='https:'&&['www.sala-apolo.com','sala-apolo.com','empremtes.com'].includes(new URL(u).hostname)));
 }""")
 assert p.evaluate("""()=>{
  const data=fbRadarDataSource,dates=fbArtistDates('2026-12-31');
  const stops=fbRadarListings.filter(e=>['name:tini','name:aespa'].includes(resolveConcertArtist(e.artist)));
  const tour=data.tours.find(t=>t.id==='tour-tini-futttura-2027');
  return stops.length===9&&tour.events.length===8&&new Set(data.events.map(e=>e.id)).size===data.events.length&&
   stops.every((e,i)=>{
    const day=[19,20,22,23,24,26,27,28,31][i],k=resolveConcertArtist(e.artist);
    const [city,venue,domain]=day<=20?['Valencia','Roig Arena','www.roigarena.com']:
     day>=26&&day<=28?['Madrid','Movistar Arena','www.movistararena.es']:['Barcelona','Palau Sant Jordi','palausantjordi.barcelona'];
    return e.date==='2027-01-'+day&&e.city===city&&e.venue===venue&&e.guests.length===0&&
     e.time==='20:00'&&e.doors===(city==='Madrid'?'18:30':undefined)&&fbConcertUTC(e)==='202701'+day+'T190000Z'&&
     e.sources.length===2&&new URL(e.sources[0]).hostname===domain&&e.sources.every(u=>new URL(u).protocol==='https:')&&
     data.matches[e.artist]===k&&registry.get(k)?.country===(day===31?'Corea del Sur':'Argentina')&&
     dates.filter(x=>x.key===k&&x.day===e.date&&x.e===e).length===1&&
     (day===31?!e.tourId:e.tourId===tour.id&&tour.events[i]===e.id)
   })
 }""")
 print('PASS Tini eight Spanish shows and aespa Barcelona, four new pop dates in the city')
 host.locator('#q').fill('Angele')
 assert count()==1
 assert p.evaluate("()=>{const events=fbRadarListings.filter(e=>resolveConcertArtist(e.artist)==='name:angèle'&&e.date==='2027-04-28');\n return registry.has('name:angèle')&&events.length===1&&events[0].venue==='Sant Jordi Club'&&events[0].time==='21:00'&&!events[0].guests.length&&events[0].sources.length===2}")
 host.locator('#q').fill('');click('genre:Metal');assert count()==66;host.locator('#scope').select_option('prov');assert count()==86;print('PASS 987 global, 231 Barcelona, 66 Barcelona metal, 86 provincial metal',flush=True)
 click('tab:tour');assert count()==94;click('more')
 assert p.evaluate("""()=>{
  const data=fbRadarDataSource, shows=[
   ['Dead Poet Society','2027-01-23','Madrid','Sala Wagon','20:30','www.livenation.es'],
   ['Dead Poet Society','2027-01-24','Barcelona','Razzmatazz 2','20:30','www.salarazzmatazz.com'],
   ['The Warning','2027-03-09','Madrid','Palacio Vistalegre',null,'www.palaciovistalegre.com'],
   ['The Warning','2027-03-10','Barcelona','Sant Jordi Club','20:30','palausantjordi.barcelona']
  ];
  return shows.every(([artist,date,city,venue,time,domain])=>{
   const hits=fbRadarListings.filter(e=>e.date===date&&e.city===city&&resolveConcertArtist(e.artist)===resolveConcertArtist(artist));
   const e=hits[0];
   return hits.length===1 && registry.has(resolveConcertArtist(artist)) && e.venue===venue && (e.time||null)===time
    && new URL(e.sources[0]).hostname===domain && new Set(e.sources).size===e.sources.length
    && data.tours.filter(t=>t.events.includes(e.id)).length===1
  })
 }""")
 print('PASS official Spain dates and times, unique links and tours, pending Madrid time preserved',flush=True)
 assert p.evaluate("""()=>{
  const d=fbRadarDataSource, shows=d.events.filter(e=>e.city==="Badalona"&&e.venue==="Dos Rombos"&&e.date<="2027-01-23"&&(e.end||e.date)>="2027-01-22");
  const e=shows[0];
  return shows.length===1 && e.id==="fb-070686a3be950b" && e.kind==="festival" && e.status==="listed"
   && e.date==="2027-01-22" && e.end==="2027-01-23" && !e.time && e.doors==="19:30"
   && e.sources.map(s=>new URL(s).hostname).join(",")==="cataloniaextreme.com,dosrombos.club"
   && e.guests.length===9 && new Set(e.guests.map(resolveConcertArtist)).size===9
   && e.guests.every(n=>{
    const k=resolveConcertArtist(n),a=registry.get(k);
    return d.matches[n]===k && a?.name===n && !!a.country && !!a.genre
   }) && !e.guests.some(n=>["Between The Frost","Leviathan A.C."].includes(n))
 }""")
 host.evaluate('el=>el.openEvent("fb-070686a3be950b")')
 detail=host.locator('dialog[open]')
 assert detail.locator('[data-a^="artist:"]').count()==9
 assert all(x in detail.inner_text() for x in ["Sætaier","Pthumulhu","19:30","45,36","pendiente de contraste"])
 click('close')
 print('PASS Badalona one festival, nine unique library links, conflicting credit withheld',flush=True)
 assert p.evaluate("""()=>{
  const rows=fbRadarDataSource.events.filter(e=>e.date==='2027-01-08'&&e.city==='Barcelona'&&e.venue==='Sala Apolo');
  const e=rows[0],keys=[e.artist,...e.guests].map(resolveConcertArtist);
  return rows.length===1&&fbRadarListings.includes(e)&&e.id==='fb-26ea99309083be'
   &&e.verifiedAt==='2026-12-31'&&fbArtistDates(e.date).filter(x=>x.e===e).map(x=>x.key).join()===keys.join()
   &&e.guests.join()==='BAGDAD!'&&keys.join()==='name:los enemigos,name:bagdad!'
   &&keys.every(k=>registry.get(k)?.genre&&registry.get(k)?.country==='España')
   &&e.sources.map(u=>new URL(u).hostname).join()==='www.sala-apolo.com,festival-millenni.com'
   &&[e.doors,e.time,e.mainTime].join()==='19:30,20:00,21:00'
 }""")
 host.evaluate('el=>el.openEvent("fb-26ea99309083be")')
 assert detail.locator('[data-a^="artist:"]').count()==2
 assert all(x in detail.inner_text() for x in ('BAGDAD!', '19:30', '20:00', '21:00'))
 with p.expect_download() as job:click('ics:fb-26ea99309083be')
 ics=job.value.path().read_text().replace('\n ','')
 assert 'DTSTART:20270108T190000Z' in ics and 'STATUS:TENTATIVE' in ics and 'TRANSP:TRANSPARENT' in ics
 assert ics.count('BEGIN:VEVENT')==1 and all(v in ics for v in ('20270108','BAGDAD!','Los Enemigos','Principal 21:00','Sala Apolo'))
 assert detail.locator('[data-a="draft:fb-26ea99309083be"]').is_visible()
 click('close')
 assert p.evaluate("""()=>{
  const stops=fbRadarListings.filter(e=>e.tourId==='tour-udo');
  const tour=fbRadarDataSource.tours.find(t=>t.id==='tour-udo');
  const dates=fbArtistDates('2026-12-31');
  return tour.named&&tour.title==='Triple Anniversary Tour 2027'&&stops.length===4
   &&tour.events.join()===stops.map(e=>e.id).join()&&stops.every((e,i)=>
    e.city===['Barcelona','Madrid','Villava','Sevilla'][i]&&e.date==='2027-01-'+[23,24,25,27][i]
    &&e.venue===['Sala Apolo','Revi Live','Totem','Custom'][i]&&e.doors==='19:00'&&!e.time&&!e.mainTime
    &&e.tour===tour.title&&e.guests.join()==='Striker'&&new URL(e.sources[0]).hostname==='www.madnesslive.es'
    &&e.sources[1]==='https://www.udo-online.com/tourdates.html'
    &&dates.filter(d=>d.e===e).map(d=>d.key).join()==='name:u.d.o.,name:striker')
 }""")
 click('tour:tour-udo')
 assert host.locator('#tourDates .event').count()==4
 click('close')
 print('PASS U.D.O. and Striker, four Spanish shows, doors only')
 assert p.evaluate("""()=>{
  const dates=fbArtistDates('2026-12-31');
  return [['09','Bulsara'],['16','Dulce Castigo'],['22','Arpaviejas','Parabellum']].every(([day,...names])=>{
   const hits=fbRadarListings.filter(e=>e.venue==='Salamandra'&&e.city==='L’Hospitalet de Llobregat'&&e.date==='2027-01-'+day);
   const e=hits[0],credits=dates.filter(x=>x.e===e).map(x=>x.key);
   return hits.length===1&&[e.artist,...e.guests].join()===names.join()&&e.doors==='20:00'&&
    (day==='22'?!e.time&&!fbConcertUTC(e)&&e.note.includes('pendiente')&&new URL(e.sources[1]).hostname==='entradas.purgatorioproducciones.com':
      e.time==='21:00'&&fbConcertUTC(e)==='202701'+day+'T200000Z')&&
    new URL(e.sources[0]).hostname==='www.salamandra.cat'&&e.sources.every(u=>new URL(u).protocol==='https:')&&
    credits.length===names.length&&names.every(n=>{
     const k=resolveConcertArtist(n);
     return credits.includes(k)&&fbRadarDataSource.matches[n]===k&&registry.get(k)?.country==='España'
    })
  })
 }""")
 print('PASS Salamandra, two tribute acts, shared punk bill and disputed start')
 assert p.evaluate("""()=>{
  const dates=fbArtistDates('2026-12-31');
  return [
   ['Derivas','08','Razzmatazz 2','20:30',1],
   ['Los Zigarros','09','Razzmatazz 1','21:00',1],
   ['Alison Darwin','15','Razzmatazz 3','20:30',2],
   ['Mikel Erentxun','15','Gran Teatre del Liceu','20:30',1]
  ].every(([name,day,venue,start,count])=>{
   const hits=fbRadarListings.filter(e=>e.city==='Barcelona'&&e.date==='2027-01-'+day&&e.venue===venue);
   const e=hits[0],razz=venue.startsWith('Razz');
   return hits.length===1&&e.artist===name&&e.time===start&&(razz?e.doors==='19:30':!e.doors&&e.note.includes('Duncan Dhu'))
    &&new URL(e.sources[0]).hostname===(razz?'www.salarazzmatazz.com':'www.liceubarcelona.cat')
    &&e.guests.join()===(count===2?'Linze':'')&&dates.filter(x=>x.e===e).length===count
    &&[e.artist,...e.guests].every(n=>registry.has(resolveConcertArtist(n))&&fbRadarDataSource.matches[n]===resolveConcertArtist(n))
  })
 }""")
 print('PASS three Razzmatazz rooms and Liceu, preserved IDs and distinct credits')
 print('PASS Apolo concert retains ID, links both acts and exports one calendar entry')
 assert p.evaluate("""()=>{
  const matches=fbRadarDataSource.events.filter(e=>e.artist==='Esmorga Fest 2027');
  const e=matches[0],credits=e.guests.map(resolveConcertArtist);
  const links=fbArtistDates('2027-02-12').filter(x=>x.e===e);
  return matches.length===1&&e.city==='Sarria'&&e.kind==='festival'&&!e.venue&&!e.time&&
   e.date==='2027-02-12'&&e.end==='2027-02-13'&&e.guests.length===13&&new Set(credits).size===13&&
   credits.every((k,i)=>registry.has(k)&&fbRadarDataSource.matches[e.guests[i]]===k)&&
   links.length===1&&links[0].key==='name:mono'&&links[0].day===e.date&&
   !fbArtistDates('2027-02-13').some(x=>x.e===e)&&!fbRadarListings.includes(e)&&
   e.sources.every(url=>new URL(url).protocol==='https:')
 }""")
 host.evaluate('el=>el.openEvent("fb-ac8f2ce519f6f0")')
 assert detail.locator('[data-a^="artist:"]').count()==13
 assert all(x in detail.inner_text() for x in ('Sarria','Menina','Pálida + Sabela Guevara')) and 'Por verificar' in detail.inner_text()
 assert not detail.locator('a[href*="google.com/maps"]').count()
 click('close')
 print('PASS Esmorga Fest, 13 linked credits and one debut pending identification, one verified artist day, no guessed venue')
 assert p.evaluate("""()=>{
  const stops=fbRadarListings.filter(e=>e.tourId==="tour-editors");
  const guest=registry.get(resolveConcertArtist('Big Sleep'));
  const gigs=fbRadarListings.filter(e=>e.city==="Barcelona"&&e.artist==="Cala Vento"&&e.date.startsWith("2027-01"));
  return guest.country==="Irlanda"&&guest.genre&&stops.length===3&&stops.every((e,i)=>
   e.date==="2027-01-"+(29+i)&&e.city===["Madrid","Valencia","Barcelona"][i]&&e.time==="20:00"&&e.doors==="19:00"&&
   e.guests.join()==="Big Sleep"&&e.price.includes("agotadas")&&new URL(e.sources[1]).hostname==="feverup.com"
   &&fbRadarDataSource.tours.filter(t=>t.events.includes(e.id)).length===1)
   &&stops[2].id==="fb-9043c93365d6fb"&&gigs.length===4&&gigs.every(e=>e.doors==="20:00"&&!e.time)
 }""")
 click('tour:tour-editors');assert host.locator('#tourDates .event').count()==3;click('close')
 print('PASS Editors and Big Sleep, preserved Barcelona ID, four distinct La Nau door times',flush=True)
 assert p.evaluate("""()=>{
  const stops=fbRadarListings.filter(e=>e.tourId==='tour-mono'),tour=fbRadarDataSource.tours.find(t=>t.id==='tour-mono');
  const chat=fbRadarListings.filter(e=>e.artist==='Chat Pile'&&e.date==='2027-02-16'&&e.city==='Barcelona');
  return stops.length===4&&tour.events.length===4&&stops.every((e,i)=>
   resolveConcertArtist(e.artist)==='name:mono'&&e.id===tour.events[i]&&e.date==='2027-02-'+['06','07','08','13'][i]
   &&e.city===['Barcelona','Valencia','Madrid','San Sebastián'][i]&&e.doors===['19:00','20:00','19:30','20:00'][i]
   &&e.time===['20:15',undefined,'20:45','20:30'][i]&&e.sources.every(x=>new URL(x).protocol==='https:'))
   &&stops[0].id==='fb-64d3eb06990696'&&chat.length===1&&chat[0].doors==='19:30'&&chat[0].time==='20:00'
 }""")
 print('PASS MONO four dates, unresolved Valencia time, Chat Pile doors and start')
 click('tour:tour-ironmaiden')
 assert host.locator('#tourDates .event').count()==16
 assert 'Más cerca de' not in host.locator('dialog .details').inner_text()
 host.locator('#tourCountry').select_option('CA')
 assert host.locator('#tourDates .event').count()==1 and 'Vancouver' in host.locator('#tourDates').inner_text()
 click('close')
 assert p.evaluate("""()=>{
  const data=fbRadarDataSource,tour=data.tours.find(t=>t.id==='tour-ironmaiden');
  const stops=tour.events.map(id=>data.events.find(e=>e.id===id));
  return new Set(tour.events).size===16&&stops.every(e=>e.artist==='Iron Maiden'&&e.coords.length===2&&e.coords.every(Number.isFinite)&&e.tourId===tour.id&&e.sources[0].startsWith('https://www.ironmaiden.com/'))
   &&stops.filter(e=>e.kind==='concert'&&e.guests.join('|')==='Bullet For My Valentine|The Raven Age').length===14
   &&stops.filter(e=>e.kind==='festival'&&!e.guests.length).length===2
 }""")
 print('PASS Iron Maiden 14 concerts with both guests, 2 separate festival appearances, Canada filter',flush=True)
 for artist,sp in [('oasis',2),('u2',5),('marillion',2),('manowar',3),('stratovarius',5),('master',8)]:
  click('tour:tour-'+artist);host.locator('#tourCountry').select_option('ES');assert host.locator('#tourDates .event').count()==sp;click('close')
 print('PASS 94 upcoming itineraries and six country-filtered tours',flush=True)
 click('tab:all');host.locator('#scope').select_option('prov');host.locator('#q').fill('Manowar');host.locator('.event .fav').first.click();host.locator('.event .line').first.click();host.locator('dialog [data-a^=draft]').click(); f=p.locator('#concert-page form');assert f.locator('input[type=date]').input_value()=='2027-03-20';assert 'Manowar' in f.locator('input').first.input_value();f.locator('button').first.click();host.wait_for();assert p.evaluate("concerts.filter(c=>c.id.startsWith('showradar-')&&c.title==='Manowar').length")==1
 p.get_by_text('Mis conciertos',exact=True).first.click();assert not host.is_visible();assert p.get_by_role('heading',name='Manowar',exact=True).is_visible();p.get_by_text('Volver a ShowRadar',exact=True).first.click();assert host.is_visible();click('tab:all');host.locator('#scope').select_option('prov');host.locator('#q').fill('Manowar');host.locator('.event .line').first.click();host.locator('dialog [data-a^=draft]').click();f.locator('button').first.click();host.wait_for();assert p.evaluate("concerts.filter(c=>c.id.startsWith('showradar-')&&c.title==='Manowar').length")==1
 print('PASS personal concert preserved; save twice without duplicate',flush=True)
 for width in [320,390,800,1280]:
  p.set_viewport_size({'width':width,'height':850});assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
 print('PASS 4 viewport widths',flush=True)
 p.context.set_offline(True);click('tab:all');assert count()==987;click('tab:tour');assert count()==94;assert not errors,errors;print('PASS catalogue and tours work offline in an already opened authenticated session',flush=True);b.close()
