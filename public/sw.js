const CACHE='canto-ninho-v105-testes-layouts';
const CORE=['./','./apresentacao/','./icon-ninho-192.png','./manifest.webmanifest','./sync-core.js?v=24','./canto-audio.js'];
const OPTIONAL=['./images/curio-apresentacao.jpg'];
self.addEventListener('install',event=>{
 event.waitUntil(caches.open(CACHE).then(async cache=>{
  await cache.addAll(CORE);
  await Promise.allSettled(OPTIONAL.map(asset=>cache.add(asset)));
 }));
});
self.addEventListener('message',event=>{
 if(event.data?.type==='SKIP_WAITING')self.skipWaiting();
});
self.addEventListener('activate',event=>{
 event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('canto-ninho-')&&key!==CACHE)
  .map(key=>caches.delete(key)))).then(()=>self.clients.claim()));
});
async function trimRuntimeCache(cache){
 const keys=await cache.keys();
 if(keys.length>120)await Promise.all(keys.slice(0,keys.length-120).map(key=>cache.delete(key)));
}
self.addEventListener('fetch',event=>{
 const request=event.request,url=new URL(request.url);
 if(request.method!=='GET'||url.origin!==self.location.origin||url.pathname.startsWith('/api/'))return;
 if(url.pathname.endsWith('/versao-canto-ninho.json')||url.pathname.endsWith('/sw.js'))return;
 if(request.headers.has('range'))return;
 const isImage=/\.(png|jpe?g|webp|svg|ico)$/i.test(url.pathname);
 event.respondWith((async()=>{
  const cache=await caches.open(CACHE);
  if(isImage){
   const cached=await cache.match(request);
   if(cached){
    event.waitUntil(fetch(request).then(response=>{if(response.ok&&response.type==='basic')return cache.put(request,response.clone())}).catch(()=>{}));
    return cached;
   }
  }
  try{
   const response=await fetch(request,{signal:AbortSignal.timeout(request.mode==='navigate'?8000:15000)});
   if(response.ok&&response.type==='basic'){
    event.waitUntil(cache.put(request,response.clone()).then(()=>trimRuntimeCache(cache)).catch(()=>{}));
   }
   return response;
  }catch{
   const cached=await cache.match(request);
   if(cached)return cached;
   if(request.mode==='navigate')return (await cache.match(new URL('./',self.registration.scope)))||Response.error();
   return Response.error();
  }
 })());
});
function withAccountLock(operation){
 return self.navigator.locks?self.navigator.locks.request('canto-push-context',operation):operation();
}
async function validPushContext(data){
 if(!data||typeof data.account!=='string'||!['lembrete=agenda','lembrete=teste'].includes(data.hash))return false;
 try{
  const subscription=await self.registration.pushManager.getSubscription();
  if(!subscription)return false;
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(subscription.endpoint));
  const device=Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
  if(device!==data.device)return false;
  const response=await fetch(new URL('/api/push',self.location.origin),{
   method:'POST',credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(8000),
   headers:{'content-type':'application/json','x-canto-account':data.account},
   body:JSON.stringify({action:'status',endpoint:subscription.endpoint})
  });
  return response.ok&&(await response.json()).enabled===true;
 }catch{return false}
}
self.addEventListener('push',event=>{
 let data;
 try{data=event.data?.json();}catch{return;}
 event.waitUntil(withAccountLock(async()=>{
  if(!await validPushContext(data))return;
  const test=data.hash==='lembrete=teste';
  await self.registration.showNotification('Canto & Ninho',{
   body:test?'Notificação de teste':'Você tem um lembrete. Consulte a Agenda.',
   tag:test?'teste':'agenda',icon:'./icon-ninho-192.png',
   data:{hash:data.hash,account:data.account,device:data.device}
  });
 }));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 const data=event.notification.data;
 event.waitUntil(withAccountLock(async()=>{
  if(!await validPushContext(data))return;
  const target=new URL('./',self.registration.scope);
  if(data.hash==='lembrete=agenda')target.hash=data.hash;
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  const app=windows.find(client=>{
   const url=new URL(client.url);
   return url.origin===target.origin&&[target.pathname,target.pathname+'index.html'].includes(url.pathname);
  });
  if(app){
   await app.focus();
   if(target.hash)app.postMessage({reminder:data.hash,account:data.account});
  }else await self.clients.openWindow(target.href);
 }));
});
