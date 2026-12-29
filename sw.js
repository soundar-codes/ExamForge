const CACHE='examforge-browser-runtime-v1';
const CDN=[
  ['cdn.jsdelivr.net','/npm/sql.js@1.13.0/dist/'],
  ['cdn.jsdelivr.net','/npm/pyodide@0.27.7/'],
  ['cdn.jsdelivr.net','/npm/monaco-editor@0.52.2/'],
  ['felixhao28.github.io','/JSCPP/dist/'],
  ['dfabric.github.io','/browser-tools/apps/doppio/']
];
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.protocol!=='https:'||!CDN.some(([h,p])=>u.hostname===h&&u.pathname.startsWith(p)))return;
  const operation=(async()=>{
    const cache=await caches.open(CACHE).catch(()=>null);
    const hit=await cache?.match(e.request);if(hit)return {response:hit};
    const response=await fetch(e.request);
    if(!cache||(!response.ok&&response.type!=='opaque'))return {response};
    // Stream to worker while saving a clone; do not block runtime download progress.
    const clone=response.clone();
    const store=cache.put(e.request,clone).then(async()=>{
      const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});
      clients.forEach(c=>c.postMessage({type:'cached'}));
    }).catch(()=>{});
    return {response,store};
  })();
  e.respondWith(operation.then(x=>x.response));
  e.waitUntil(operation.then(x=>x.store).catch(()=>{}));
});
