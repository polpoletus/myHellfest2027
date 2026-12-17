const CACHE="myfestival-shell-v5";
const ROOT=new URL("./",self.location.href);
const INDEX=new URL("index.html",ROOT).href;
self.addEventListener("install",event=>{
 event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll([INDEX,new URL("manifest.json",ROOT).href,new URL("icon.svg",ROOT).href,...[180,192,512].map(n=>new URL(`icon-m-${n}.png`,ROOT).href)].map(url=>new Request(url,{cache:"reload"})))).then(()=>self.skipWaiting()));
});
self.addEventListener("activate",event=>{
 event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("myfestival-shell-")&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener("fetch",event=>{
 const url=new URL(event.request.url);
 if(event.request.method!=="GET"||url.origin!==ROOT.origin||!url.pathname.startsWith(ROOT.pathname))return;
 if(event.request.mode==="navigate"){
  event.respondWith(fetch(event.request,{cache:"no-store"}).then(response=>{if(response.ok){const clone=response.clone();event.waitUntil(caches.open(CACHE).then(cache=>cache.put(INDEX,clone)));}return response;}).catch(()=>caches.open(CACHE).then(cache=>cache.match(INDEX)).then(response=>response||Response.error())));
  return;
 }
 if(["manifest.json","icon.svg","icon-m-180.png","icon-m-192.png","icon-m-512.png"].some(name=>url.href===new URL(name,ROOT).href)){
  event.respondWith(caches.match(event.request).then(response=>response||fetch(event.request)));
 }
});
