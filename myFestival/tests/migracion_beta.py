#!/usr/bin/env python3
"""Regresión de actualización y caché PWA. Ejecutar con dos carpetas completas.
No usa cuentas ni datos reales. python migracion_beta.py /ruta/beta-anterior /ruta/nueva --chromium ..."""
import argparse, functools, http.server, threading, tempfile, shutil
from pathlib import Path
from playwright.sync_api import sync_playwright
parser=argparse.ArgumentParser()
parser.add_argument('old',type=Path);parser.add_argument('new',type=Path)
parser.add_argument('--chromium',default=None);parser.add_argument('--webkit',default=None);parser.add_argument('--old-online-only',action='store_true',help='Prueba datos previos sin un service worker antiguo instalado')
args=parser.parse_args()
tmp=tempfile.TemporaryDirectory()
root=Path(tmp.name)
shutil.copytree(args.old,root/"myFestival")
network_down=[False];old_online_only=[args.old_online_only]
class Handler(http.server.SimpleHTTPRequestHandler):
    protocol_version="HTTP/1.1"
    def do_GET(self):
        if old_online_only[0] and self.path.split("?")[0].endswith("/sw.js"):
            self.send_error(404);return
        if network_down[0]:
            self.send_error(503,"Servidor de prueba no disponible");return
        super().do_GET()
    def end_headers(self):
        self.send_header("Cache-Control","no-store");super().end_headers()
    def log_message(self,*a):pass
class TestServer(http.server.ThreadingHTTPServer):
    request_queue_size=64
server=TestServer(('127.0.0.1',0),functools.partial(Handler,directory=str(root)))
threading.Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/myFestival/?view=concerts'
with sync_playwright() as pw:
    browser=pw.webkit.launch(executable_path=args.webkit) if args.webkit else pw.chromium.launch(executable_path=args.chromium,args=['--no-sandbox'])
    ctx=browser.new_context(locale='es-ES',timezone_id='Europe/Madrid',viewport={'width':390,'height':844},has_touch=True,is_mobile=True)
    p=ctx.new_page();errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
    p.goto(url)
    if not args.old_online_only:p.wait_for_function('()=>!!navigator.serviceWorker.controller',timeout=30000)
    old_build=p.locator('meta[name=festibolt-build]').get_attribute('content')
    p.evaluate('''() => {
      const b=fbBackupData();b.concerts=[{id:"fixture-concert",title:"Migración",date:"2027-01-03",status:"ticket",artists:["name:metallica"],venue:"",city:"",notes:"Conservar"}];
      b.preferences.artists["name:metallica"]={favorite:true,rating:9};
      b.preferences.events["hellfest-2027"]={"17-1-1":{priority:"must",notes:"Nota anterior"}};
      b.preferences.travelPlans={"hellfest-2027":{departure:"2027-06-16",transportRef:"PRIVADO",groupMembers:[{id:"me",name:"Yo"},{id:"p1",name:"Compañero de prueba"}],expenseLog:[{id:"g1",name:"Tren de prueba",category:"transport",cents:4500,type:"actual",date:"2027-06-16",payer:"me",shares:[{id:"me",cents:2250},{id:"p1",cents:2250}],notes:"Nota privada"}],transfers:[],packing:[{id:"item1",name:"DNI",category:"Documentación",done:true}]}};
      b.preferences.fbMusicProfile={done:true,genres:["family:metal"],artists:["name:metallica"],city:"Mollet del Vallès",country:"ES",radius:"50"};
      b.preferences.fbTicketDays={"hellfest-2027":["*"]};
      const prepared=fbPrepareBackup(b);fbRestoreAtomic({[key]:prepared.preferences,[catalogKey]:prepared.catalog,[libraryKey]:prepared.manualArtists,[concertKey]:prepared.concerts}); 
    }''')
    p.reload()
    if not args.old_online_only:p.wait_for_function('()=>!!navigator.serviceWorker.controller')
    p.evaluate('()=>fbCommit({},[{p:["events","hellfest-2027","17-1-1","notes"],v:"Nota anterior actualizada"}])')
    prior_news=set(p.evaluate('()=>Object.keys(fbBackupData().preferences.fbNewsRead||{})'))
    def snap():
        data=p.evaluate('()=>{const b=fbBackupData();delete b.createdAt;return b}')
        # A new festival may initialise its own news marker; all pre-existing markers must survive.
        news=data['preferences'].get('fbNewsRead',{})
        data['preferences']['fbNewsRead']={k:v for k,v in news.items() if k in prior_news}
        return data
    before=snap();assert before['preferences']['artists']['name:metallica']['favorite'] and before['concerts'][0]['title']=='Migración',before
    if not args.old_online_only:
        (network_down.__setitem__(0,True) if args.webkit else ctx.set_offline(True));p.reload();assert snap()==before
        print('OK beta anterior y caché offline',old_build,flush=True)
    else:print('OK datos de beta anterior en línea',old_build,flush=True)
    old_online_only[0]=False
    (network_down.__setitem__(0,False) if args.webkit else ctx.set_offline(False));shutil.copytree(args.new,root/"myFestival",dirs_exist_ok=True);p.goto(url+"&refresh=upgrade")
    p.wait_for_function('(old)=>document.querySelector("meta[name=festibolt-build]").content!==old',arg=old_build)
    build=p.locator('meta[name=festibolt-build]').get_attribute('content')
    p.evaluate('async()=>{const reg=await navigator.serviceWorker.register("./sw.js",{updateViaCache:"none"});await reg.update()}')
    p.wait_for_function("""async(build)=>{
      const worker=navigator.serviceWorker.controller;if(!worker)return false;
      const ch=new MessageChannel(),reported=await new Promise(resolve=>{ch.port1.onmessage=e=>resolve(e.data);setTimeout(()=>resolve(null),300);worker.postMessage("FESTIBOLT_BUILD",[ch.port2])});
      const cache=await caches.open("festibolt-"+build);
      const meta=await cache.match(new URL("offline-meta.json",location.href).href);
      const shell=await cache.match(new URL("index.html",location.href).href);
      const assets=await Promise.all(["manifest.json","festibolt.svg","festibolt-180.png","festibolt-192.png","festibolt-512.png"].map(x=>cache.match(new URL(x,location.href).href)));
      return reported===build&&worker.state==="activated"&&!!meta&&!!shell&&assets.every(Boolean)&&(await meta.json()).build===build&&(await shell.text()).includes('name="festibolt-build" content="'+build+'"');
    }""",arg=build,timeout=30000)
    # Complete a navigation controlled by the verified new worker before disconnecting.
    # WebKit may dispatch the first reload of a document loaded under the previous
    # controller to that previous worker even after clients.claim().
    p.goto(url+"&refresh=verified-"+build)
    assert p.locator('meta[name=festibolt-build]').get_attribute('content')==build
    p.wait_for_function("""async()=>{const r=await navigator.serviceWorker.getRegistration();return r&&r.active===navigator.serviceWorker.controller&&!r.installing&&!r.waiting}""",timeout=30000)
    assert snap()==before,'Cambió algún dato personal de la copia'
    assert p.evaluate('()=>!!fbPrepareBackup(fbBackupData())')
    # New local modules can be written and are included in backups before going offline.
    if p.evaluate('()=>typeof fbFriendPlan==="function"'):
        p.evaluate('''()=>{const f=catalog.find(x=>x.id==="hellfest-2027"),plan=fbFriendPlan(f,"Amigo de prueba");fbCommit({},[{p:["fbRadarWatch","name:mushka"],v:true},{p:["fbFriends",f.id,fbFriendKey(plan)],v:plan}])}''')
        assert p.evaluate('()=>!!fbPrepareBackup(fbBackupData())')
        before=snap()
    (network_down.__setitem__(0,True) if args.webkit else ctx.set_offline(True));p.reload()
    assert p.locator('meta[name=festibolt-build]').get_attribute('content')==build,(build,p.locator('meta[name=festibolt-build]').get_attribute('content'))
    assert snap()==before
    p.reload();assert p.locator('meta[name=festibolt-build]').get_attribute('content')==build;assert snap()==before
    previous_url=p.url;p.locator('#refresh-app').click();p.wait_for_url(lambda u:u!=previous_url);p.wait_for_load_state('load');p.wait_for_function('()=>typeof fbBackupData==="function"')
    assert p.locator('meta[name=festibolt-build]').get_attribute('content')==build;assert snap()==before
    assert not errors,errors
    print('OK migración',('WebKit: servidor 503' if args.webkit else 'Chromium: sin red'),old_build,'→',build,'sin pérdida de datos',flush=True)
    browser.close()
server.shutdown();tmp.cleanup()
