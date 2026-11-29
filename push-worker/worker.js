import webPush from 'web-push';
import {json} from '../functions/api/_security.js';
import {pushEndpoint} from '../functions/lib/push-subscription.js';
import {localClock,remindersForDay} from './reminders.js';

const configuration=env=>env.VAPID_PUBLIC_KEY&&env.VAPID_PRIVATE_KEY&&env.VAPID_SUBJECT&&env.DB;
async function deliver(env,device,message){
 const endpoint=pushEndpoint(device.endpoint);
 if(!endpoint)throw Error('Endpoint inválido.');
 const subscription={endpoint,keys:{p256dh:device.p256dh,auth:device.auth_key}};
 const vapidDetails={subject:env.VAPID_SUBJECT,publicKey:env.VAPID_PUBLIC_KEY,privateKey:env.VAPID_PRIVATE_KEY};
 // Keep lock-screen text generic, including on browsers with a cached service worker.
 const payload={...message,account:device.owner_id,device:device.device_id};
 const details=webPush.generateRequestDetails(subscription,JSON.stringify(payload),{vapidDetails,TTL:3600});
 const response=await fetch(endpoint,{method:'POST',headers:details.headers,body:details.body,
  redirect:'manual',signal:AbortSignal.timeout(10000)});
 await response.body?.cancel();
 if(response.status===404||response.status===410){
  await env.DB.prepare('DELETE FROM push_subscriptions WHERE owner_id=? AND device_id=? AND endpoint=?')
   .bind(device.owner_id,device.device_id,endpoint).run();
 }
 return response.status;
}
async function sendTest(env,request){
 const {owner,device}=await request.json();
 if(typeof owner!=='string'||typeof device!=='string'||!/^[a-f0-9]{64}$/.test(device))
  return json({error:'Inscrição inválida.'},400);
 const now=Date.now();
 const target=await env.DB.prepare(`UPDATE push_subscriptions SET last_test_at=?
  WHERE owner_id=? AND device_id=? AND last_test_at<=? RETURNING *`)
  .bind(now,owner,device,now-60000).first();
 if(!target)return json({error:'Ative as notificações ou aguarde um minuto antes de testar novamente.'},409);
 const status=await deliver(env,target,{title:'Canto & Ninho',body:'Notificação de teste',tag:'teste',hash:'lembrete=teste'});
 return status>=200&&status<300?json({sent:true}):json({error:'O serviço do aparelho recusou a notificação.'},502);
}
async function sendScheduled(env,date){
 const owners=await env.DB.prepare('SELECT DISTINCT owner_id FROM push_subscriptions').all();
 for(const {owner_id:owner} of owners.results){
  const [head,records,devices,sent]=await env.DB.batch([
   env.DB.prepare('SELECT revision FROM sync_heads WHERE owner_id=?').bind(owner),
   env.DB.prepare(`SELECT collection,record_id,value FROM sync_records
    WHERE owner_id=? AND value IS NOT NULL AND (collection IN ('nests','eggs','chicks','documents','tournaments','couples')
    OR (collection='tasks' AND json_extract(value,'$.date') BETWEEN date(?,'-1 day') AND date(?,'+1 day'))
    OR (collection='health' AND json_extract(value,'$.endDate') BETWEEN date(?,'-1 day') AND date(?,'+2 day'))
    OR (collection='birds' AND json_extract(value,'$.sispassDeclaredAt') != '' AND json_extract(value,'$.sourceChick') != '')
    OR (collection='settings' AND record_id IN ('timezone','sispassRules')))`).bind(owner,date.toISOString(),date.toISOString(),date.toISOString(),date.toISOString()),
   env.DB.prepare('SELECT * FROM push_subscriptions WHERE owner_id=?').bind(owner),
   env.DB.prepare('SELECT device_id,reminder_key FROM push_deliveries WHERE owner_id=? AND created_at>=?')
    .bind(owner,date.getTime()-86400000)
  ]);
  const revision=head.results[0]?.revision;
  if(!revision)continue;
  const data={nests:[],eggs:[],chicks:[],documents:[],tournaments:[],tasks:[],health:[],couples:[],birds:[],settings:{}};
  let timezone;
  for(const row of records.results){
   const value=JSON.parse(row.value);
   if(row.collection==='settings'){
    data.settings[row.record_id]=value;
    if(row.record_id==='timezone')timezone=value;
   }
   else data[row.collection].push(value);
  }
  const {day,hour}=localClock(date,timezone);
  if(hour<6)continue;
  const delivered=new Set(sent.results.map(row=>JSON.stringify([row.device_id,row.reminder_key])));
  const jobs=[];
  for(const reminder of remindersForDay(data,day)){
   for(const device of devices.results){
    if(delivered.has(JSON.stringify([device.device_id,reminder.key])))continue;
    jobs.push({device,reminder});
   }
  }
  // Bound the work per run. Later ticks pick up other reminders.
  for(const {device,reminder} of jobs.slice(0,12)){
   const claim=await env.DB.prepare(`INSERT OR IGNORE INTO push_deliveries(owner_id,device_id,reminder_key,created_at)
    SELECT s.owner_id,s.device_id,?,? FROM push_subscriptions s JOIN sync_heads h ON h.owner_id=s.owner_id
    WHERE s.owner_id=? AND s.device_id=? AND h.revision=?`)
    .bind(reminder.key,date.getTime(),owner,device.device_id,revision).run();
   if(!claim.meta.changes)continue;
   try{
    const status=await deliver(env,device,{body:'Você tem um lembrete. Consulte a Agenda.',tag:'agenda',hash:'lembrete=agenda'});
    if(status===429||status>=500){
     // Retry on a later scheduled run after an explicit temporary failure.
     await env.DB.prepare(`DELETE FROM push_deliveries WHERE owner_id=? AND device_id=? AND reminder_key=? AND created_at=?`)
      .bind(owner,device.device_id,reminder.key,date.getTime()).run();
    }
    if(status<200||status>=300)console.warn('Lembrete recusado pelo serviço push.',status);
   }catch(error){
    // A transport error leaves delivery uncertain. Retain the claim to avoid duplicates.
    console.warn('Falha em envio de lembrete',error?.name);
   }
  }
 }
 await env.DB.prepare('DELETE FROM push_deliveries WHERE created_at<?').bind(date.getTime()-30*86400000).run();
}
export default {
 async fetch(request,env){
  if(!configuration(env))return json({error:'Chaves de notificação ainda não configuradas.'},503);
  const path=new URL(request.url).pathname;
  if(request.method==='GET'&&path==='/key')return json({publicKey:env.VAPID_PUBLIC_KEY});
  if(request.method!=='POST'||path!=='/test')return json({error:'Rota inválida.'},404);
  try{return await sendTest(env,request);}
  catch(error){
   console.warn('Falha no teste push',error?.name);
   return json({error:'Não foi possível enviar o teste. Confira as chaves e a conexão do aparelho.'},502);
  }
 },
 async scheduled(event,env,ctx){
  if(!configuration(env)){console.warn('Web Push não configurado.');return;}
  ctx.waitUntil(sendScheduled(env,new Date(event.scheduledTime)));
 }
};
