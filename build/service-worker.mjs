export function serviceWorkerSource(cache,files){return `const CACHE=${JSON.stringify(cache)},FILES=${JSON.stringify(files)};
const critical=FILES.filter(f=>/\\.(?:js|css|html)$/.test(f));
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(CACHE),failed=[];
 await Promise.all(FILES.map(async file=>{try{const response=await fetch(new Request(file,{cache:'reload',redirect:'error'}));if(!response.ok)throw Error('HTTP '+response.status);if(file.endsWith('.js')&&!response.headers.get('content-type')?.includes('javascript'))throw Error('Invalid content');await cache.put(file,response);}catch{failed.push(file);}}));
 if(failed.some(f=>critical.includes(f))){await caches.delete(CACHE);throw Error('Incomplete application cache');}
 // Never replace a running editor underneath unsaved work. UI offers activation.
})()));
self.addEventListener('message',event=>{if(event.data?.type==='ACTIVATE')self.skipWaiting();});
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('guanlan-app-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{const url=new URL(event.request.url);if(event.request.method!=='GET'||url.origin!==self.location.origin||url.pathname.includes('/api/')||url.pathname==='/login')return;
 event.respondWith((async()=>{const cache=await caches.open(CACHE),navigate=event.request.mode==='navigate',saved=await cache.match(navigate?'./index.html':event.request);
 if(navigate){try{const response=await fetch(event.request);if(response.redirected||response.status===401||response.status===403)return response;return saved||response;}catch{if(saved)return saved;throw Error('Offline page unavailable');}}
 return saved||fetch(event.request);
 })());});
`;}
