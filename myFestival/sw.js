/* FestiBolt offline shell. Only same-origin app assets are cached, never maps or tickets. */
const BUILD="season-20261223-5", CACHE="festibolt-"+BUILD, ROOT=new URL("./",self.location.href);
const INDEX=new URL("index.html",ROOT).href, META=new URL("offline-meta.json",ROOT).href;
const FILES=["index.html","manifest.json","festibolt.svg","festibolt-180.png","festibolt-192.png","festibolt-512.png"].map(p=>new URL(p,ROOT).href);
const version=b=>{const m=/^season-(\d{8})-(\d+)$/.exec(b||"");return m?[+m[1],+m[2]]:[0,0]};
const compare=(a,b)=>{const x=version(a),y=version(b);return x[0]-y[0]||x[1]-y[1]};
async function indexBuild(r){if(!r?.ok||!(r.headers.get("content-type")||"").includes("text/html"))return null;return (await r.clone().text()).match(/name="festibolt-build" content="([^"]+)"/)?.[1]||null}
async function complete(name,build){
 if(!(await caches.keys()).includes(name))return null;
 const c=await caches.open(name),hits=await Promise.all([...FILES,META].map(k=>c.match(k)));
 if(!hits.every(Boolean))return null;
 try{const meta=await hits.at(-1).json();if(meta.build!==build||await indexBuild(hits[0])!==build)return null;return c}catch{return null}
}
async function fallback(){
 const current=await complete(CACHE,BUILD);if(current)return current;
 const others=(await caches.keys()).filter(k=>k.startsWith("festibolt-season-")&&k!==CACHE).sort((a,b)=>compare(b.slice(10),a.slice(10)));
 for(const name of others){const c=await complete(name,name.slice(10));if(c)return c}return null
}
self.addEventListener("install",event=>event.waitUntil((async()=>{
 // Do not touch the previous shell, or an already complete copy of this build.
 if(!await complete(CACHE,BUILD)){
  const responses=[];for(const url of FILES){const fresh=new URL(url);fresh.searchParams.set("fb-build",BUILD);const r=await fetch(new Request(fresh,{cache:"no-store"}));if(!r.ok)throw Error("Recurso de la versión no disponible");const body=await r.arrayBuffer();responses.push(new Response(body,{headers:{"Content-Type":r.headers.get("content-type")||"application/octet-stream"}}))}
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
 const prior=(await caches.keys()).filter(k=>k.startsWith("festibolt-season-")&&compare(k.slice(10),BUILD)<0).sort((a,b)=>compare(b.slice(10),a.slice(10)));
 let retained=false;for(const name of prior){if(!retained&&await complete(name,name.slice(10))){retained=true;continue}await caches.delete(name)}
})()));
self.addEventListener("message",event=>{if(event.data==="FESTIBOLT_BUILD")event.waitUntil((async()=>{event.ports[0]?.postMessage(await complete(CACHE,BUILD)?BUILD:null)})())});
self.addEventListener("fetch",event=>{
 const url=new URL(event.request.url);if(event.request.method!=="GET"||url.origin!==ROOT.origin||!url.pathname.startsWith(ROOT.pathname))return;
 if(event.request.mode==="navigate"&&(url.pathname===ROOT.pathname||url.pathname===new URL(INDEX).pathname)){
  event.respondWith((async()=>{
   const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),3500);let r;
   try{r=await fetch(event.request,{cache:"no-store",signal:controller.signal});
    const b=await indexBuild(r);
    // A CDN can still serve the old HTML while the new worker is active.
    if(b&&compare(b,BUILD)>=0)return r;
   }catch{}finally{clearTimeout(timeout)}
   const c=await fallback();if(c)return await c.match(INDEX);
   return r||Response.error()
  })());return
 }
 if(FILES.includes(url.href)){event.respondWith((async()=>{const c=await fallback();return (c&&await c.match(url.href))||fetch(event.request)})())}
});
