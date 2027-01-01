import {json} from '../functions/api/_security.js';
import {scheduledRecords,scheduledReminders,personalChannel} from './reminders.js';

function agendaUrl(env){
 try{
  const url=new URL(env.TELEGRAM_APP_ORIGIN);
  if(url.protocol!=='https:'||url.href!==url.origin+'/')return null;
  url.hash='lembrete=agenda';
  return url.href;
 }catch{return null}
}
export function telegramConfigured(env){
 return Boolean(env.DB&&env.TELEGRAM_BOT_TOKEN&&agendaUrl(env));
}

async function deliver(env,subscription,text,keyboard=null){
 const token = env.TELEGRAM_BOT_TOKEN.trim();
const response = await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
  method:'POST',
  headers:{'content-type':'application/json'},
  redirect:'manual',
  signal:AbortSignal.timeout(8000),
  body:JSON.stringify({
   chat_id:subscription.chat_id,
   text,
   reply_markup:{inline_keyboard:keyboard||[[{text:'Abrir Agenda',url:agendaUrl(env)}]]}
  })
 });
 await response.body?.cancel();
 if(response.status===403){
  await env.DB.prepare('DELETE FROM telegram_subscriptions WHERE owner_id=? AND chat_id=? AND linked_at=?')
   .bind(subscription.owner_id,subscription.chat_id,subscription.linked_at).run();
 }
 return response.status;
}

export async function sendTelegramTest(env,request){
 if(!telegramConfigured(env))return json({error:'O serviço de envio pelo Telegram ainda não foi configurado.'},503);
 try{
  const {owner}=await request.json();
  if(typeof owner!=='string'||!owner)return json({error:'Conta inválida.'},400);
  const now=Date.now();
  const target=await env.DB.prepare(`UPDATE telegram_subscriptions SET last_test_at=?
   WHERE owner_id=? AND last_test_at<=? RETURNING *`).bind(now,owner,now-60000).first();
  if(!target)return json({error:'Conecte o Telegram ou aguarde um minuto para testar novamente.'},409);
  const status=await deliver(env,target,'Canto & Ninho · Lembrete de teste\nSeu Telegram está conectado à Agenda.');
  return status===200?json({sent:true}):json({error:'O Telegram recusou o teste. Confira se o bot está disponível na sua conversa.'},502);
 }catch(error){
  console.warn('Falha no teste Telegram',error?.name);
  return json({error:'Não foi possível enviar o teste ao Telegram.'},502);
 }
}

const labels={
 ovoscopy:'Ovoscopia',hatching:'Véspera da eclosão',ringing:'Anilhamento',document:'Vencimento de documento',
 tournament:'Torneio agendado',health:'Término previsto de saúde',management:'Atividades de manejo'
};
function reminderMessage(reminders){
 const [year,month,day]=reminders[0].date.split('-');
 const counts=new Map();
 for(const reminder of reminders){
  const label=labels[reminder.kind]||'Atividade da Agenda';
  counts.set(label,(counts.get(label)||0)+1);
 }
 const lines=[...counts].map(([label,count])=>'• '+label+(count>1?' ('+count+')':''));
 const guidance=[];
 const daily=reminders.find(item=>item.kind==='management');
 if(daily){
  const count=/^Você tem (\d+) atividades? de manejo para hoje$/.exec(daily.label||'');
  if(count)guidance.push('Você tem '+count[1]+' '+(count[1]==='1'?'cuidado previsto':'cuidados previstos')+' para hoje.');
  guidance.push('Confira os cuidados previstos e registre apenas os que foram realizados.');
 }
 if(reminders.some(item=>item.kind==='health'))guidance.push('Revise os registros de saúde e siga a orientação do profissional responsável.');
 guidance.push('Abra a Agenda para consultar o Assistente Canto & Ninho e as orientações baseadas nos seus registros.');
 return ['Canto & Ninho · Lembretes da Agenda',day+'/'+month+'/'+year,'',...lines,'','Assistente Canto & Ninho',...guidance].join('\n');
}

export async function sendTelegramScheduled(env,date){
 const db=env.DB, now=date.getTime();
 const subscriptions=await db.prepare('SELECT owner_id,chat_id,linked_at FROM telegram_subscriptions ORDER BY owner_id').all();
 let sends=0;
 for(const subscription of subscriptions.results){
  if(sends>=20)break;
  const {owner_id:owner,chat_id:chat,linked_at:linked}=subscription;
  const [head,records,sent]=await db.batch([
   db.prepare('SELECT revision FROM sync_heads WHERE owner_id=?').bind(owner),
   scheduledRecords(db,owner,date),
   db.prepare('SELECT reminder_key FROM telegram_deliveries WHERE owner_id=? AND chat_id=? AND created_at>=?')
    .bind(owner,chat,now-86400000)
  ]);
  const revision=head.results[0]?.revision;
  if(!revision)continue;
  const delivered=new Set(sent.results.map(row=>row.reminder_key));
  const candidates=scheduledReminders(records.results,date).filter(item=>!(item.kind==='management'&&personalChannel(records.results,'telegram'))&&!delivered.has(item.key)).slice(0,30);
  if(!candidates.length)continue;
  const claims=await db.batch(candidates.map(reminder=>db.prepare(`INSERT OR IGNORE INTO telegram_deliveries
   (owner_id,chat_id,reminder_key,created_at)
   SELECT s.owner_id,s.chat_id,?,? FROM telegram_subscriptions s JOIN sync_heads h ON h.owner_id=s.owner_id
   WHERE s.owner_id=? AND s.chat_id=? AND s.linked_at=? AND h.revision=?`).bind(reminder.key,now,owner,chat,linked,revision)));
  const reminders=candidates.filter((_,index)=>claims[index].meta?.changes);
  if(!reminders.length)continue;
  const release=()=>db.batch(reminders.map(reminder=>db.prepare(
   'DELETE FROM telegram_deliveries WHERE owner_id=? AND chat_id=? AND reminder_key=? AND created_at=?'
  ).bind(owner,chat,reminder.key,now)));
  const current=await db.prepare(`SELECT 1 FROM telegram_subscriptions s JOIN sync_heads h ON h.owner_id=s.owner_id
   WHERE s.owner_id=? AND s.chat_id=? AND s.linked_at=? AND h.revision=?`).bind(owner,chat,linked,revision).first();
  if(!current){await release();continue;}
  try{
   sends++;
   const status=await deliver(env,subscription,reminderMessage(reminders));
   if(status===429||status>=500)await release();
   if(status!==200)console.warn('Lembrete recusado pelo Telegram',status);
   if(status===429)break;
  }catch(error){
   // A transport error leaves delivery uncertain. Keep claims to avoid duplicate sends.
   console.warn('Falha em envio pelo Telegram',error?.name);
  }
 }
 await db.prepare('DELETE FROM telegram_deliveries WHERE created_at<?').bind(now-30*86400000).run();
}

export function deliverPersonalTelegram(env,device,message){
 const buttons=message.actionable?[[{text:'Feito',callback_data:'cr:'+message.token+':'+message.generation+':d'},{text:'Lembrar depois',callback_data:'cr:'+message.token+':'+message.generation+':s'}]]:null;
 return deliver(env,device,message.text,buttons);
}
