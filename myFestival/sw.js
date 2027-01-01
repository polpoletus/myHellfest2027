/* FestiBolt offline shell. Only same-origin app assets are cached, never maps or tickets. */
const BUILD="season-20270101-20", ROOT=new URL("./",self.location.href);
// CacheStorage is origin-wide: isolate versions for each installed path.
const SCOPE_PREFIX="festibolt-scope:"+encodeURIComponent(ROOT.pathname)+":", LEGACY_PREFIX="festibolt-";
const CACHE=SCOPE_PREFIX+BUILD;
const scopedBuild=k=>k.startsWith(SCOPE_PREFIX)?k.slice(SCOPE_PREFIX.length):null;
const legacyBuild=k=>k.startsWith("festibolt-season-")?k.slice(LEGACY_PREFIX.length):null;
const cacheBuild=k=>scopedBuild(k)||legacyBuild(k);
const INDEX=new URL("index.html",ROOT).href, META=new URL("offline-meta.json",ROOT).href;
const FILES=["index.html","showradar.js","sync-engine.js","import-outbox.js","account.js","recovery-client.js","recovery-session.js","operations-contract.js","pilot-client.js","backup-import.js","manifest.json","festibolt.svg","festibolt-180.png","festibolt-192.png","festibolt-512.png"].map(p=>new URL(p,ROOT).href);
const version=b=>{const m=/^season-(\d{8})-(\d+)$/.exec(b||"");return m?[+m[1],+m[2]]:[0,0]};
const compare=(a,b)=>{const x=version(a),y=version(b);return x[0]-y[0]||x[1]-y[1]};
async function indexBuild(r){
 if(r?.status!==200||!(r.headers.get("content-type")||"").toLowerCase().includes("text/html"))return null;
 const html=await r.clone().text();
 // A truncated 200 response may contain the build marker but miss the boot script.
 if(!/<\/script>\s*<\/body>\s*<\/html>\s*$/i.test(html))return null;
 return html.match(/name="festibolt-build" content="([^"]+)"/)?.[1]||null
}
// Generated from the JS shipped with this worker. Never trust a checksum supplied by a download.
const EXPECTED_JS={
  "showradar.js": "6924b9b673e6b0fe2b72dba62baccaf2d4f961ea2cf4a779b78fd9ab3b631c2a",
  "sync-engine.js": "3c5a9f58e71c43f3e0d80547819d9684530201f8d1793a85dc483facd6e4fd41",
  "import-outbox.js": "704fbfd2612b0ed17f8ebc72c1d2c9063ee8815dc125b6b8e7adfa5b78b004e0",
  "account.js": "11e9ebbeec34b246985382e2183b9fc1716eb753a53ad5909bcc848f724c9dd2",
  "recovery-client.js": "1619d6c7f10a1842486cbf257130685ecebf7ad5368e193a6428c90d605e20a1",
  "recovery-session.js": "94dba259c1ddb9efb1dbf6f845fa2d70295f99a4718d62d9f6c860c4e60d213e",
  "operations-contract.js": "83402bd371c1a065252e838b47c68506996ec2b5a73c884eecf246939fd64d2f",
  "pilot-client.js": "a1d0630edac5ad276bdbddb6c2bfc0893900cdc778641d453cc74ad2c49b8b4b",
  "backup-import.js": "d69bf60cd72b9953f5d6e4dc1226cd7c250d8067a0690c4ca4f1d3f426fd5a37"
};
async function validModules(responses,expected,inventory=FILES){
 if(!expected||typeof expected!=="object")return false;
 const checks=inventory.map(async (url,i)=>{
  if(!url.endsWith(".js"))return true;
  const path=url.slice(ROOT.href.length),r=responses[i];
  if(!expected[path]||!r||r.status!==200||!/javascript|ecmascript/i.test(r.headers.get("content-type")||""))return false;
  const hash=await crypto.subtle.digest("SHA-256",await r.clone().arrayBuffer());
  return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("")===expected[path]
 });
 return (await Promise.all(checks)).every(Boolean)
}
async function complete(name,build){
 if(!(await caches.keys()).includes(name))return null;
 const required=compare(build,"season-20261229-16")<0 && build!==BUILD?FILES.filter(k=>!k.endsWith("/showradar.js")):FILES;
 const c=await caches.open(name),hits=await Promise.all([...required,META].map(k=>c.match(k)));
 if(!hits.every(Boolean))return null;
 try{
  const meta=await hits.at(-1).json();
  if(meta.build!==build||await indexBuild(hits[0])!==build)return null;
  // Older releases without a JS inventory keep their original fallback rules.
  if((build===BUILD||meta.modules)&&!await validModules(hits,build===BUILD?EXPECTED_JS:meta.modules,required))return null;
  return c
 }catch{return null}
}
async function fallback(){
 const current=await complete(CACHE,BUILD);if(current)return current;
 const others=(await caches.keys()).filter(k=>cacheBuild(k)&&k!==CACHE).sort((a,b)=>compare(cacheBuild(b),cacheBuild(a)));
 // Legacy names may contain another scope. Read only entries validated against this ROOT.
 for(const name of others){const c=await complete(name,cacheBuild(name));if(c)return c}return null
}
async function fillShell(){
 // Do not touch the previous shell, or an already complete copy of this build.
 if(!await complete(CACHE,BUILD)){
  const responses=[];for(const url of FILES){const fresh=new URL(url);fresh.searchParams.set("fb-build",BUILD);const r=await fetch(new Request(fresh,{cache:"no-store"}));if(r.redirected||r.status!==200)throw Error("Recurso de la versión no disponible");if(url.endsWith(".js")&&!/javascript|ecmascript/i.test(r.headers.get("content-type")||""))throw Error("Módulo no disponible");
  const body=await r.arrayBuffer();responses.push(new Response(body,{headers:{"Content-Type":r.headers.get("content-type")||"application/octet-stream"}}))}
  if(responses.some(r=>!r.ok)||await indexBuild(responses[0])!==BUILD)throw Error("La versión aún no está publicada completa");
  if(!await validModules(responses,EXPECTED_JS))throw Error("Módulo incompleto o de otra versión");
  const c=await caches.open(CACHE);
  await Promise.all(FILES.map((url,i)=>c.put(url,responses[i])));
  // Commit marker is written only after every shell asset is present.
  await c.put(META,new Response(JSON.stringify({build:BUILD,modules:EXPECTED_JS,savedAt:new Date().toISOString()}),{headers:{"Content-Type":"application/json"}}));
  if(!await complete(CACHE,BUILD))throw Error("Copia incompleta");
 }
}
let filling=null;
function ensureShell(){
 if(!filling)filling=fillShell().finally(()=>{filling=null});
 return filling
}
self.addEventListener("message",event=>{
 if(event.data?.type!=="FESTIBOLT_REPAIR"||event.data.build!==BUILD||!event.ports[0])return;
 // An update check alone never reinstalls an unchanged worker.
 event.waitUntil(ensureShell().then(()=>event.ports[0].postMessage(BUILD),()=>event.ports[0].postMessage(null)))
});
self.addEventListener("install",event=>event.waitUntil((async()=>{
 await ensureShell();
 await self.skipWaiting();
})()));
self.addEventListener("activate",event=>event.waitUntil((async()=>{
 if(!await complete(CACHE,BUILD))throw Error("Copia incompleta");
 await self.clients.claim();
 // Retain the previous complete shell. Never remove a newer installer’s cache.
 // Do not delete shared legacy caches: another installed scope may still need them.
 const prior=(await caches.keys()).filter(k=>scopedBuild(k)&&compare(scopedBuild(k),BUILD)<0).sort((a,b)=>compare(scopedBuild(b),scopedBuild(a)));
 let retained=false;for(const name of prior){if(!retained&&await complete(name,scopedBuild(name))){retained=true;continue}await caches.delete(name)}
})()));
self.addEventListener("message",event=>{if(event.data==="FESTIBOLT_BUILD")event.waitUntil((async()=>{event.ports[0]?.postMessage(await complete(CACHE,BUILD)?BUILD:null)})())});
self.addEventListener("fetch",event=>{
 const url=new URL(event.request.url);if(event.request.method!=="GET"||url.origin!==ROOT.origin||!url.pathname.startsWith(ROOT.pathname))return;
 if(event.request.mode==="navigate"&&(url.pathname===ROOT.pathname||url.pathname===new URL(INDEX).pathname)){
  event.respondWith((async()=>{
   const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),3500);let r;
   try{r=await fetch(event.request,{cache:"no-store",signal:controller.signal});
    if(r.redirected||r.status===401||r.status===403)return r;const b=await indexBuild(r);
    // Do not mix newer HTML with scripts held by an older active worker.
    if(b===BUILD&&await complete(CACHE,BUILD))return r;
   }catch{}finally{clearTimeout(timeout)}
   const c=await fallback();if(c)return await c.match(INDEX);
   return r?.redirected||r?.status===401||r?.status===403?r:Response.error()
  })());return
 }
 if(FILES.includes(url.href)){event.respondWith((async()=>{const c=await fallback();return (c&&await c.match(url.href))||fetch(event.request)})())}
});
