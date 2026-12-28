/* FestiBolt offline shell. Only same-origin app assets are cached, never maps or tickets. */
const BUILD="season-20261228-7", ROOT=new URL("./",self.location.href);
// CacheStorage is origin-wide: isolate versions for each installed path.
const SCOPE_PREFIX="festibolt-scope:"+encodeURIComponent(ROOT.pathname)+":", LEGACY_PREFIX="festibolt-";
const CACHE=SCOPE_PREFIX+BUILD;
const scopedBuild=k=>k.startsWith(SCOPE_PREFIX)?k.slice(SCOPE_PREFIX.length):null;
const legacyBuild=k=>k.startsWith("festibolt-season-")?k.slice(LEGACY_PREFIX.length):null;
const cacheBuild=k=>scopedBuild(k)||legacyBuild(k);
const INDEX=new URL("index.html",ROOT).href, META=new URL("offline-meta.json",ROOT).href;
const FILES=["index.html","sync-engine.js","import-outbox.js","account.js","recovery-client.js","recovery-session.js","operations-contract.js","pilot-client.js","backup-import.js","manifest.json","festibolt.svg","festibolt-180.png","festibolt-192.png","festibolt-512.png"].map(p=>new URL(p,ROOT).href);
const version=b=>{const m=/^season-(\d{8})-(\d+)$/.exec(b||"");return m?[+m[1],+m[2]]:[0,0]};
const compare=(a,b)=>{const x=version(a),y=version(b);return x[0]-y[0]||x[1]-y[1]};
async function indexBuild(r){
 if(r?.status!==200||!(r.headers.get("content-type")||"").toLowerCase().includes("text/html"))return null;
 const html=await r.clone().text();
 // A truncated 200 response may contain the build marker but miss the boot script.
 if(!/<\/script>\s*<\/body>\s*<\/html>\s*$/i.test(html))return null;
 return html.match(/name="festibolt-build" content="([^"]+)"/)?.[1]||null
}
async function complete(name,build){
 if(!(await caches.keys()).includes(name))return null;
 const c=await caches.open(name),hits=await Promise.all([...FILES,META].map(k=>c.match(k)));
 if(!hits.every(Boolean))return null;
 try{const meta=await hits.at(-1).json();if(meta.build!==build||await indexBuild(hits[0])!==build)return null;return c}catch{return null}
}
async function fallback(){
 const current=await complete(CACHE,BUILD);if(current)return current;
 const others=(await caches.keys()).filter(k=>cacheBuild(k)&&k!==CACHE).sort((a,b)=>compare(cacheBuild(b),cacheBuild(a)));
 // Legacy names may contain another scope. Read only entries validated against this ROOT.
 for(const name of others){const c=await complete(name,cacheBuild(name));if(c)return c}return null
}
self.addEventListener("install",event=>event.waitUntil((async()=>{
 // Do not touch the previous shell, or an already complete copy of this build.
 if(!await complete(CACHE,BUILD)){
  const responses=[];for(const url of FILES){const fresh=new URL(url);fresh.searchParams.set("fb-build",BUILD);const r=await fetch(new Request(fresh,{cache:"no-store"}));if(r.status!==200)throw Error("Recurso de la versión no disponible");if(url.endsWith(".js")&&!/javascript|ecmascript/i.test(r.headers.get("content-type")||""))throw Error("Módulo no disponible");
  const body=await r.arrayBuffer();responses.push(new Response(body,{headers:{"Content-Type":r.headers.get("content-type")||"application/octet-stream"}}))}
  if(responses.some(r=>!r.ok)||await indexBuild(responses[0])!==BUILD)throw Error("La versión aún no está publicada completa");
  const c=await caches.open(CACHE);
  await Promise.all(FILES.map((url,i)=>c.put(url,responses[i])));
  // Commit marker is written only after every shell asset is present.
  await c.put(META,new Response(JSON.stringify({build:BUILD,savedAt:new Date().toISOString()}),{headers:{"Content-Type":"application/json"}}));
  if(!await complete(CACHE,BUILD))throw Error("Copia incompleta");
 }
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
    // A CDN can still serve the old HTML while the new worker is active.
    if(b&&compare(b,BUILD)>=0)return r;
   }catch{}finally{clearTimeout(timeout)}
   const c=await fallback();if(c)return await c.match(INDEX);
   return r?.redirected||r?.status===401||r?.status===403?r:Response.error()
  })());return
 }
 if(FILES.includes(url.href)){event.respondWith((async()=>{const c=await fallback();return (c&&await c.match(url.href))||fetch(event.request)})())}
});
