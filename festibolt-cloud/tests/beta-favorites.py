# Ejecutar con beta-server.mjs en 127.0.0.1:4179 y FB_PUBLISHABLE_KEY=sb_publishable_mock. Requiere Playwright Python.
from playwright.sync_api import sync_playwright
rows=[]
def mock(route):
 req=route.request
 n=req.url.split('/')[-1]
 if n.startswith('token'):d={'access_token':'test','user':{'id':'72000000-0000-4000-8000-000000000001'}}
 elif n.endswith('epoch'):d={'epoch':'72000000-0000-4000-8000-000000000002'}
 elif n.endswith('pull_v2'):d={'items':rows[int(req.post_data_json['p_after']):],'next_cursor':str(len(rows)),'has_more':False}
 elif n.endswith('write_v2'):
  p=req.post_data_json
  assert p['p_payload']=={'favorite':True}
  d=dict(revision='1',seq='1',deleted=False)
  rows.append(dict(**d,kind=p['p_kind'],record_key=p['p_record_key'],payload=p['p_payload']))
  d['status']='applied'
 else: return route.abort()
 route.fulfill(json=d)
with sync_playwright() as w:
 b=w.chromium.launch(executable_path=__import__('os').getenv('CHROMIUM'),args=['--no-sandbox'])
 for i in range(2):
  p=b.new_page(viewport={'width':390,'height':820});p.set_default_timeout(3000)
  p.on('pageerror',lambda e: print(e));p.route('https://*.supabase.co/**',mock)
  p.goto('http://127.0.0.1:4179/',wait_until='domcontentloaded')
  p.evaluate("document.querySelectorAll('dialog').forEach(d=>d.close())")
  p.locator('fb-beta summary').first.click()
  p.get_by_placeholder('Correo QA').fill('qa@example.invalid');p.get_by_placeholder('Contraseña').fill('dummy')
  if not i:k=p.evaluate("()=>{let k=[...registry.keys()][0];saveGlobal(k,{favorite:true,artistNotes:'private'});return k}")
  def click(t):
   p.locator('#qaActions button').filter(has_text=t).first.click()
   p.wait_for_function("!document.querySelector('fb-beta').shadowRoot.querySelector('details').inert")
   print(p.locator('fb-beta details').first.inner_text()[-240:])
  click('Entrar y')
  if not i:
   p.context.set_offline(True);click('Preparar envío');p.context.set_offline(False);click('Enviar siguiente');assert len(rows)==1
  else:
   click('Aplicar nube');assert p.evaluate('k=>globalPrefs(k).favorite',k)
