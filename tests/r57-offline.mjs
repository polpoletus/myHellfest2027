// From repo root, Node 22+. Uses the real worker and JS, a fake cache and synthetic HTML.
import {readFileSync as read} from 'node:fs';
import {webcrypto} from 'node:crypto';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const source=read('myFestival/sw.js','utf8'),build=/const BUILD="([^"]+)"/.exec(source)[1],root='https://local.invalid/myFestival/';
const files=JSON.parse(source.match(/const FILES=(\[[^\]]+\])/)[1]);
const html=v=>'<!doctype html><meta name="festibolt-build" content="'+v+'"><script>/* test */</script></body></html>';
const resp=(body,type='application/javascript')=>new Response(body,{status:200,headers:{'Content-Type':type}});
const db=new Map(),caches={keys:async()=>[...db.keys()],delete:async k=>db.delete(k),open:async k=>{
 if(!db.has(k))db.set(k,new Map());
 const m=db.get(k);return {match:async u=>m.get(u)?.clone(),put:async(u,r)=>m.set(u,r.clone())}}};
const prefix='festibolt-scope:'+encodeURIComponent('/myFestival/')+':';
function worker(v,sourceText=source){
 const handler={},net={truncated:'',offline:false,served:v,validPrefix:false,skipped:0};
 const self={location:{href:root+'sw.js'},addEventListener:(k,fn)=>handler[k]=fn,skipWaiting:async()=>net.skipped++,clients:{claim:async()=>{}}};
 async function fetch(req){
  if(net.offline)throw Error('offline');
  const fn=new URL(req.url).pathname.split('/').pop();
  if(!fn||fn==='index.html')return resp(html(net.served),'text/html');
  const body=read('myFestival/'+fn);
  if(fn===net.truncated)return resp(net.validPrefix?'/* short but valid */':body.subarray(0,51));
  return resp(body,fn.endsWith('.js')?'application/javascript':'application/octet-stream')
 }
 vm.runInNewContext(sourceText.replace('const BUILD="'+build+'"','const BUILD="'+v+'"'),{self,crypto:webcrypto,caches,fetch,URL,Request,Response,AbortController,setTimeout,clearTimeout});
 async function run(type,args={}){let reply;handler[type]({respondWith:p=>reply=p,waitUntil:p=>reply=p,...args});return reply}
 return {net,run,get:path=>run('fetch',{request:path?new Request(root+path):{url:root,mode:'navigate',method:'GET'}}),async report(){let result;await run('message',{data:'FESTIBOLT_BUILD',ports:[{postMessage:b=>result=b}]});return result}}
}
const prev='season-20261227-6',a=worker(prev);
await a.run('install');await a.run('activate');
const b=worker(build);b.net.truncated='account.js';
if(process.argv.includes('--original')){
 await b.run('install');await b.run('activate');b.net.offline=true;
 const len=(await (await b.get('account.js')).arrayBuffer()).byteLength;
 assert.equal(len,51);assert.equal(await b.report(),build);
 console.log('REPRO 200 JS · cuenta servida offline',len,'de',read('myFestival/account.js').length,'bytes. Versión certificada',build);
 process.exit(0);
}
for(const fn of files.filter(x=>x.endsWith('.js'))){
 b.net.truncated=fn;
 await assert.rejects(b.run('install'),/Módulo incompleto/);
 assert.equal(b.net.skipped,0);assert(!db.has(prefix+build));assert.equal(await b.report(),null);
 console.log('PASS 200 truncado rechazado',fn)
}
b.net.validPrefix=true;await assert.rejects(b.run('install'));assert(!db.has(prefix+build));
console.log('PASS JavaScript corto sintácticamente válido');
a.net.served=build;
assert.equal(await (await a.get('')).text(),html(prev));
a.net.offline=true;assert.equal(await (await a.get('')).text(),html(prev));assert.equal(await (await a.get('account.js')).text(),read('myFestival/account.js','utf8'));
console.log('PASS HTML nuevo sin módulos listos no se mezcla con la versión activa');
b.net.truncated='';await b.run('install');await b.run('activate');assert.equal(await b.report(),build);assert.equal(b.net.skipped,1);b.net.offline=true;
assert.equal(await (await b.get('')).text(),html(build));
console.log('PASS reintento completo y lectura offline');
const active=db.get(prefix+build);
active.set(root+'account.js',resp('/* truncated */'));assert.equal(await b.report(),null);
assert.equal(await (await b.get('')).text(),html(prev));
assert.equal(await (await b.get('account.js')).text(),read('myFestival/account.js','utf8'));
console.log('PASS caché actual dañada y recuperación de la versión anterior');
b.net.offline=false;b.net.truncated='account.js';
await assert.rejects(b.run('install'));assert.equal(await b.report(),null);
b.net.truncated='';await b.run('install');assert.equal(await b.report(),build);
console.log('PASS instalación sobre caché dañada y recuperación sin pérdida de la versión de reserva');
