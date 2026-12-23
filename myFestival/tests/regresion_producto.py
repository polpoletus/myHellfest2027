#!/usr/bin/env python3
"""Regresión de producto local. No toca datos de usuarios ni la web publicada."""
import argparse,json,sys,time
from pathlib import Path
from regresion_festibolt import Escenario,exige,FESTIVAL,VIAJE,FICHA
from playwright.sync_api import sync_playwright
parser=argparse.ArgumentParser()
parser.add_argument('html',type=Path);parser.add_argument('--chromium',type=Path);parser.add_argument('--webkit',type=Path)
args=parser.parse_args()
def check_privacy(e):
    p=e.pagina(VIAJE+"people")
    p.evaluate('''() => fbCommit({},[{p:["travelPlans",festival.id],v:{transportRef:"PRIVTRANSPORT",stayRef:"PRIVHOTEL",transportNote:"PRIVNOTE",groupMembers:[{id:"me",name:"Yo"},{id:"x",name:"Compañero"}],expenseLog:[{id:"exp1",name:"Tren",category:"transport",cents:1000,type:"actual",payer:"me",shares:[{id:"me",cents:500},{id:"x",cents:500}],notes:"PRIVRECIBO"}],transfers:[]}}])''')
    p.reload()
    with p.expect_download() as download:
        p.get_by_text("Exportar datos del viaje",exact=True).click()
    data=json.loads(Path(download.value.path()).read_text())
    assert len(data['travelPlan']['expenseLog'])==1 and data['travelPlan']['expenseLog'][0]['cents']==1000
    assert "PRIV" not in json.dumps(data), data
    assert p.evaluate('()=>fbBackupData().preferences.travelPlans[festival.id].transportRef')=='PRIVTRANSPORT'

def check_import(e):
    p=e.pagina("festivalList")
    def send(data):
        p.locator('#festival-file').set_input_files({'name':'test.json','mimeType':'application/json','buffer':json.dumps(data).encode()})
        p.wait_for_timeout(500)
    base={'id':'hellfest-2027','name':'Hellfest 2027','lineup':[{'id':'17-1-1','name':'Kreator','day':'2027-06-18'}]}
    send(base)
    assert 'pertenece a otro artista' in e.dialogos[-1],e.dialogos
    base['lineup'][0]['artistKey']='name:blink-182'
    send(base)
    assert 'pertenece a otro artista' in e.dialogos[-1],e.dialogos
    del base['lineup'][0]['artistKey']
    assert p.evaluate("""()=>{const b=fbBackupData();b.catalog["hellfest-2027"]={id:"hellfest-2027",name:"Hellfest",fbImportMode:"replace",lineup:[{id:"17-1-1",name:"Kreator",artistKey:"name:blink-182"}]};try{fbPrepareBackup(b);return false}catch(e){return e.message.includes("otro artista")}}""")
    # accept only the replacement dialog (test context)
    # Override confirmation only within this isolated test page.
    p.evaluate('()=>{window.confirm=()=>true}')
    base['lineup'][0]['id']='test-new-id'
    send(base)
    p.wait_for_function('()=>catalog.find(x=>x.id==="hellfest-2027").lineup.length===1')
    b=p.evaluate('()=>catalog.find(x=>x.id==="hellfest-2027").lineup[0]')
    assert b['name']=='Kreator' and b['start'] is None,b
    assert p.evaluate('()=>!!fbPrepareBackup(fbBackupData())')

def check_ticket(e):
    p=e.pagina('festivalHub&festival=hellfest-2027')
    p.locator('.hub-intro select').select_option('ticket')
    p.evaluate('goArea("agenda")')
    p.evaluate('()=>{agendaPeriod="confirmed";renderAgenda()}')
    assert "Hellfest" in p.locator('#agenda-page').inner_text()
    assert p.evaluate('()=>agendaEvents().find(x=>x.id==="hellfest-2027"||x.name.includes("Hellfest")).status')=='ticketPending'
    assert not p.evaluate('()=>fbDayCovered(catalog.find(f=>f.id==="hellfest-2027"),catalog.find(f=>f.id==="hellfest-2027").lineup[0])')

def check_schedule(e):
    p=e.pagina('festival&festival=rock-fest-2027&tab=schedule')
    assert "28 artistas sin jornada confirmada" in p.locator('#bands').inner_text()
    p.get_by_text("Ver cartel completo",exact=True).click()
    assert 'Alice Cooper' in p.locator('#bands').inner_text()
    p=e.pagina('festival&festival=hellfest-2027&tab=schedule')
    res=p.evaluate('''()=>{const f=festival,one=f.lineup.filter(x=>x.start).slice(0,1);return [fbExportRows(f,"","all","current",one).length,fbCanvasImage(f,"","all","current",one).height]}''')
    assert res==[1,457],res
    p.evaluate('fbFestivalCompare()')
    s=p.locator('dialog[open] select')
    s.nth(0).select_option('hellfest-2027');s.nth(1).select_option('graspop-2027')
    assert 'fechas de ambos festivales coinciden' in p.locator('dialog[open]').inner_text()

def check_map(e):
    p=e.pagina('festivalList')
    res=p.evaluate('''()=>{const old=fbProfile();const names=["Kreator","Parkway Drive","Judas Priest","Arch Enemy","Mötley Crüe"];const keys=libraryArtists().filter(a=>names.includes(a.name)).map(a=>a.artistKey);fbProfileSave(old,{...old,done:true,artists:keys,city:"Mollet del Vallès",country:"ES",radius:"50"});fbExplore();return {keys,expected:catalog.filter(f=>f.lineup.some(b=>keys.includes(b.artistKey))).length}}''')
    assert len(res['keys'])==5,res
    p.locator('dialog[open] summary').filter(has_text='Fechas y distancia').click()
    selects=p.locator('dialog[open] select')
    assert selects.nth(5).input_value()=='41.54,2.21' and selects.nth(6).input_value()=='50'
    selects.nth(5).select_option('');selects.nth(2).select_option('fav')
    assert str(res['expected'])+' festivales' in p.locator('dialog[open]').inner_text(),res
    assert res['expected']>0

def check_queue(e):
    p=e.pagina('library')
    p.evaluate('()=>renderLibraryDiscover()')
    name=p.locator('.swipe-name h3').inner_text()
    p.locator(".swipe-circle.queue").click()
    p.locator('.swipe-control select').select_option('queue')
    assert p.locator('.swipe-name h3').inner_text()==name
    p.reload();p.evaluate('()=>renderLibraryDiscover()')
    assert p.locator('.swipe-name h3').inner_text()==name
    assert p.evaluate('()=>Object.values(fbBackupData().preferences.fbListenQueue).some(Boolean)')

def check_notes(e):
    p=e.pagina(FICHA)
    box=p.locator('.profile-section').filter(has=p.get_by_role('heading',name="Notas personales")).locator('textarea')
    before=p.evaluate('()=>localStorage.length')
    box.evaluate('el=>{for(let i=1;i<=100;i++){el.value="a".repeat(i);el.dispatchEvent(new Event("input",{bubbles:true}))}}')
    p.wait_for_function('()=>fbBackupData().preferences.events["hellfest-2027"]?.["17-1-1"]?.notes?.length===100')
    after=p.evaluate('()=>localStorage.length')
    assert after-before<=3,(before,after)
    box.fill('última nota al salir')
    p.reload()
    assert p.evaluate('()=>fbBackupData().preferences.events["hellfest-2027"]["17-1-1"].notes')=='última nota al salir'
    # Existing snapshot validation keeps the latest note
    assert p.evaluate('()=>!!fbPrepareBackup(fbBackupData())')

def check_catalog(e):
    p=e.pagina('festivalList')
    result=p.evaluate('''()=>{const j=catalog.find(f=>f.id==="festival-de-jerez-2027").lineup.find(b=>b.id.endsWith("ballet-flamenco-de-andalucia")),rock=catalog.find(f=>f.id==="rock-the-sun-2027");return {j:[j.start,j.end,j.stage,fbTimeLabel(j),!!showTimeRange(j)],rock:[fbFestivalGenreMatches(rock,"family:rock","primary"),fbFestivalGenreMatches(rock,"family:rock","present")],sort:libraryArtists().map(a=>a.artistKey).length,unique:new Set(libraryArtists().map(a=>a.artistKey)).size,leyendas:catalog.find(f=>f.id==="leyendas-2027").source}}''')
    assert result['j']==['20:30',None,'Teatro Villamarta','Inicio publicado · fin pendiente',False],result
    assert result['rock']==[True,True] and result['sort']==result['unique'] and result['sort']>=8000,result
    assert result['leyendas'].startswith('https://www.leyendasdelrockfestival.com/')
    for name in ['Tomorrowland','Montreux']:
        assert 'Cartel pendiente' in p.locator('.festival-card').filter(has_text=name).first.inner_text()
    assert p.locator('.festival-card').first.bounding_box()['y']<780
    p.evaluate('goArea("agenda")');p.evaluate('goArea("library")');p.go_back()
    assert p.evaluate('area')=='agenda'
    assert 'Todavía no tienes eventos' in p.locator('#agenda-page').inner_text()

def check_recommendations(e):
    p=e.pagina('festivalList')
    res=p.evaluate('''()=>{const p={...fbProfile(),done:true,genres:["family:metal"],artists:[],city:"Mollet del Vallès",country:"ES",radius:"50"};return fbProfileFestivals(p).map(r=>[r.f.id,r.score,r.matching.length]).slice(0,10)}''')
    assert len(res)>0 and res[0][0]!='rock-the-sun-2027',res
    # A distant external festival with a later time is not falsely certified.
    p=e.pagina('festival&festival=hellfest-2027')
    res=p.evaluate('''()=>{const x=festival.lineup.find(b=>b.name==="Arch Enemy");return fbAlternatives(festival,x).filter(a=>a.kind==="festival"&&a.id!==festival.id).every(a=>!a.compatible)}''')
    assert res

def check_porra_speed(e):
    p=e.pagina('festivalList')
    p.get_by_text('Comparar y porras',exact=True).click();p.get_by_text('⚡ Porra de carteles',exact=True).click()
    p.locator('dialog[open] select').nth(1).select_option('2028')
    p.get_by_text("Crear mi porra",exact=True).click()
    p.evaluate('()=>{window.reads=0;const fresh=fbFreshLocal;fbFreshLocal=(...a)=>{window.reads++;return fresh(...a)}}')
    start=time.monotonic();p.locator('dialog[open] input[type=search]').fill('ir')
    count=p.evaluate('window.reads');ms=(time.monotonic()-start)*1000
    assert count<=3,(count,ms)
    assert p.locator('.fb-porra-search .fb-row').count()<=15
    print(f'  búsqueda: {count} lecturas; {ms:.0f} ms incluyendo automatización',flush=True)

def check_onboarding_languages(e):
    p=e.pagina("home")
    if not p.locator("dialog[open]").count():p.evaluate("fbMusicOnboard()")
    p.get_by_text("Continuar",exact=True).click()
    for artist in ["Metallica","Iron Maiden"]:
        p.locator("dialog[open] input[type=search]").fill(artist)
        p.locator(".fb-onboard-artist").filter(has_text=artist).first.click()
    assert p.get_by_text("Continuar",exact=True).is_enabled()
    p.get_by_text("Continuar",exact=True).click()
    p.get_by_text("Continuar",exact=True).click()
    p.get_by_text("Guardar y empezar",exact=True).click()
    assert set(p.evaluate("()=>fbBackupData().preferences.fbMusicProfile.artists"))=={"name:metallica","name:iron maiden"}
    p=e.pagina("festivalHub&festival=hellfest-2027&section=organization&travel=trip")
    for lang,expected in [("fr","Votre ville"),("en","Your city")]:
        p.locator("#fb-language").select_option(lang)
        p.wait_for_function("(lang)=>fbLanguage===lang",arg=lang)
        text=p.locator("#festival-hub").inner_text()
        assert expected in text and all(x not in text for x in ["MI EXPERIENCIA","Tu ciudad","/5 completadas"]),text

def check_catalan_canet(e):
    p=e.pagina("festivalList")
    before=p.evaluate("()=>{fbCommit({},[{p:['artists','name:metallica','favorite'],v:true}]);return fbBackupData().preferences.artists['name:metallica']}")
    p.locator('#fb-language').select_option('ca')
    p.wait_for_function("()=>fbLanguage==='ca'")
    assert p.locator('html').get_attribute('lang')=='ca'
    assert p.locator('#main-nav').get_by_text('Festivals',exact=True).is_visible()
    assert p.get_by_role('button',name='Tots els festivals',exact=False).is_visible()
    assert p.get_by_text('Veure mapa',exact=True).is_visible()
    assert p.evaluate("()=>fbBackupData().preferences.artists['name:metallica']")==before
    info=p.evaluate("""()=>{const f=catalog.find(f=>f.id==='canet-rock-2027');return [f.name,f.startDate,f.lineupStatus,f.lineup.map(x=>[x.name,x.start,x.end,x.day]),libraryArtists().filter(x=>['Mushka','31 FAM','Figa Flawas','La Ludwig Band','Miki Núñez'].includes(x.name)).map(x=>x.name),fbFestivalGenreMatches(f,'family:rap','primary')]}""")
    assert info[:3]==['Canet Rock 2027','2027-07-03','partial'],info
    assert len(info[3])==5 and all(x[1:]==[None,None,None] for x in info[3]),info
    assert set(info[4])=={'Mushka','31 FAM','Figa Flawas','La Ludwig Band','Miki Núñez'} and info[5],info
    p=e.pagina("festivalHub&festival=canet-rock-2027")
    assert p.get_by_text('Organització',exact=True).is_visible()
    assert p.get_by_text('Informació destacada',exact=True).is_visible()
    p=e.pagina("library")
    assert p.locator('#fb-language').input_value()=='ca'
    assert p.get_by_text('Biblioteca',exact=True).count()>0
    p.locator('#fb-language').select_option('es')
    p.wait_for_function("()=>fbLanguage==='es'")
    assert p.evaluate("()=>fbBackupData().preferences.artists['name:metallica']")==before

TESTS=[check_privacy,check_import,check_ticket,check_schedule,check_map,check_queue,check_notes,check_catalog,check_recommendations,check_porra_speed,check_onboarding_languages,check_catalan_canet]
errors=0
with sync_playwright() as pw:
    exe=args.webkit or args.chromium
    b=(pw.webkit if args.webkit else pw.chromium).launch(**({'executable_path':str(exe)} if exe else {}))
    for fn in TESTS:
        e=Escenario(b,args.html.read_bytes())
        try:
            fn(e);assert not e.errores,e.errores
            print('OK',fn.__name__,flush=True)
        except Exception as x:
            errors+=1;print('FAIL',fn.__name__,str(x)[:450],e.errores,flush=True)
        finally:
            e.contexto.close()
            if e.servidor:e.servidor.shutdown();e.servidor.server_close()
    b.close()
print('RESULTADO',len(TESTS)-errors,'correctas',errors,'fallidas')
sys.exit(bool(errors))
