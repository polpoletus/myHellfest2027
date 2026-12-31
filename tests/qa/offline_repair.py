"""Private synthetic browser. Restore a missing module without resetting local state."""
from functools import partial
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from pathlib import Path
import threading,os
from playwright.sync_api import sync_playwright
class Handler(SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
 def do_GET(self):
  if self.path.startswith('/showradar.js?fb-build='):
   attempts.append(self.path)
   if broken:
    self.send_error(503);return
  super().do_GET()
attempts=[];broken=False
with ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory=str(Path(__file__).resolve().parents[2]/'myFestival'))) as server,sync_playwright() as w:
 threading.Thread(target=server.serve_forever,daemon=True).start()
 base=f'http://127.0.0.1:{server.server_port}/'
 b=w.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-proxy-server'])
 p=b.new_page(viewport={'width':320,'height':750},locale='es-ES')
 p.goto(base,wait_until='domcontentloaded')
 p.evaluate("navigator.serviceWorker.register('./sw.js')")
 p.wait_for_function('navigator.serviceWorker.controller!==null')
 p.evaluate("""async()=>{
  window.qaKey='festibolt-scope:%2F:'+FB_BUILD;
  const c=await caches.open(window.qaKey);
  if(!await c.delete('showradar.js'))throw Error('missing fixture');
  localStorage.setItem('qa.favorite','kept');
  window.note=document.createElement('p');
 }""")
 def check(prepare):
  return p.evaluate("async prepare=>{await fbOfflineStatus(note,prepare);return note.textContent}",prepare)
 def has_module():return p.evaluate("async()=>!!await (await caches.open(window.qaKey)).match('showradar.js')")
 assert not has_module()
 assert 'sin verificar' in check(False)
 broken=True
 assert 'sin verificar' in check(True) and not has_module()
 print('PASS failed download does not certify partial copy')
 broken=False
 assert 'Copia verificada' in check(True)
 assert has_module() and p.evaluate("localStorage.getItem('qa.favorite')")=='kept'
 print('PASS same-build repair')
 count=len(attempts)
 p.context.set_offline(True)
 assert 'Copia verificada' in check(True) and len(attempts)==count
 assert p.reload(wait_until='domcontentloaded').from_service_worker
 p.locator('fb-account form button').wait_for()
 assert not p.locator('main').first.is_visible()
 print('PASS offline recheck, reload and private gate')
 b.close()
