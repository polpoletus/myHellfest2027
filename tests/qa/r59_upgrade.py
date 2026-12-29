"""Actual old/new HTML, modules and service workers, on localhost only.
Run from the candidate repo root: python tests/qa/r59_upgrade.py /path/to/old/myFestival
No credentials or real user data.
"""
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import os,threading,re,sys,hashlib
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

old=Path(sys.argv[1]); new=Path('myFestival')
def build(path):return re.search(r'const BUILD="([^"]+)"',(path/'sw.js').read_text())[1]
old_build,new_build=build(old),build(new)
assert old_build!=new_build
def digest(path): return hashlib.sha256((path/'account.js').read_bytes()).hexdigest()
old_sha,new_sha=digest(old),digest(new)
assert old_sha!=new_sha
state={'new':False,'stale':False}
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*a):pass
 def do_GET(self):
  name=urlparse(self.path).path.strip('/') or 'index.html'
  folder=(new if state['new'] else old)
  if name=='account.js' and state['stale']:folder=old
  file=folder/name
  if not file.is_file() or file.parent!=folder:return self.send_error(404)
  body=file.read_bytes()
  typ={'html':'text/html','js':'application/javascript','png':'image/png','svg':'image/svg+xml','json':'application/json'}.get(name.split('.')[-1],'application/octet-stream')
  self.send_response(200);self.send_header('Content-Type',typ);self.send_header('Cache-Control','no-store');self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
report="""async()=>{const r=await navigator.serviceWorker.getRegistration();const w=r?.active;if(!w)return null;
 return await new Promise(resolve=>{const c=new MessageChannel();setTimeout(()=>resolve(null),5000);c.port1.onmessage=e=>resolve(e.data);w.postMessage('FESTIBOLT_BUILD',[c.port2])})}"""
sha="""async()=>{const r=await fetch('/account.js');return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await r.arrayBuffer())),n=>n.toString(16).padStart(2,'0')).join('')}"""
update="""async()=>{const r=await navigator.serviceWorker.getRegistration();const seen=new Promise(resolve=>{
 const timer=setTimeout(()=>resolve('timeout'),20000);
 r.addEventListener('updatefound',()=>{const w=r.installing;if(!w)return;
 const check=()=>{if(['activated','redundant'].includes(w.state)){clearTimeout(timer);resolve(w.state)}};w.addEventListener('statechange',check);check()
 },{once:true})});await r.update();return await seen}"""
with ThreadingHTTPServer(('127.0.0.1',0),Handler) as server,sync_playwright() as pw:
 threading.Thread(target=server.serve_forever,daemon=True).start()
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,args=['--disable-background-networking','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
 p=b.new_page()
 p.goto(f'http://127.0.0.1:{server.server_port}/',wait_until='domcontentloaded')
 p.locator('fb-account form button').wait_for()
 p.wait_for_function('!!navigator.serviceWorker.controller',timeout=20000)
 assert p.evaluate(report)==old_build
 assert p.evaluate(sha)==old_sha
 p.evaluate("localStorage.setItem('test-r59-marker','synthetic-preserved')")
 print('PASS versión anterior real y módulo cuenta original')
 state.update(new=True,stale=True)
 assert p.evaluate(update)=='redundant'
 assert p.evaluate(report)==old_build
 p.context.set_offline(True)
 p.reload(wait_until='domcontentloaded')
 p.locator('fb-account form button').wait_for()
 assert p.locator('meta[name=festibolt-build]').get_attribute('content')==old_build
 assert p.evaluate(sha)==old_sha
 assert p.evaluate("localStorage.getItem('test-r59-marker')")=='synthetic-preserved'
 print('PASS actualización parcial rechazada; recarga offline de versión anterior real')
 p.context.set_offline(False)
 state['stale']=False
 # Reload may start a retry; wait for its result or explicitly request one.
 try:
  result=p.evaluate(update)
  assert result=='activated',result
 except Exception:
  assert p.evaluate(report)==new_build
 assert p.evaluate(report)==new_build
 p.context.set_offline(True)
 p.reload(wait_until='domcontentloaded')
 p.locator('fb-account form button').wait_for()
 assert p.locator('meta[name=festibolt-build]').get_attribute('content')==new_build
 assert p.evaluate(sha)==new_sha
 assert p.evaluate("localStorage.getItem('test-r59-marker')")=='synthetic-preserved'
 assert not p.locator('main').first.is_visible()
 print('PASS reintento íntegro; HTML y módulo nuevos reales offline; marcador local conservado, login sigue bloqueado sin conexión')
 b.close()
 server.shutdown()
