"""Prueba local de instalación con Chromium y HTTP. Sin cuentas ni servicios externos."""
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import os,threading,re
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
base=Path('myFestival')
build=re.search(r'const BUILD="(.+?)"',(base/'sw.js').read_text())[1]
broken=True
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*a):pass
 def do_GET(self):
  name=urlparse(self.path).path.strip('/')
  typ='text/html'
  if name=='':body=b'<!doctype html><title>local test</title>'
  elif name=='index.html':body=f'<!doctype html><meta name="festibolt-build" content="{build}"><script>/* test */</script></body></html>'.encode()
  elif name in {f.name for f in base.iterdir() if f.is_file()}:
   body=(base/name).read_bytes()
   if name=='account.js' and broken:body=body[:51]
   typ='application/javascript' if name.endswith('.js') else 'application/octet-stream'
  else:return self.send_error(404)
  self.send_response(200);self.send_header('Content-Type',typ);self.send_header('Cache-Control','no-store')
  self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
with ThreadingHTTPServer(('127.0.0.1',0),Handler) as server,sync_playwright() as pw:
 threading.Thread(target=server.serve_forever,daemon=True).start()
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,args=['--disable-background-networking','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
 p=b.new_page()
 p.goto('http://127.0.0.1:'+str(server.server_port)+'/')
 register="""async()=>{const r=await navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'}); const w=r.installing||r.active;
 if(!w)return 'redundant';
 return await new Promise(resolve=>{let timer=setTimeout(()=>resolve('timeout'),12000);
 const check=()=>{if(['activated','redundant'].includes(w.state)){clearTimeout(timer);resolve(w.state)}};
 w.addEventListener('statechange',check);check()})}"""
 assert p.evaluate(register)=='redundant'
 assert p.evaluate('caches.keys()')==[]
 print('PASS Chromium rechaza el módulo de 51 bytes antes de publicar la caché')
 broken=False
 assert p.evaluate(register)=='activated'
 p.wait_for_function('!!navigator.serviceWorker.controller')
 p.context.set_offline(True)
 info=p.evaluate("""async()=>{const r=await fetch('/account.js');return [r.status,(await r.arrayBuffer()).byteLength]}""")
 assert info==[200,(base/'account.js').stat().st_size],info
 print('PASS Chromium reintento íntegro y lectura offline',info)
 p.evaluate("""async()=>{const c=await caches.open((await caches.keys())[0]);await c.put('/account.js',new Response('bad',{headers:{'Content-Type':'application/javascript'}}))}""")
 state=p.evaluate("""()=>new Promise(resolve=>{const c=new MessageChannel();setTimeout(()=>resolve('timeout'),9000);c.port1.onmessage=e=>resolve(e.data);navigator.serviceWorker.controller.postMessage('FESTIBOLT_BUILD',[c.port2])})""")
 assert state is None,state
 print('PASS Chromium deja de certificar una caché dañada')
 b.close()
 server.shutdown()
