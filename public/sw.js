const CACHE='canto-ninho-v166-apresentacao-e-login-documentos-prazos';
const ASSETS=['./','./index.html','./canto-ninho.css?v=166-documentos','./apresentacao/','./images/curio-apresentacao.jpg','./icon-ninho-192.png','./icon-ninho-512.png','./manifest.webmanifest',
 '/images/caboclinho.webp?v=147','/images/azulao.webp?v=147','./sync-core.js?v=23','./reproducao-genetica.js?v=152-fob','./reproducao-previsao.js?v=153','./anilhas-estoque.js?v=154','./canto-audio.js','./cadastro-ave-mobile.js','./vendor/qrcode-generator.js','./vendor/jspdf.umd.min.js','./vendor/jsQR.js','./vendor/pdfjs.min.js','./vendor/pdfjs.worker.min.js'];
self.addEventListener('install',event=>{
 event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS)).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',event=>{
 event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('canto-ninho-')&&key!==CACHE)
  .map(key=>caches.delete(key)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
 const request=event.request, url=new URL(request.url);
 if(request.method!=='GET'||url.origin!==self.location.origin||url.pathname.startsWith('/api/'))return;
 event.respondWith(fetch(request).then(async response=>{
  if(response.ok&&(request.destination!=='image'||response.headers.get('content-type')?.startsWith('image/')))(await caches.open(CACHE)).put(request,response.clone()).catch(console.warn);
  return response;
 }).catch(async()=>{
  const cached=await caches.match(request);
  if(cached)return cached;
  if(request.mode==='navigate')return (await caches.match(new URL('./',self.registration.scope)))||Response.error();
  return Response.error();
 }));
});
function withAccountLock(operation){
 return self.navigator.locks?self.navigator.locks.request('canto-push-context',operation):operation();
}
async function validPushContext(data,personal=false){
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
   body:JSON.stringify({action:personal?'personal-status':'status',endpoint:subscription.endpoint})
  });
  return response.ok&&(await response.json()).enabled===true;
 }catch{return false}
}
function validPersonalMessage(message){
 return message&&typeof message.text==='string'&&message.text.length<=500&&typeof message.token==='string'&&/^[a-f0-9]{32}$/.test(message.token)&&Number.isSafeInteger(message.generation)&&message.generation>=0&&message.generation<=9999&&typeof message.actionable==='boolean';
}
// A transparent pixel replaces the automatic large icon in Android notifications.
const ANDROID_NOTIFICATION_ICON='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AAAAAAAABQABZHiVOAAAAABJRU5ErkJggg==';
function showAppNotification(options){
 if(/Android/i.test(self.navigator.userAgent))options={...options,icon:ANDROID_NOTIFICATION_ICON};
 return self.registration.showNotification('Canto & Ninho',options);
}
self.addEventListener('push',event=>{
 let data;
 try{data=event.data?.json();}catch{return;}
 event.waitUntil(withAccountLock(async()=>{
  if(!await validPushContext(data))return;
  const test=data.hash==='lembrete=teste';
  // Consent is checked again at delivery. No names appear when consent is absent.
  const personal=!test&&validPersonalMessage(data.personal)&&await validPushContext(data,true)?data.personal:null;
  const actions=personal?.actionable?[{action:'done',title:'Feito'},{action:'snooze',title:'Lembrar depois'}]:[];
  const options={
   body:test?'Notificação de teste':personal?personal.text:'Você tem um lembrete. Consulte a Agenda.',
   tag:test?'teste':personal?'care-'+personal.token:'agenda',
   ...(actions.length?{actions}:{}),
   data:{hash:data.hash,account:data.account,device:data.device,...(personal?.actionable?{personal:{token:personal.token,generation:personal.generation}}:{})}
  };
  try{await showAppNotification(options)}catch(error){if(!actions.length)throw error;delete options.actions;await showAppNotification(options)}
 }));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 const data=event.notification.data;
 event.waitUntil(withAccountLock(async()=>{
  if(!await validPushContext(data))return;
  const target=new URL('./',self.registration.scope);
  let hash=data.hash;
  const personal=data.personal;
  if(personal&&/^[a-f0-9]{32}$/.test(personal.token)&&Number.isSafeInteger(personal.generation)){
   if(['done','snooze'].includes(event.action)&&await validPushContext(data,true)){
    try{
     const response=await fetch(new URL('/api/reminder-action',self.location.origin),{method:'POST',credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(8000),headers:{'content-type':'application/json','x-canto-account':data.account},body:JSON.stringify({...personal,action:event.action,source:'push'})});
     const out=await response.json();
     if(response.ok&&out.ok){
      await showAppNotification({body:out.message,tag:'care-confirm-'+personal.token,data:{hash:'lembrete=agenda',account:data.account,device:data.device}});
      return;
     }
    }catch{}
   }
   // An unsupported native action or connection failure opens a safe review screen.
   hash='lembrete=agenda&cuidado='+personal.token+'&g='+personal.generation;
  }
  if(data.hash==='lembrete=agenda')target.hash=hash;
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  const app=windows.find(client=>{
   const url=new URL(client.url);
   return url.origin===target.origin&&[target.pathname,target.pathname+'index.html'].includes(url.pathname);
  });
  if(app){
   await app.focus();
   if(target.hash)app.postMessage({reminder:hash,account:data.account});
  }else await self.clients.openWindow(target.href);
 }));
});
