#!/usr/bin/env python3
"""Regresiones de Match, Radar, Wrapped, Friends, Live y traducciones. Perfiles de prueba."""
import argparse,json,sys
from pathlib import Path
from playwright.sync_api import sync_playwright
from regresion_festibolt import Escenario
p=argparse.ArgumentParser();p.add_argument('html',type=Path);p.add_argument('--chromium');p.add_argument('--webkit');args=p.parse_args()
def match(e):
 p=e.pagina("festivalList")
 r=p.evaluate("""()=>{const f={lineup:[{id:'a',artistKey:'a',name:'A',genre:'Metal',status:'listed'},{id:'a2',artistKey:'a',name:'A',genre:'Metal',status:'listed'},{id:'b',artistKey:'b',name:'B',genre:'Pop',status:'listed'},{id:'c',artistKey:'c',name:'C',genre:'Desconocido',status:'listed'},{id:'d',artistKey:'d',name:'D',genre:'Metal',status:'unannounced'}]},t={favorites:new Set(['b']),families:new Set(['family:metal'])};const r=fbMatch(f,t);return [r.score,r.total,r.classified,r.hits.length,r.genreHits.length,fbMatch({lineup:[]},t).score,fbMatch(f,{favorites:new Set(),families:new Set()}).score]}""")
 assert r==[67,3,2,1,1,None,None],r
 p.evaluate("""()=>fbCommit({},[{p:['fbMusicProfile'],v:{done:true,genres:['family:metal'],artists:[],city:'',country:'',radius:'world'}}])""");p.reload()
 p.locator('.fb-festival-filter-panel summary').first.click();p.get_by_text('Fecha y orden',exact=True).click();p.get_by_label('Ordenar festivales').select_option('match')
 vals=p.locator('.festival-card .fb-match-badge strong').all_text_contents()
 values=[int(v.strip('%')) for v in vals if v!='—'];assert values==sorted(values,reverse=True),values
 p.locator('.festival-card .fb-match-badge').first.click()
 assert p.get_by_role('heading',name='FestiBolt Match').is_visible()
 assert 'Clasificados' in p.locator('dialog[open]').inner_text()
def radar(e):
 p=e.pagina("festivalList")
 p.get_by_text('Comparar y porras',exact=True).click();p.get_by_text('FestiBolt Radar',exact=True).click()
 p.locator('dialog[open] input[type=search]').fill('Mushka')
 p.get_by_text('Seguir',exact=True).first.click()
 assert p.evaluate("()=>fbBackupData().preferences.fbRadarWatch['name:mushka']") is True
 assert 'Canet Rock 2027' in p.locator('dialog[open]').inner_text()
 p.reload();p.get_by_text('Comparar y porras',exact=True).click();p.get_by_text('FestiBolt Radar',exact=True).click()
 assert 'Mushka' in p.locator('dialog[open]').inner_text()
 assert p.evaluate('()=>!!fbPrepareBackup(fbBackupData())')
 p.get_by_text('Quitar',exact=True).click();assert not p.evaluate("()=>!!fbBackupData().preferences.fbRadarWatch?.['name:mushka']")
def wrapped(e):
 p=e.pagina("concerts")
 r=p.evaluate("""()=>{const b=fbBackupData();b.preferences.fbAttendance={'a':{kind:'festival',eventId:'f',entryId:'a',artistKey:'name:metallica',name:'Metallica',date:'2026-03-03',status:'full',score:8},'b':{kind:'festival',eventId:'f',entryId:'b',artistKey:'name:metallica',date:'2026-03-04',status:'partial',score:10},'c':{kind:'concert',eventId:'c',entryId:'c',artistKey:'name:iron maiden',date:'2026-05-04',status:'missed'},'d':{kind:'concert',eventId:'d',entryId:'d',artistKey:'name:iron maiden',date:'2027-05-04',status:'full'},'e':{kind:'festival',eventId:'f',entryId:'e',artistKey:'name:iron maiden',date:null,status:'full'}};b.concerts=[{id:'c',title:'Test',date:'2026-05-04',status:'attended',artists:['name:iron maiden']}];const x=fbPrepareBackup(b);fbRestoreAtomic({[key]:x.preferences,[concertKey]:x.concerts,[catalogKey]:x.catalog,[libraryKey]:x.manualArtists});return fbWrappedData(2026,b.preferences,b.concerts)}""")
 assert (r['shows'],r['unique'],r['festivals'],r['concerts'],r['average'])==(2,1,1,1,9),r
 p.reload();p.evaluate('fbOpenWrapped()')
 assert p.locator('.fb-wrapped').inner_text().find('2026')>=0
 with p.expect_download() as dl:p.get_by_text('Descargar resumen',exact=True).click()
 assert Path(dl.value.path()).read_bytes()[:8]==b'\x89PNG\r\n\x1a\n'
def friends(e):
 p=e.pagina("festivalHub&festival=hellfest-2027&section=forum")
 assert p.get_by_role('heading',name='FestiBolt Friends').is_visible()
 obj=p.evaluate("""()=>{const f=festival,b=f.lineup[0];fbCommit({},[{p:['events',f.id,b.id,'priority'],v:'must'},{p:['events',f.id,b.id,'notes'],v:'PRIVADO'},{p:['forumDrafts',f.id],v:'NOTA PRIVADA'}]);return fbFriendPlan(f,'Prueba')}""")
 assert len(obj['picks'])==1 and 'PRIVADO' not in json.dumps(obj),obj
 p.get_by_placeholder('Tu alias para compartir').fill('Prueba')
 with p.expect_download() as download:p.get_by_text('Exportar mi plan',exact=True).click()
 assert json.loads(Path(download.value.path()).read_text())==obj
 obj['name']='Guillem'
 p.locator('.hub-detail input[type=file]').set_input_files({'name':'test.json','mimeType':'application/json','buffer':json.dumps(obj).encode()})
 p.get_by_text('Guillem',exact=True).wait_for()
 assert '1 actuaciones en común' in p.locator('.hub-detail').inner_text()
 assert p.evaluate('()=>!!fbPrepareBackup(fbBackupData())')
 p.reload();assert p.get_by_text('Guillem',exact=True).is_visible()
 # Reject a plan from another edition and a duplicated pick, without affecting stored plan.
 bad={**obj,'festivalId':'canet-rock-2027'}
 p.locator('.hub-detail input[type=file]').set_input_files({'name':'bad.json','mimeType':'application/json','buffer':json.dumps(bad).encode()})
 p.locator('.hub-detail [role=status]').get_by_text('Archivo de plan no válido o de otro festival.',exact=True).wait_for()
 assert p.evaluate('()=>Object.keys(fbBackupData().preferences.fbFriends["hellfest-2027"]).length')==1
 assert p.evaluate("""()=>{const b=fbBackupData();b.preferences.fbFriends['hellfest-2027']['friend:guillem'].picks.push(b.preferences.fbFriends['hellfest-2027']['friend:guillem'].picks[0]);try{fbPrepareBackup(b);return false}catch{return true}}""")
 r=p.evaluate("""()=>{const f={id:'f',lineup:[{id:'a',artistKey:'a',name:'A',day:'2027-06-17',stage:'1',start:'23:55',end:'00:30'},{id:'b',artistKey:'b',name:'B',day:'2027-06-17',stage:'2',start:'00:10',end:'00:40'}]};const plan={picks:[{id:'b',artistKey:'b'}]},prefs={events:{f:{a:{priority:'must'}}}};return fbFriendCompare(f,plan,prefs).clashes[0].minutes}""")
 assert r==20,r
def live(e):
 p=e.pagina("festivalHub&festival=hellfest-2027")
 p.evaluate("""()=>{const f=festival,b=f.lineup.find(x=>x.start&&x.end);fbCommit({},[{p:['events',f.id,b.id,'priority'],v:'must'}]);fbDrawLive(f,{day:b.day,preview:true,hour:'12:00',mode:'my'})}""")
 assert p.get_by_text('Mi siguiente paso',exact=True).is_visible()
 assert p.locator('.fb-smart-next strong').count()==1
 p.locator('dialog[open] input[type=time]').fill('23:59')
 assert 'Mi siguiente paso' in p.locator('dialog[open]').inner_text()
def translations(e):
 p=e.pagina("festivalList");p.locator('#fb-language').select_option('ca');p.wait_for_function("()=>fbLanguage==='ca'")
 p.get_by_text('Comparar i porres',exact=True).click();p.get_by_text('FestiBolt Radar',exact=True).click()
 assert p.get_by_text('Artistes que segueixo',exact=True).is_visible()
 p.get_by_text('Tanca',exact=True).click()
 p.evaluate('fbOpenMatch()');assert p.get_by_text('Edita els meus gustos',exact=True).is_visible()
 p.get_by_text('Tanca',exact=True).click();p.evaluate('fbOpenWrapped()')
 assert p.get_by_label('Any de la teva música').is_visible()
 p=e.pagina("festivalHub&festival=hellfest-2027&section=forum");assert p.get_by_text('Importa pla d\'un amic',exact=True).is_visible()
def home_layout(e):
 p=e.pagina('home')
 if p.locator('dialog[open]').count():p.get_by_text('Ahora no',exact=True).click()
 assert p.get_by_text('Match',exact=True).is_visible() and p.get_by_text('Radar',exact=True).is_visible() and p.get_by_text('Wrapped',exact=True).is_visible()
 for width in [320,390,768,1325]:
  p.set_viewport_size({'width':width,'height':844})
  assert p.evaluate('()=>document.documentElement.scrollWidth<=innerWidth'),width
  p.screenshot(path='/tmp/festibolt-home-'+str(width)+'.png')
def concurrent_local(e):
 a=e.pagina("festivalHub&festival=hellfest-2027&section=forum")
 b=e.pagina("festivalHub&festival=hellfest-2027&section=forum")
 a.evaluate("""()=>{fbCommit({},[{p:['fbRadarWatch','name:mushka'],v:true}]);const plan=fbFriendPlan(festival,'A');fbCommit({},[{p:['fbFriends',festival.id,fbFriendKey(plan)],v:plan}])}""")
 b.evaluate("""()=>{fbCommit({},[{p:['fbRadarWatch','name:metallica'],v:true}]);const plan=fbFriendPlan(festival,'B');fbCommit({},[{p:['fbFriends',festival.id,fbFriendKey(plan)],v:plan}])}""")
 a.reload()
 assert set(a.evaluate("()=>Object.keys(fbBackupData().preferences.fbRadarWatch)"))=={'name:mushka','name:metallica'}
 assert set(a.evaluate("()=>Object.keys(fbBackupData().preferences.fbFriends['hellfest-2027'])"))=={'friend:a','friend:b'}
 assert a.evaluate("""()=>{const b=fbBackupData(),x=fbPrepareBackup(b);return fbEqual(x.preferences.fbFriends,b.preferences.fbFriends)&&fbEqual(x.preferences.fbRadarWatch,b.preferences.fbRadarWatch)}""")
 assert a.evaluate("""()=>{const b=fbBackupData();b.preferences.fbRadarWatch['name:mushka']='invalid';try{fbPrepareBackup(b);return false}catch{return true}}""")
TESTS=[match,radar,wrapped,friends,live,translations,home_layout,concurrent_local]
fails=0
with sync_playwright() as pw:
 b=(pw.webkit if args.webkit else pw.chromium).launch(executable_path=args.webkit or args.chromium)
 for test in TESTS:
  e=Escenario(b,args.html.read_bytes())
  try:test(e);assert not e.errores,e.errores;print("OK",test.__name__,flush=True)
  except Exception as x:
   import traceback;traceback.print_exc();fails+=1;print("FAIL",test.__name__,str(x)[:800],e.errores,flush=True)
  finally:
   e.contexto.close()
   if e.servidor:e.servidor.shutdown();e.servidor.server_close()
 b.close()
print('RESULTADO',len(TESTS)-fails,'correctas',fails,'fallidas');sys.exit(bool(fails))
