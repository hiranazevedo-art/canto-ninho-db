import {DAY,HOUR,preferences,randomToken,fingerprint,pendingTask,validDate} from '../functions/lib/personal-reminders.js';
import {localClock} from './reminders.js';
const shift=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*DAY).toISOString().slice(0,10);
const days=(start,day)=>Math.round((Date.parse(day+'T00:00:00Z')-Date.parse(start+'T00:00:00Z'))/DAY);
const clean=(value,max=90)=>String(value??'').replace(/[\p{Cc}\p{Cf}]/gu,' ').replace(/\s+/g,' ').trim().slice(0,max);
const pretty=value=>{const text=clean(value);return text===text.toLocaleUpperCase('pt-BR')?text.toLocaleLowerCase('pt-BR').replace(/(^|\s|[-’'])(\p{L})/gu,(_,a,b)=>a+b.toLocaleUpperCase('pt-BR')):text};
const norm=value=>clean(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const birdRefs=value=>[...new Set((Array.isArray(value)?value:value?[value]:[]).map(ref=>String(ref).toLowerCase()))];
const activeBird=(bird,outside)=>bird&&!bird.exit&&!outside.has(String(bird.id).toLowerCase());
const greeting=(owner,hour)=>{const who=pretty(clean(owner).split(' ')[0]);return (hour<12?'Bom dia':hour<18?'Boa tarde':'Boa noite')+(who?', '+who:'')+'!'};
export function taskMessage(task,birds,owner,hour){
 const refs=birdRefs(task.bird), names=refs.map(ref=>birds.get(ref)).filter(Boolean).map(b=>pretty(b.name)).filter(Boolean);
 let who='';
 if(refs.length===1){const sex=norm(birds.get(refs[0])?.sex),article=sex==='macho'?' do ':sex==='femea'?' da ':' de ';who=names[0]?article+names[0]:' da ave vinculada';}
 else if(refs.length>1)who=names.length===refs.length&&refs.length<=3?' de '+names.join(', ').replace(/, ([^,]+)$/,' e $1'):' do grupo de '+refs.length+' aves'+(names[0]?' (inclui '+names[0]+')':'');
 const name=clean(task.name,100), key=norm(name);
 let action;
 if(key==='agua bebedouro')action='trocar a água';
 else if(key==='agua banho')action='trocar a água do banho';
 else if(key==='limpeza das gaiolas')action='limpar '+(refs.length===1?'a gaiola':'as gaiolas');
 else if(['alimentacao de sementes','alimentacao de frutas','alimentacao de vegetais'].includes(key))action='repor a alimentação ('+key.split(' de ')[1]+')';
 else action='realizar: '+(name||'cuidado cadastrado');
 return greeting(owner,hour)+' Hora de '+action+who+'.';
}
export function moltMessage(bird,molt,day,owner,hour){
 const name=pretty(bird.name)||'Sua ave', n=days(molt.start,day);
 const sex=norm(bird.sex),pronoun=sex==='macho'?' ele':sex==='femea'?' ela':'';
 return greeting(owner,hour)+' '+name+' está em muda há '+n+' '+(n===1?'dia':'dias')+'. Como'+pronoun+' está comendo?';
}
export function weeklyMessage(data,day,owner,hour){
 const start=shift(day,-7),end=shift(day,-1);
 const inWeek=date=>validDate(date)&&date>=start&&date<=end;
 const relevant=data.tasks.filter(t=>inWeek(t.date)&&t.status!=='CANCELADA');
 const done=relevant.filter(t=>t.status==='CONCLUÍDA'||t.done||t.completedAt).length;
 let message=greeting(owner,hour)+' Semana passada: '+done+' '+(done===1?'cuidado realizado':'cuidados realizados')+' e '+(relevant.length-done)+' '+(relevant.length-done===1?'pendente':'pendentes')+'.';
 if(data.settings.usageMode!=='essential'){
  const expenses=data.expenses.filter(e=>inWeek(e.date)).length, births=data.chicks.filter(c=>inWeek(c.date)).length;
  message+=' Despesas cadastradas: '+expenses+' '+(expenses===1?'lançamento':'lançamentos')+'. Nascimentos: '+births+'.';
 }
 return message;
}
function loadRows(rows){
 const data={settings:{},tasks:[],birds:[],expenses:[],chicks:[],revenues:[],raw:new Map()};
 for(const row of rows){const value=JSON.parse(row.value);if(row.collection==='settings')data.settings[row.record_id]=value;
  else if(data[row.collection]){data[row.collection].push(value);data.raw.set(row.collection+':'+row.record_id,row.value)}}
 return data;
}
export async function candidatesForOwner(db,owner,date){
 const stamp=date.toISOString();
 const records=await db.prepare(`SELECT collection,record_id,value FROM sync_records WHERE owner_id=? AND value IS NOT NULL AND (
 collection IN ('birds','revenues') OR
 (collection IN ('tasks','expenses','chicks') AND json_extract(value,'$.date') BETWEEN date(?,'-8 day') AND date(?,'+1 day')) OR
 (collection='settings' AND record_id IN ('personalReminders','owner','timezone','usageMode')))`).bind(owner,stamp,stamp).all();
 const data=loadRows(records.results),pref=preferences(data.settings.personalReminders),{day,hour}=localClock(date,data.settings.timezone);
 const previous=shift(day,-7), now=date.getTime();
 const candidates=[];
 if(!pref.push&&!pref.telegram)return {data,pref,candidates,day,hour};
 const outside=new Set(data.revenues.filter(s=>s.kind==='bird'&&(s.deliveryDate===undefined?s.date:s.deliveryDate)&&(!s.cancelledDate||s.returnPending===true)).map(s=>String(s.itemId).toLowerCase()));
 const birds=new Map(data.birds.filter(b=>activeBird(b,outside)).map(b=>[String(b.id).toLowerCase(),b]));
 const add=async(kind,source,occurrence,raw,message,actionable=true,initialEligible=true)=>{
  if(!raw||typeof source!=='string'||!source)return;
  candidates.push({kind,source,occurrence,fingerprint:kind==='weekly'?'weekly':await fingerprint(raw),message,actionable,initialEligible});
 };
 for(const task of data.tasks.filter(t=>pendingTask(t)&&t.date>=shift(day,-8)&&t.date<=day).sort((a,b)=>a.date.localeCompare(b.date))){
  const refs=birdRefs(task.bird);
  await add('task',task.id,task.date,data.raw.get('tasks:'+task.id),taskMessage(task,birds,data.settings.owner,hour),true,task.date>=previous);
 }
 for(const bird of birds.values()){
  const molt=Array.isArray(bird.molts)?bird.molts.find(m=>m?.id&&validDate(m.start)&&!m.end&&m.start<=day):null;
  if(!molt)continue;
  const elapsed=days(molt.start,day);
  if(elapsed<20)continue;
  // First check at 20 days, then once per 7-day interval, even if a cron tick is missed.
  const interval=20+7*Math.floor((elapsed-20)/7),occurrence=molt.id+':'+shift(molt.start,interval),message=moltMessage(bird,molt,day,data.settings.owner,hour);
  // Keep a snoozed previous check actionable across a weekly boundary.
  if(interval>=27)await add('molt',bird.id,molt.id+':'+shift(molt.start,interval-7),data.raw.get('birds:'+bird.id),message,true,false);
  await add('molt',bird.id,occurrence,data.raw.get('birds:'+bird.id),message);
 }
 if(pref.weekly&&hour>=7&&new Date(day+'T00:00:00Z').getUTCDay()===1)
  await add('weekly',day,day,'weekly',weeklyMessage(data,day,data.settings.owner,hour),false);
 return {data,pref,candidates,day,hour,now};
}
async function lease(db,owner,c,now){
 await db.prepare(`INSERT OR IGNORE INTO personal_reminders(token,owner_id,kind,source_id,occurrence,fingerprint,due_at,expires_at)
 VALUES(?,?,?,?,?,?,?,?)`).bind(randomToken(),owner,c.kind,c.source,c.occurrence,c.fingerprint,now,now+7*DAY).run();
 return db.prepare('SELECT * FROM personal_reminders WHERE owner_id=? AND kind=? AND source_id=? AND occurrence=? AND fingerprint=?')
 .bind(owner,c.kind,c.source,c.occurrence,c.fingerprint).first();
}
const targetId=(channel,device)=>channel==='telegram'?String(device.chat_id)+':'+device.linked_at:device.device_id;
export async function sendPersonalScheduled(env,date,{push,telegram}){
 const db=env.DB,now=date.getTime();
 const owners=await db.prepare(`SELECT owner_id FROM sync_records WHERE collection='settings' AND record_id='personalReminders' AND value IS NOT NULL AND (json_extract(value,'$.push')=1 OR json_extract(value,'$.telegram')=1) ORDER BY owner_id`).all();
 let sends=0;
 for(const {owner_id:owner} of owners.results){
  if(sends>=30)break;
  const {pref,candidates,hour}=await candidatesForOwner(db,owner,date);
  if(!candidates.length)continue;
  const channels=[];
  if(pref.telegram&&telegram){const rows=await db.prepare('SELECT * FROM telegram_subscriptions WHERE owner_id=?').bind(owner).all();channels.push(...rows.results.map(device=>({channel:'telegram',device,deliver:telegram})))}
  if(pref.push&&push){const rows=await db.prepare('SELECT * FROM push_subscriptions WHERE owner_id=?').bind(owner).all();channels.push(...rows.results.map(device=>({channel:'push',device,deliver:push})))}
  if(!channels.length)continue;
  const existing=await db.prepare('SELECT * FROM personal_reminders WHERE owner_id=? AND expires_at>?').bind(owner,now-30*DAY).all();
  const delivered=await db.prepare('SELECT d.token,d.generation,d.channel,d.target FROM personal_reminder_deliveries d JOIN personal_reminders r ON r.token=d.token WHERE r.owner_id=? AND r.expires_at>?').bind(owner,now).all();
  const byKey=new Map(existing.results.map(r=>[JSON.stringify([r.kind,r.source_id,r.occurrence,r.fingerprint]),r]));
  const sentKeys=new Set(delivered.results.map(d=>JSON.stringify([d.token,d.generation,d.channel,d.target])));
  let perOwner=0;
  // Weekly digest has its own one-per-week key, ahead of normal care backlog.
  candidates.sort((a,b)=>(a.kind==='weekly'?-1:0)-(b.kind==='weekly'?-1:0));
  for(const c of candidates){
   if(sends>=30||perOwner>=6)break;
   const prior=byKey.get(JSON.stringify([c.kind,c.source,c.occurrence,c.fingerprint]));
   if((hour<6||!c.initialEligible)&&!(prior&&prior.generation>0))continue;
   const row=prior||await lease(db,owner,c,now);
   if(!row||row.state!=='pending'||row.due_at>now||row.expires_at<=now)continue;
   for(const {channel,device,deliver} of channels){
    if(sends>=30||perOwner>=6)break;
    const target=targetId(channel,device);
    if(sentKeys.has(JSON.stringify([row.token,row.generation,channel,target])))continue;
    const claim=await db.prepare(`INSERT OR IGNORE INTO personal_reminder_deliveries(token,generation,channel,target)
     SELECT token,generation,?,? FROM personal_reminders WHERE token=? AND generation=? AND state='pending' AND due_at<=? AND expires_at>?`).bind(channel,target,row.token,row.generation,now,now).run();
    if(!claim.meta?.changes)continue;
    // Recheck current opt-in, linked subscription and source snapshot before sending.
    const current=await db.prepare("SELECT s.value FROM sync_records s JOIN personal_reminders r ON r.owner_id=s.owner_id WHERE s.owner_id=? AND s.collection='settings' AND s.record_id='personalReminders' AND r.token=? AND r.generation=? AND r.state='pending' AND r.due_at<=? AND r.expires_at>?").bind(owner,row.token,row.generation,now,now).first();
    const currentPrefs=preferences(current?.value?JSON.parse(current.value):null);
    const linked=channel==='telegram'?await db.prepare('SELECT 1 FROM telegram_subscriptions WHERE owner_id=? AND chat_id=? AND linked_at=?').bind(owner,device.chat_id,device.linked_at).first():
     await db.prepare('SELECT 1 FROM push_subscriptions WHERE owner_id=? AND device_id=? AND endpoint=?').bind(owner,device.device_id,device.endpoint).first();
    const source=c.kind==='weekly'?null:await db.prepare('SELECT value FROM sync_records WHERE owner_id=? AND collection=? AND record_id=?').bind(owner,c.kind==='molt'?'birds':'tasks',c.source).first();
    const release=()=>db.prepare('DELETE FROM personal_reminder_deliveries WHERE token=? AND generation=? AND channel=? AND target=?').bind(row.token,row.generation,channel,target).run();
    if(!currentPrefs[channel]||c.kind==='weekly'&&!currentPrefs.weekly||!linked||(c.kind!=='weekly'&&(!source?.value||await fingerprint(source.value)!==c.fingerprint))){await release();continue}
    try{
     sends++;perOwner++;
     const status=await deliver(device,{text:c.message,token:row.token,generation:row.generation,actionable:c.actionable,kind:c.kind});
     if(status===429||status>=500)await release();
    }catch(error){console.warn('Entrega personalizada incerta',error?.name)}
   }
  }
 }
 // Retention threshold: old buttons expire. Keep completed/delivered keys a further month,
 // preventing a completed observation from reappearing during its seven-day window.
 await db.prepare('DELETE FROM personal_reminder_deliveries WHERE token IN (SELECT token FROM personal_reminders WHERE expires_at<?)').bind(now-30*DAY).run();
 await db.prepare('DELETE FROM personal_reminders WHERE expires_at<?').bind(now-30*DAY).run();
}
