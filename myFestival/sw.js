/* FestiBolt offline shell. Only same-origin app assets are cached, never maps or tickets. */
const BUILD="season-20261222-10", CACHE="festibolt-"+BUILD, ROOT=new URL("./",self.location.href);
const INDEX=new URL("index.html",ROOT).href, META=new URL("offline-meta.json",ROOT).href;
const FILES=["index.html","manifest.json","festibolt.svg","festibolt-180.png","festibolt-192.png","festibolt-512.png"].map(p=>new URL(p,ROOT).href);
const MARKER='name="festibolt-build" content="'+BUILD+'"';
async function validIndex(response){return response&&response.ok&&(response.headers.get("content-type")||"").includes("text/html")&&(await response.clone().text()).includes(MARKER)}
self.addEventListener("install",event=>event.waitUntil((async()=>{
 const cache=await caches.open(CACHE);
 try{const responses=await Promise.all(FILES.map(url=>fetch(new Request(url,{cache:"reload"}))));if(responses.some(r=>!r.ok)||!await validIndex(responses[0]))throw Error("La versión aún no está publicada completa");await Promise.all(FILES.map((url,i)=>cache.put(url,responses[i])));await cache.put(META,new Response(JSON.stringify({build:BUILD,savedAt:new Date().toISOString()}),{headers:{"Content-Type":"application/json"}}));await self.skipWaiting()}catch(e){await caches.delete(CACHE);throw e}
})()));
self.addEventListener("activate",event=>event.waitUntil((async()=>{
 const cache=await caches.open(CACHE);if(!await cache.match(META))return;
 // Retain one prior cache until activation is complete; remove only known app caches.
 await Promise.all((await caches.keys()).filter(k=>k!==CACHE&&(k.startsWith("myfestival-shell-")||k.startsWith("festibolt-season-"))).map(k=>caches.delete(k)));await self.clients.claim()
})()));
self.addEventListener("fetch",event=>{
 const url=new URL(event.request.url);if(event.request.method!=="GET"||url.origin!==ROOT.origin||!url.pathname.startsWith(ROOT.pathname))return;
 if(event.request.mode==="navigate"&&(url.pathname===ROOT.pathname||url.pathname===new URL(INDEX).pathname)){
  event.respondWith((async()=>{const cache=await caches.open(CACHE),controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),3500);try{const r=await fetch(event.request,{cache:"no-cache",signal:controller.signal});if(r.ok)return r;return (await cache.match(INDEX))||r}catch(e){return (await cache.match(INDEX))||Response.error()}finally{clearTimeout(timeout)}})());return
 }
 if(FILES.includes(url.href)){event.respondWith((async()=>{const cache=await caches.open(CACHE);return (await cache.match(url.href))||fetch(event.request)})())}
});
