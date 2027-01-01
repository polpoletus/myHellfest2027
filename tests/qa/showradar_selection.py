"""ShowRadar saved selection: real browser journal, synthetic identities/RPC, no external traffic."""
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
 ctx=b.new_context(viewport={'width':390,'height':845},timezone_id='Europe/Madrid',locale='es-ES')
 ctx.route('**/*',intercept)
 def login(p):
  p.clock.set_fixed_time('2026-12-29T07:00:00Z');p.set_default_timeout(12000);p.on('pageerror',lambda e:errors.append(str(e)))
  p.goto(base,wait_until='domcontentloaded');p.locator('fb-account form button').wait_for()
  p.get_by_placeholder('Correo de FestiBolt').fill('qa@example.invalid');p.locator('fb-account input[type=password]').fill('synthetic');p.locator('fb-account form button').click();p.locator('fb-account span').filter(has_text='Perfil local').wait_for()
  if p.locator('dialog[open]').count():p.keyboard.press('Escape')
  return radar(p)
 def radar(p):
  p.evaluate("goArea('concerts')")
  h=p.locator('#fb-showradar');h.wait_for()
  return h
 def click(h,a):h.locator('[data-a="'+a+'"]').first.click()
 def event(h,q):
  click(h,'tab:all');h.locator('#scope').select_option('city');h.locator('#q').fill(q)
  return h.locator('.event').first
 def saved_count(h):
  click(h,'tab:saved')
  return int(h.locator('#body .meta strong').first.inner_text().split()[0])
 p=ctx.new_page();h=login(p)
 # An open editor must compare the original ticket, not just its shared draft.
 other=ctx.new_page();login(other)
 ctx.set_offline(True)
 p.set_viewport_size(dict(width=320,height=810))
 assert p.evaluate("""()=>putConcert({id:'qa-form',title:'Private',status:'planned',date:'2027-01-21',
  venue:'Test',city:'Barcelona',artists:['name:muse'],rating:null,notes:'Base'})""")
 def open_form():
  p.evaluate("renderConcerts(concerts.find(c=>c.id==='qa-form'))")
  return p.locator('form.concert-form')
 def saved():
  return p.evaluate("fbFreshLocal(concertKey,[]).find(c=>c.id==='qa-form')")
 def remote(status,note):
  assert other.evaluate("""([status,notes])=>{
   concerts=readLocal(concertKey,[]);
   return putConcert({...concerts.find(c=>c.id==='qa-form'),status,notes})
  }""",[status,note])
 form=open_form()
 form.locator('textarea').fill('Local note')
 remote('ticket','Remote note')
 form.locator('[type=submit]').click()
 assert saved()['notes']=='Remote note','editing an older form silently replaced the newer note'
 assert form.locator('textarea').input_value()=='Local note'
 assert p.evaluate("fbFreshLocal(key,state).fbConcertDrafts['qa-form'].notes")== 'Local note'
 review=form.locator('.concert-review[role=alert]')
 assert review.is_visible() and review.evaluate('e=>document.activeElement===e')
 assert all(t in review.inner_text() for t in ['Remote note','Local note'])
 # Reopening an offline draft keeps its original comparison.
 p.evaluate("concerts=readLocal(concertKey,[]);renderConcerts()")
 form=open_form()
 form.locator('[type=submit]').click()
 assert review.is_visible() and saved()['notes']=='Remote note'
 remote('going','Third note')
 review.locator('button').first.press('Enter')
 assert 'Third note' in review.inner_text() and saved()['notes']=='Third note'
 review.locator('button').last.click()
 assert form.locator('textarea').evaluate('e=>document.activeElement===e')
 form.locator('[type=submit]').click()
 review.locator('button').first.click()
 assert saved()['notes']=='Local note' and saved()['status']=='going'
 assert not p.evaluate("!!fbFreshLocal(key,state).fbConcertDrafts?.['qa-form']")
 form=open_form()
 form.locator('textarea').fill('Independent')
 remote('ticket','Local note')
 form.locator('[type=submit]').click()
 assert saved()['status']=='ticket' and saved()['notes']=='Independent'
 form=open_form()
 form.locator('textarea').fill('Retain draft')
 assert other.evaluate("concerts=readLocal(concertKey,[]);writeLocal(concertKey,[])")
 form.locator('[type=submit]').click()
 assert not saved() and review.is_visible() and form.locator('textarea').input_value()=='Retain draft'
 assert p.evaluate("fbFreshLocal(key,state).fbConcertDrafts['qa-form'].notes")== 'Retain draft'
 p.evaluate("fbDraftSave('qa-form',null);concerts=readLocal(concertKey,[]);renderConcerts()")
 other.close();ctx.set_offline(False)
 print('PASS open editor conflict, offline resume, stale approval, independent status and deleted ticket')
 # A renamed imported ticket still belongs to the exact performance.
 # A second tab changes notes and attendance after this one rendered the row.
 p.set_viewport_size(dict(width=320,height=810))
 assert p.evaluate("""()=>{
  const e=fbScheduleChanges.get('fb-d9816bd7a3e6fd');
  return putConcert({id:'showradar-'+e.id,title:'Private label',status:'planned',date:e.date,
   venue:e.venue,city:e.city,artists:[resolveConcertArtist(e.artist)],rating:null,notes:'First'})
 }""")
 def personal():
  radar(p)
  p.locator('#concert-page .concert-heading button').filter(has_text='Mis conciertos').first.click()
  return p.locator('.concert-card').filter(has_text='Private label')
 card=personal()
 other=ctx.new_page();login(other)
 ctx.set_offline(True)
 def accept(dialog):dialog.accept()
 p.on('dialog',accept)
 def latest():
  return p.evaluate("fbFreshLocal(concertKey,[]).find(c=>c.title==='Private label')")
 assert other.evaluate("putConcert({...concerts.find(c=>c.title==='Private label'),notes:'Keep this note',status:'ticket'})")
 before=latest()
 assert before['status']=='ticket' and before['notes']=='Keep this note'
 assert not p.evaluate('agendaEvents().some(e=>e.id===concerts[0].id)')
 card.locator('.concert-delete').press('Enter')
 assert latest()==before,'stale delete erased a newer ticket'
 alert=p.locator('.concert-list [role=alert]')
 assert alert.is_visible() and alert.evaluate('e=>document.activeElement===e')
 assert card.locator('.concert-quick-status').input_value()=='ticket'
 assert 'Cancelado' in card.inner_text()
 assert other.evaluate("putConcert({...concerts.find(c=>c.title==='Private label'),notes:'Second update',status:'going'})")
 before=latest()
 card.locator('.concert-quick-status').select_option('discarded')
 assert latest()==before and alert.is_visible(),'stale status overwrote a newer choice'
 assert p.evaluate("""()=>{
  const c=concerts[0], e=fbScheduleChange(c);
  return e?.status==='cancelled'&&!agendaEvents().some(x=>x.id===c.id)&&
   !fbScheduleChange({...c,id:'manual'})&&!fbScheduleChange({...c,status:'attended'})&&
   !fbScheduleChange({...c,city:'Madrid'})&&!fbScheduleChange({...c,date:'2027-02-10'})&&
   !fbScheduleChange({...c,artists:['name:other']})&&
   ![...fbHistPanel(c.artists[0]).querySelectorAll('button')].some(b=>b.textContent==='Registrar')
 }""")
 p.evaluate("goArea('agenda')")
 notice=p.locator('#agenda-page .ma-postponed')
 assert notice.count()==1 and 'Cancelado' in notice.inner_text() and 'Second update' not in notice.inner_text()
 assert latest()==before
 card=personal()
 card.locator('.concert-quick-status').select_option('ticket')
 assert latest()==dict(before,status='ticket')
 # The displayed row can also change while the confirmation is open.
 p.evaluate("""()=>{window.savedConfirm=confirm;window.confirm=()=>{
   writeLocal(concertKey,[{...concerts[0],notes:'Late update'}]);return true
 }}""")
 card.locator('.concert-delete').press('Enter')
 assert latest()==dict(before,status='ticket',notes='Late update') and alert.is_visible()
 p.evaluate('window.confirm=window.savedConfirm')
 card.locator('.concert-delete').press('Enter')
 assert latest() is None
 ctx.set_offline(False);other.close()
 p.remove_listener('dialog',accept);p.set_viewport_size(dict(width=390,height=845))
 print('PASS offline stale delete and status rejected, fresh actions work, renamed cancellation excluded')
 h=radar(p)
 # Old selection plus an imported ticket must not keep a cancelled show in the calendar.
 cancelled='fb-d9816bd7a3e6fd'
 assert p.evaluate("""id=>{
  const e=fbRadarDataSource.events.find(r=>r.id===id),original=concerts;
  const c={id:'showradar-'+id,title:e.artist,date:e.date,venue:e.venue,city:e.city,
   artists:[resolveConcertArtist(e.artist)],status:'ticket',notes:'private'};
  const before=JSON.stringify(c);
  try{
   concerts=[c];
   if(agendaEvents().length||nextPersonalEvent()?.id===c.id||JSON.stringify(c)!==before)return false;
   concerts=[{...c,venue:'Another venue'},{...c,id:'manual'}];
   if(agendaEvents().length!==2)return false
  }finally{concerts=original}
  return e.status==='cancelled'&&e.date==='2027-02-09'&&e.guests.join()==='Tori Sparks'&&
   e.sources.map(s=>new URL(s).hostname).join()==='www.salarazzmatazz.com,www.funhouseproductions.eu'&&
   e.verifiedAt==='2027-01-01'&&!fbRadarListings.includes(e)&&
   [e.artist,...e.guests].every(name=>registry.has(resolveConcertArtist(name)))&&
   fbShowRadarSave(id,true)&&!fbAgendaBookmarks().length
 }""",cancelled)
 p.evaluate("goArea('agenda')")
 notice=p.locator('#agenda-page .ma-postponed')
 assert 'Cancelado' in notice.inner_text() and 'The Steepwater Band' in notice.inner_text()
 notice.press('Enter')
 detail=h.locator('dialog[open]')
 assert 'Cancelado' in detail.inner_text() and not detail.locator('[data-a^="ics:"],[data-a^="draft:"]').count()
 detail.locator('[data-a="save:'+cancelled+'"]').press('Enter')
 detail.locator('[data-a=close]').press('Enter')
 p.wait_for_selector('#agenda-page .ma-options-toggle:focus')
 assert not notice.count() and not p.evaluate('fbShowRadarSaved()')
 print('PASS cancelled date preserved as a removable notice, unrelated plans retained')
 h=radar(p)
 # Preserve old IDs and private notes, but never schedule the superseded date.
 assert p.evaluate("""()=>{
  const id='fb-a0b27960297289',old=fbRadarDataSource.events.find(e=>e.id===id);
  const key=resolveConcertArtist('Dünedain'),links=fbArtistDates('2027-01-01').filter(d=>d.key===key);
  const next=links[0]?.e;
  if(!old.postponed||old.status!=='review'||old.date!=='2027-01-09'||old.city!=='Barcelona'||
    old.sources[0]!=='https://www.dunedain.es/erase/conciertos'||fbRadarListings.includes(old)||
    links.length!==1||!registry.has(key)||resolveConcertArtist(old.artist)!==key||key!=='name:dunedain'||
    fbRadarDataSource.origins.Valdemoro.join()!==next.coords.join()||!fbRadarDataSource.origins.Salt||
    next.city!=='Valdemoro'||next.venue!=='The New Valdemoro El Restón'||next.time!=='22:00'||
    next.date!=='2027-02-05'||fbConcertUTC(next)!=='20270205T210000Z'||next.sources[0]!==old.sources[0]||
    new URL(next.sources[1]).hostname!=='woutick.com')return false;
  const c={id:'showradar-'+id,title:old.artist,date:old.date,venue:old.venue,city:old.city,
   artists:[key],status:'ticket',notes:'private test',rating:null};
  const before=JSON.stringify(c),original=concerts;
  try{
   concerts=[c];
   if(agendaEvents().some(e=>e.id===c.id)||nextPersonalEvent()?.id===c.id||JSON.stringify(c)!==before)return false;
   concerts=[{...c,date:'2027-01-10'}];
   if(!agendaEvents().some(e=>e.id===c.id))return false;
   concerts=[{...c,id:'manual'}];
   if(!agendaEvents().some(e=>e.id==='manual'))return false
  }finally{concerts=original}
  return fbShowRadarSave(id,true)&&fbShowRadarSaved().includes(id)&&!fbAgendaBookmarks().some(e=>e.id===id)
 }""")
 p.evaluate("goArea('agenda')")
 notice=p.locator('#agenda-page .ma-postponed')
 assert 'Aplazado' in notice.inner_text()
 notice.press('Enter')
 detail=h.locator('dialog[open]')
 assert 'septiembre de 2027' in detail.inner_text()
 assert not detail.locator('[data-a^="ics:"],[data-a^="draft:"]').count()
 p.keyboard.press('Escape')
 p.wait_for_selector('#agenda-page .ma-postponed:focus')
 h=radar(p)
 assert saved_count(h)==1
 old=h.locator('[data-id="fb-a0b27960297289"]')
 assert 'Aplazado' in old.inner_text()
 def focused(b):
  return b.evaluate("e=>e.getRootNode().activeElement===e")
 old.locator('.fav').press('Enter')
 assert focused(h.locator('[data-a=widen]'))
 assert saved_count(h)==0 and not p.evaluate('fbShowRadarSaved()')
 print('PASS postponed Barcelona survives as a removable bookmark, Valdemoro is independent')
 a=event(h,'Mastodon');aid=a.get_attribute('data-id')
 fav=a.locator('.fav')
 fav.press('Enter')
 assert focused(fav) and fav.get_attribute('aria-pressed')=='true'
 fav.press('Space')
 assert focused(fav) and fav.get_attribute('aria-pressed')=='false'
 ctx.set_offline(True)
 origin=a.locator('.line')
 origin.evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})")
 y=origin.bounding_box()['y']
 origin.press('Enter')
 toggle=detail.locator('[data-a="save:'+aid+'"]')
 status=detail.locator('[role=status]').first
 for key,state,msg in [('Space','true','Guardado en este dispositivo'),('Enter','false','Eliminado de guardados')]:
  toggle.press(key)
  assert focused(toggle) and toggle.get_attribute('aria-pressed')==state
  assert msg in status.inner_text()
  assert detail.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
 detail.locator('[data-a^="tour:"]').first.click()
 stop=detail.locator('[data-a="save:'+aid+'"]')
 for key,state in [('Enter','true'),('Space','false')]:
  stop.press(key)
  assert focused(stop) and stop.get_attribute('aria-pressed')==state
 detail.locator('[data-a=back]').press('Enter')
 assert focused(detail.locator('[data-a^="tour:"]').first)
 p.keyboard.press('Escape')
 assert focused(origin) and abs(origin.bounding_box()['y']-y)<5
 assert h.locator('#q').input_value()=='Mastodon' and h.locator('#scope').input_value()=='city'
 ctx.set_offline(False)
 print('PASS keyboard bookmark feedback offline in list, event and tour',flush=True)
 a=event(h,'Mastodon');aid=a.get_attribute('data-id');a.locator('.fav').click();assert saved_count(h)==1
 # Same tab, leave and return after a normal preference commit (which replaces state).
 p.evaluate("saveGlobal('name:fleetwood mac',{favorite:true})")
 h=radar(p)
 assert saved_count(h)==1, 'Selected concert disappeared after unrelated library preference update'
 print('PASS selection survives navigation and unrelated preference edit',flush=True)
 h=login(p)
 assert saved_count(h)==1, 'Selected concert disappeared on reload/sign-in'
 print('PASS selection persists across reload and login',flush=True)
 q=ctx.new_page();h2=login(q)
 assert saved_count(h2)==1
 # Both tabs mount before either new selection; independent leaf writes must merge.
 e1=event(h,'Anthrax');bid=e1.get_attribute('data-id')
 e2=event(h2,'Vandenberg');cid=e2.get_attribute('data-id')
 assert len({aid,bid,cid})==3
 e1.locator('.fav').click();e2.locator('.fav').click()
 assert saved_count(h)==3 and saved_count(h2)==3
 assert set(p.evaluate("fbShowRadarSaved()"))=={aid,bid,cid}
 # Remove only one ID from a stale tab; other IDs are not deleted.
 # Removing a saved date from its dialog returns to the nearest result.
 lines=h.locator('#body .event .line')
 idx=lines.evaluate_all("(els,id)=>els.findIndex(e=>e.dataset.a==='detail:'+id)",aid)
 assert idx>=0
 lines.nth(idx).press('Enter')
 toggle.press('Enter')
 detail.locator('[data-a=close]').press('Enter')
 assert focused(lines.nth(min(idx,1)))
 print('PASS return to nearest saved date after removal')
 assert saved_count(h2)==2 and set(q.evaluate("fbShowRadarSaved()"))=={bid,cid}
 print('PASS stale tabs add different IDs and remove one without dropping others',flush=True)
 # A journal quota failure must not display success or change the durable state.
 p.evaluate("""()=>{window.originalSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){
  if(k.startsWith(fbJournalPrefix(key))&&v.includes('fbShowRadarSaved'))throw new DOMException('synthetic quota','QuotaExceededError');
  return originalSetItem.call(this,k,v)}}""")
 e=event(h,'Mastodon')
 e.locator('.line').click();toggle.press('Enter')
 assert 'No se pudo confirmar' in status.inner_text() and focused(toggle)
 assert toggle.get_attribute('aria-pressed')=='false'
 p.keyboard.press('Escape')
 e.locator('.fav').click()
 assert 'No se pudo confirmar' in h.locator('#saveMsg').inner_text()
 assert saved_count(h)==2
 p.evaluate("()=>{Storage.prototype.setItem=window.originalSetItem}")
 print('PASS quota failure not acknowledged and previous selection preserved',flush=True)
 # Authenticated offline edit and later reconnect use the same local-only journal.
 count_writes=len(rows)
 ctx.set_offline(True)
 a=event(h,'Mastodon');a.locator('.fav').click();assert saved_count(h)==3
 assert set(p.evaluate("fbShowRadarSaved()"))=={aid,bid,cid}
 ctx.set_offline(False)
 assert saved_count(h2)==3
 print('PASS local selection works offline and rereads on another open tab',flush=True)
 # A saved event remains removable after its date passes (without changing the original concert).
 p.clock.set_fixed_time('2028-01-01T07:00:00Z');h=radar(p)
 assert saved_count(h)==3
 h.locator('[data-a="save:'+aid+'"]').click();assert saved_count(h)==2
 assert set(p.evaluate("fbShowRadarSaved()"))=={bid,cid}
 p.clock.set_fixed_time('2026-12-29T07:00:00Z');h=radar(p)
 event(h,'Mastodon').locator('.fav').click();assert saved_count(h)==3
 print('PASS elapsed events remain removable from saved selection',flush=True)
 # Export includes all selection IDs; malformed ID or false value in backup rejected.
 backup=p.evaluate("fbBackupData()")
 assert set(backup['preferences']['fbShowRadarSaved'])=={aid,bid,cid}
 assert p.evaluate("""b=>{const c=structuredClone(b);c.preferences.fbShowRadarSaved={'bad':true};try{fbPrepareBackup(c);return false}catch{return true}}""",backup)
 assert p.evaluate("""b=>{const c=structuredClone(b);c.preferences.fbShowRadarSaved[Object.keys(c.preferences.fbShowRadarSaved)[0]]=false;try{fbPrepareBackup(c);return false}catch{return true}}""",backup)
 # Round-trip through the current app's preparation and atomic local restore.
 p.evaluate("""b=>{const c=fbPrepareBackup(b);fbRestoreAtomic({[key]:c.preferences,[catalogKey]:c.catalog,[libraryKey]:c.manualArtists,[concertKey]:c.concerts})}""",backup)
 assert set(p.evaluate("fbShowRadarSaved()"))=={aid,bid,cid}
 assert len(rows)==count_writes and all(r['kind']=='artist_preference' for r in rows),rows
 assert not errors,errors
 print('PASS backup export, validation and atomic restore; no bookmark cloud writes',flush=True)
 # An offline bookmark is not a commitment. The calendar exposes each collection independently.
 h=login(p)  # Atomic restore invalidates the old page until reload.
 ctx.set_offline(True)
 p.set_viewport_size(dict(width=320,height=810))
 fid='fb-070686a3be950b'
 assert p.evaluate("id=>fbShowRadarSave(id,true)",fid)
 p.evaluate("goArea('agenda')")
 agenda=p.locator('#agenda-page')
 assert not agenda.locator('.ma-event').count()
 sources=agenda.locator('.ma-sources button')
 sources.last.click()
 assert sources.last.get_attribute('aria-pressed')=='true' and sources.last.evaluate('b=>document.activeElement===b')
 assert agenda.locator('.ma-event').count()==4 and p.evaluate('agendaEvents().length===0 && concerts.length===0')
 assert not agenda.locator('option[value=confirmed]').count()
 agenda.locator('.ma-compact-toolbar .ma-compact-switch button').last.click()
 day=agenda.locator('.ma-day').nth(22)
 day.focus();p.keyboard.press('Enter')
 assert day.get_attribute('aria-pressed')=='true' and day.evaluate('b=>document.activeElement===b')
 show=agenda.locator('.ma-event').filter(has_text='Catalonia Extreme Gathering')
 assert show.locator('.mh-date strong').inner_text()=='23'
 assert 'Sætaier' in show.inner_text() and 'Pthumulhu' not in show.inner_text()
 assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
 agenda.locator('.ma-options-toggle').click()
 with p.expect_download() as download:agenda.locator('.ma-option-actions button').first.click()
 ics=download.value.path().read_text()
 assert 'DTSTART;VALUE=DATE:20270123' in ics and 'DTEND;VALUE=DATE:20270124' in ics
 assert 'STATUS:TENTATIVE' in ics and 'STATUS:CONFIRMED' not in ics
 assert 'UID:'+fid+'-dia-2027-01-23@showradar.festibolt' in ics
 agenda.locator('#ma-options select').first.select_option('festival')
 day.click()
 show.evaluate('b=>b.scrollIntoView({block:"center"})');show.focus();before=show.bounding_box()['y']
 show.click();assert 'Catalonia Extreme Gathering' in p.locator('#fb-showradar dialog[open]').inner_text()
 p.keyboard.press('Escape')
 p.wait_for_selector('#agenda-page .ma-event:focus')
 assert p.evaluate("area==='agenda' && agendaRadar && agendaSelected==='2027-01-23' && agendaKind==='festival' && agendaOptionsOpen"),p.url
 assert show.evaluate('b=>document.activeElement===b') and abs(show.bounding_box()['y']-before)<3
 assert day.get_attribute('aria-pressed')=='true'
 day.click();assert day.get_attribute('aria-pressed')=='false'
 agenda.locator('#ma-options select').first.select_option('all')
 # Open a different saved event from a festival comparison while offline.
 assert p.evaluate("fbShowRadarSave('fb-5bd05ce8900de2',true)")
 p.evaluate("goArea('agenda');agendaMode='list';agendaRadar=true;renderAgenda()")
 show.first.locator('xpath=following-sibling::*[1][contains(@class,"ma-compare")]').press('Enter')
 plan=p.locator('#fb-dialog[open] .ma-detail').filter(has_text='Orden Ogan').last
 assert plan.locator('button').inner_text()=='Abrir en ShowRadar'
 plan.locator('button').press('Enter')
 assert 'Orden Ogan' in p.locator('#fb-showradar dialog[open] h2').first.inner_text()
 assert not p.locator('#fb-dialog[open]').count()
 p.keyboard.press('Escape')
 p.wait_for_selector('#agenda-page .ma-event:focus')
 assert 'Orden Ogan' in agenda.locator('.ma-event:focus').inner_text()
 p.set_viewport_size(dict(width=1280,height=800))
 agenda.locator('.ma-event:focus').press('Enter')
 detail=p.locator('#fb-showradar dialog[open]')
 detail.locator('[data-a="save:fb-5bd05ce8900de2"]').press('Enter')
 detail.locator('[data-a=close]').press('Enter')
 p.wait_for_selector('#agenda-page .ma-event:focus')
 assert agenda.locator('.ma-event').count()==4 and 'Orden Ogan' not in agenda.inner_text()
 show.first.press('Enter')
 p.go_back()
 p.wait_for_selector('#agenda-page .ma-event:focus')
 assert show.first.evaluate('b=>document.activeElement===b') and not detail.count()
 sources.first.click()
 assert not agenda.locator('.ma-event').count() and len(rows)==count_writes and not errors,errors
 assert set(p.evaluate('fbShowRadarSaved()'))=={aid,bid,cid,fid}
 print('PASS offline agenda, independent bookmarks, confirmed artist day, keyboard, day export and return')
 b.close()
