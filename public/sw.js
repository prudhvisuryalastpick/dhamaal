// keeps the last good copy, so same-room games work without internet
const C='app-f4705166',F=["/", "/app.webmanifest", "/icon-192.png", "/f/baloo-2-latin-500-normal.woff2", "/f/baloo-2-latin-700-normal.woff2", "/f/baloo-2-latin-800-normal.woff2", "/f/baloo-2-latin-ext-500-normal.woff2", "/f/baloo-2-latin-ext-700-normal.woff2", "/f/baloo-2-latin-ext-800-normal.woff2"];
addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(F)).then(()=>skipWaiting())));
addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))).then(()=>clients.claim())));
addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin||u.pathname.startsWith('/room/'))return;
  if(e.request.mode==='navigate')return e.respondWith(fetch(e.request).then(r=>{if(r.ok){const k=r.clone();if(u.pathname==='/')caches.open(C).then(c=>c.put('/',k))}return r}).catch(()=>caches.match('/')));
  e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request).then(r=>{if(r.ok&&u.pathname.startsWith('/f/')){const k=r.clone();caches.open(C).then(c=>c.put(e.request,k))}return r})))});
