from pathlib import Path
import argparse
from playwright.sync_api import sync_playwright
parser=argparse.ArgumentParser(description='Regresión de la barra responsiva de Festivales')
parser.add_argument('html',type=Path)
parser.add_argument('--chromium',type=Path)
parser.add_argument('--webkit',type=Path)
args=parser.parse_args()
html=args.html.read_bytes()
with sync_playwright() as pw:
 for name,engine,exe in ([('WebKit',pw.webkit,args.webkit)] if args.webkit else [('Chromium',pw.chromium,args.chromium)]):
  b=engine.launch(**({'executable_path':str(exe)} if exe else {}))
  for width in [1325,801,701,700,390,320]:
   c=b.new_context(viewport={'width':width,'height':844},locale='es-ES',is_mobile=width<=700,has_touch=width<=700)
   c.route('**/*',lambda route:route.fulfill(body=html,content_type='text/html') if route.request.resource_type=='document' else route.abort())
   p=c.new_page();errs=[];p.on('pageerror',lambda e:errs.append(str(e)))
   p.goto('https://festibolt.invalid/myFestival/?view=festivalList')
   p.wait_for_selector('.fb-festival-quick button')
   result=p.evaluate('''()=>{const r=e=>{const b=e.getBoundingClientRect();return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]};const t=document.querySelector(".festival-toolbar"),q=t.querySelector(".fb-festival-quick");return {search:r(t.querySelector("input")),actions:[...q.children].map(r),panel:r(t.querySelector("details")),toolbar:r(t),overflow:t.scrollWidth>t.clientWidth,bodyOverflow:document.documentElement.scrollWidth>innerWidth}}''')
   a=result['actions'];s=result['search'];assert len(set(x[1] for x in a))==1,result
   if width>700:assert s[1]==a[0][1] and s[0]+s[2]<a[0][0],result
   else:assert s[1]+s[3]<a[0][1],result
   assert not result['overflow'] and not result['bodyOverflow'] and all(x[3]>=44 for x in a),result
   clipped=p.evaluate("""()=>[...document.querySelectorAll('.festival-card-art')].filter(e=>{const b=e.getBoundingClientRect(),t=e.querySelector('.festival-wordmark').getBoundingClientRect();return t.bottom>b.bottom-15||t.right>b.right}).map(e=>e.innerText)""")
   assert not clipped,(width,clipped)
   p.locator('.fb-festival-quick button').nth(1).click();assert p.locator('.fb-festival-quick button').nth(1).get_attribute('aria-pressed')=='true'
   p.locator('.fb-festival-quick button').nth(0).click()
   p.locator('.fb-festival-filter-panel summary').first.click();assert p.locator('.fb-festival-filter-panel').get_attribute('open') is not None
   p.locator('.fb-festival-filter-panel select').nth(0).select_option('family:rock')
   assert 'Rock' in p.locator('.festival-result-count').inner_text()
   p.locator('.fb-festival-quick button').nth(2).click();assert p.locator('dialog[open]').is_visible()
   assert not errs,errs
   print(name,width,'OK',result,flush=True);c.close()
  b.close()
