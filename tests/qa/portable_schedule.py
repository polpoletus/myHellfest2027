"""Synthetic beta regression; no network to real services; fixed date of catalogue cut."""
from pathlib import Path
from tempfile import TemporaryDirectory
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

 for lang,width in [('es',320),('en',1280),('ca',360),('fr',390)]:
  p=b.new_page(viewport={'width':width,'height':820},locale=lang);p.context.route('**/*',intercept);p.on('pageerror',lambda e:errors.append(str(e)))
  p.set_default_timeout(12000);p.add_init_script('localStorage.setItem("festibolt.language.v1","'+lang+'")')
  p.goto(base,wait_until='domcontentloaded');p.locator('fb-account input').first.fill('qa@example.invalid');p.locator('fb-account input[type=password]').fill('synthetic');p.locator('fb-account form button').click();p.locator('main').first.wait_for()
  if p.locator('dialog[open]').count():p.keyboard.press('Escape')
  p.evaluate("""()=>{
    const f=catalog.find(f=>f.id==='hellfest-2027');
    state.events[f.id]={};
    fbDrawLive(f);
    if(!document.getElementById('fb-portable').disabled||fbPortableSchedule(f)!==null)throw Error('empty');
    const sample={name:'QA <img src=x>',day:'2027-06-18',start:'23:30',end:'00:30',stage:'A',timeSource:'Programa oficial'};
    const gig={...f,name:'QA & friends',lineup:[
      {...sample,id:'a',performanceTitle:'First'},
      {...sample,id:'b',performanceTitle:'Second',stage:'B',start:'01:00',end:'02:00'},
      {...sample,id:'c',name:'PrivateSkip'},
      {...sample,id:'d',name:'PrivateSkip2',status:'unannounced'},
      {...sample,id:'e',name:'Awaiting',start:'',end:'',day:'',stage:''},
      {...sample,id:'h',name:'Earlier',start:'12:00',end:'',day:'2027-06-17'}
    ]};
    state.events[f.id]=Object.fromEntries(gig.lineup.map(b=>[b.id,{priority:b.id==='c'?'maybe':b.id==='a'?'must':'yes',notes:'PrivateNote'}]));
    if(fbPortableSchedule(gig).includes('23:30'))throw Error('sample times');
    state.events.qa=state.events[f.id];
    fbDrawLive({...gig,id:'qa'});
  }""")
  button=p.locator('#fb-portable')
  assert button.get_attribute('aria-describedby')=='fb-portable-hint' and button.inner_text().startswith(dict(es='Descargar',en='Download',ca='Baixa',fr='Télécharger')[lang])
  assert button.evaluate('e=>e.getBoundingClientRect().right<=innerWidth+1&&e.clientWidth>=e.scrollWidth-1')
  p.context.set_offline(True)
  button.focus()
  with p.expect_download() as job:p.keyboard.press('Enter')
  file=job.value
  assert file.suggested_filename=='FestiBolt-qa.html'
  with TemporaryDirectory() as tmp:
   path=Path(tmp)/file.suggested_filename
   file.save_as(path)
   p.close()
   html=path.read_text()
   assert all(word not in html for word in ('Private','synthetic','qa@example','<img','<script','http://','https://'))
   page=b.new_page(viewport={'width':width,'height':750})
   page.context.set_offline(True)
   page.goto(path.as_uri())
   assert page.locator('html').get_attribute('lang')==lang
   assert page.locator('h2').count()==3
   items=page.locator('li').all_inner_texts()
   assert len(items)==4 and all(name in r for name,r in zip(('Earlier','First','Second','Awaiting'),items))
   assert '23:30–00:30' in items[1] and '01:00–02:00' in items[2] and '<img src=x>' in items[2]
   assert dict(es="día siguiente",en="next day",fr="lendemain",ca="dia següent")[lang] in items[2]
   assert items[0].splitlines()[-1]!=items[-1].splitlines()[-1]
   assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
   print('PASS',lang,width,items[0],items[-1],page.locator('h2').last.inner_text())
   page.close()
 assert not errors,errors
 b.close()
