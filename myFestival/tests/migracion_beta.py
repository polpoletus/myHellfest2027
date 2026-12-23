#!/usr/bin/env python3
"""Regresión de actualización y caché PWA. Ejecutar con dos carpetas completas.
No usa cuentas ni datos reales. python migracion_beta.py /ruta/beta-anterior /ruta/nueva --chromium ..."""
import argparse, functools, http.server, threading, tempfile, shutil
from pathlib import Path
from playwright.sync_api import sync_playwright
parser=argparse.ArgumentParser()
parser.add_argument('old',type=Path);parser.add_argument('new',type=Path)
parser.add_argument('--chromium',default=None);parser.add_argument('--webkit',default=None)
args=parser.parse_args()
tmp=tempfile.TemporaryDirectory()
root=Path(tmp.name)
shutil.copytree(args.old,root/"myFestival")
network_down=[False]
class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if network_down[0]:
            self.send_error(503,"Servidor de prueba no disponible");return
        super().do_GET()
    def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(root)))
threading.Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/myFestival/?view=concerts'
with sync_playwright() as pw:
    browser=pw.webkit.launch(executable_path=args.webkit) if args.webkit else pw.chromium.launch(executable_path=args.chromium,args=['--no-sandbox'])
    ctx=browser.new_context(locale='es-ES',timezone_id='Europe/Madrid',viewport={'width':390,'height':844},has_touch=True,is_mobile=True)
    p=ctx.new_page();errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
    p.goto(url);p.wait_for_function('()=>!!navigator.serviceWorker.controller',timeout=30000)
    old_build=p.locator('meta[name=festibolt-build]').get_attribute('content')
    p.evaluate('''() => {
      const b=fbBackupData();b.concerts=[{id:"fixture-concert",title:"Migración",date:"2027-01-03",status:"ticket",artists:["name:metallica"],venue:"",city:"",notes:"Conservar"}];
      b.preferences.artists["name:metallica"]={favorite:true,rating:9};
      b.preferences.events["hellfest-2027"]={"17-1-1":{priority:"must",notes:"Nota anterior"}};
      b.preferences.travelPlans={"hellfest-2027":{departure:"2027-06-16",transportRef:"PRIVADO",groupMembers:[{id:"me",name:"Yo"},{id:"p1",name:"Compañero de prueba"}],expenseLog:[{id:"g1",name:"Tren de prueba",category:"transport",cents:4500,type:"actual",date:"2027-06-16",payer:"me",shares:[{id:"me",cents:2250},{id:"p1",cents:2250}],notes:"Nota privada"}],transfers:[],packing:[{id:"item1",name:"DNI",category:"Documentación",done:true}]}};
      const prepared=fbPrepareBackup(b);fbRestoreAtomic({[key]:prepared.preferences,[catalogKey]:prepared.catalog,[libraryKey]:prepared.manualArtists,[concertKey]:prepared.concerts}); 
    }''')
    p.reload();p.wait_for_function('()=>!!navigator.serviceWorker.controller')
    p.evaluate('()=>fbCommit({},[{p:["events","hellfest-2027","17-1-1","notes"],v:"Nota anterior actualizada"}])')
    snap=lambda: p.evaluate('()=>{const b=fbBackupData();return [b.preferences.artists["name:metallica"],b.preferences.events["hellfest-2027"],b.preferences.travelPlans["hellfest-2027"],b.concerts]}')
    before=snap();assert before[0]['favorite'] and before[3][0]['title']=='Migración',before
    (network_down.__setitem__(0,True) if args.webkit else ctx.set_offline(True));p.reload();assert snap()==before
    print('OK beta anterior y caché offline',old_build,flush=True)
    (network_down.__setitem__(0,False) if args.webkit else ctx.set_offline(False));shutil.copytree(args.new,root/"myFestival",dirs_exist_ok=True);p.reload()
    p.wait_for_function('(old)=>document.querySelector("meta[name=festibolt-build]").content!==old',arg=old_build)
    build=p.locator('meta[name=festibolt-build]').get_attribute('content')
    p.evaluate('async()=>{const reg=await navigator.serviceWorker.getRegistration();await reg.update()}')
    p.wait_for_function("""async(build)=>{
      const worker=navigator.serviceWorker.controller;if(!worker)return false;
      const ch=new MessageChannel(),reported=await new Promise(resolve=>{ch.port1.onmessage=e=>resolve(e.data);setTimeout(()=>resolve(null),300);worker.postMessage("FESTIBOLT_BUILD",[ch.port2])});
      const cache=await caches.open("festibolt-"+build);
      return reported===build&&!!(await cache.match(new URL("offline-meta.json",location.href).href));
    }""",arg=build,timeout=30000)
    assert snap()==before,(before,snap())
    assert p.evaluate('()=>!!fbPrepareBackup(fbBackupData())')
    (network_down.__setitem__(0,True) if args.webkit else ctx.set_offline(True));p.reload()
    assert p.locator('meta[name=festibolt-build]').get_attribute('content')==build,(build,p.locator('meta[name=festibolt-build]').get_attribute('content'))
    assert snap()==before
    assert not errors,errors
    print('OK migración',('WebKit: servidor 503' if args.webkit else 'Chromium: sin red'),old_build,'→',build,'sin pérdida de datos',flush=True)
    browser.close()
server.shutdown();tmp.cleanup()
