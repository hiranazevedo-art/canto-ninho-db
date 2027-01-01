// Shared authenticated actions. Generation prevents old buttons acting after snooze.
// No action is allowed on the basis of a bird name or text alone.
export const HOUR=3600000, DAY=86400000;
export function preferences(value){
 return {push:value?.push===true,telegram:value?.telegram===true,weekly:value?.weekly===true};
}
export function validToken(token,generation){
 return typeof token==='string'&&/^[a-f0-9]{32}$/.test(token)&&Number.isSafeInteger(generation)&&generation>=0&&generation<=9999;
}
export function randomToken(){return Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('')}
export async function fingerprint(value){
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),n=>n.toString(16).padStart(2,'0')).join('');
}
export function dateKey(date,timezone){
 const fmt=zone=>{const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date).map(p=>[p.type,p.value]));return parts.year+'-'+parts.month+'-'+parts.day};
 try{return fmt(timezone||'America/Fortaleza')}catch{return fmt('America/Fortaleza')}
}
export function validDate(date){return typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date+'T00:00:00Z'))&&new Date(date+'T00:00:00Z').toISOString().slice(0,10)===date}
export function pendingTask(task){return !!task&&validDate(task.date)&&!['CONCLUÍDA','CANCELADA'].includes(task.status)&&!task.done&&!task.completedAt}
const valueOf=row=>row?.value==null?null:JSON.parse(row.value);
const setting=(db,owner,id)=>db.prepare("SELECT value FROM sync_records WHERE owner_id=? AND collection='settings' AND record_id=? AND value IS NOT NULL").bind(owner,id);
const record=(db,owner,collection,id)=>db.prepare('SELECT value FROM sync_records WHERE owner_id=? AND collection=? AND record_id=? AND value IS NOT NULL').bind(owner,collection,id);
export async function careState(db,owner,token,generation,now=Date.now()){
 if(!validToken(token,generation))return {error:'Lembrete inválido.'};
 const row=await db.prepare('SELECT * FROM personal_reminders WHERE token=? AND owner_id=?').bind(token,owner).first();
 if(!row||row.kind==='weekly'||row.expires_at<=now)return {error:'Lembrete indisponível ou expirado.'};
 if(row.state==='done')return {error:'Este cuidado já foi registrado.',done:true};
 if(row.generation!==generation||row.due_at>now)return {error:'Este lembrete já foi adiado ou substituído.'};
 const collection=row.kind==='task'?'tasks':'birds';
 const [source,pref,tz,head]=await Promise.all([
  record(db,owner,collection,row.source_id).first(),setting(db,owner,'personalReminders').first(),
  setting(db,owner,'timezone').first(),db.prepare('SELECT revision FROM sync_heads WHERE owner_id=?').bind(owner).first()
 ]);
 const prefs=preferences(valueOf(pref)), current=valueOf(source);
 if(!prefs.telegram&&!prefs.push)return {error:'Lembretes personalizados desativados.'};
 if(!source||!head||head.revision<1)return {error:'Registro não encontrado.'};
 if(await fingerprint(source.value)!==row.fingerprint)return {error:'O registro foi alterado. Consulte a Agenda.'};
 if(row.kind==='task'&&!pendingTask(current))return {error:'Este cuidado já foi concluído ou cancelado.'};
 if(row.kind==='molt'&&(current.exit||!current.molts?.some(m=>m.id&&row.occurrence.startsWith(m.id+':')&&!m.end)))return {error:'A muda não está mais em acompanhamento.'};
 return {row,source,current,collection,prefs,timezone:valueOf(tz),revision:head.revision};
}
// Update the token and the normal incremental-sync history in the same D1 transaction.
// A per-action nonce gates each subsequent statement, so a lost race cannot write a record.
export async function applyCareAction(db,owner,token,generation,action,now=Date.now(),channel='app',chat=''){
 if(!['done','snooze'].includes(action))return {error:'Ação inválida.'};
 const checked=await careState(db,owner,token,generation,now);
 if(checked.error)return checked;
 const {row,source,current,collection,prefs,timezone,revision}=checked;
 if(channel==='telegram'&&!prefs.telegram||channel==='push'&&!prefs.push)return {error:'Canal personalizado desativado.'};
 const nonce=randomToken();
 const sourceGuard="EXISTS(SELECT 1 FROM sync_records WHERE owner_id=? AND collection=? AND record_id=? AND value=?)";
 const headGuard='EXISTS(SELECT 1 FROM sync_heads WHERE owner_id=? AND revision=?)';
 const chatGuard=channel==='telegram'?' AND EXISTS(SELECT 1 FROM telegram_subscriptions WHERE owner_id=? AND chat_id=?)':'';
 const guardArgs=[owner,collection,row.source_id,source.value,owner,revision,...(channel==='telegram'?[owner,chat]:[])];
 const where=`WHERE token=? AND owner_id=? AND generation=? AND state='pending' AND due_at<=? AND expires_at>? AND ${sourceGuard} AND ${headGuard}${chatGuard}`;
 const args=[token,owner,generation,now,now,...guardArgs];
 if(action==='snooze'){
  if(generation>=9999)return {error:'Limite de adiamentos atingido.'};
  const r=await db.prepare(`UPDATE personal_reminders SET generation=generation+1,due_at=?,expires_at=max(expires_at,?),action_nonce=? ${where}`).bind(now+HOUR,now+2*HOUR,nonce,...args).run();
  return r.meta?.changes?{ok:true,status:'snoozed',message:'Lembrarei você daqui a uma hora.'}:{error:'O cuidado foi alterado. Consulte a Agenda.'};
 }
 const claim=db.prepare(`UPDATE personal_reminders SET state='done',action_nonce=? ${where}`).bind(nonce,...args);
 if(row.kind==='molt'){
  const r=await claim.run();return r.meta?.changes?{ok:true,status:'done',message:'Observação registrada. A muda continua em acompanhamento.'}:{error:'Este lembrete já foi atualizado.'};
 }
 const stamp=new Date(now).toISOString(), updated={...current,status:'CONCLUÍDA',completedAt:stamp,done:dateKey(new Date(now),timezone),updatedAt:stamp};
 const audit={id:randomToken(),at:stamp,collection:'tasks',action:'CONCLUIR',recordId:row.source_id,summary:current.name||''};
 const changes=[{collection:'tasks',id:row.source_id,value:updated},{collection:'audit',id:audit.id,value:audit}];
 const payload=JSON.stringify(changes), digest=await fingerprint(JSON.stringify([revision,changes]));
 const gate="EXISTS(SELECT 1 FROM personal_reminders WHERE token=? AND owner_id=? AND action_nonce=? AND state='done')";
 const gateArgs=[token,owner,nonce];
 const out=await db.batch([
  claim,
  db.prepare(`INSERT INTO sync_operations(owner_id,revision,operation_id,digest,changes) SELECT ?,?,?,?,? WHERE ${gate}`).bind(owner,revision+1,'care-'+nonce,digest,payload,...gateArgs),
  db.prepare(`UPDATE sync_records SET value=?,revision=? WHERE owner_id=? AND collection='tasks' AND record_id=? AND ${gate}`).bind(JSON.stringify(updated),revision+1,owner,row.source_id,...gateArgs),
  db.prepare(`INSERT INTO sync_records(owner_id,collection,record_id,value,revision,position) SELECT ?,'audit',?,?,?,? WHERE ${gate}`).bind(owner,audit.id,JSON.stringify(audit),revision+1,(revision+1)*1000000,...gateArgs),
  db.prepare(`DELETE FROM sync_records WHERE owner_id=? AND collection='audit' AND ${gate} AND record_id IN (SELECT record_id FROM sync_records WHERE owner_id=? AND collection='audit' ORDER BY json_extract(value,'$.at') DESC,position DESC LIMIT -1 OFFSET 1500)`).bind(owner,...gateArgs,owner),
  db.prepare(`UPDATE sync_operations SET changes=NULL WHERE owner_id=? AND revision=? AND ${gate}`).bind(owner,revision-31,...gateArgs),
  db.prepare(`UPDATE sync_heads SET revision=revision+1,changed_at=datetime('now') WHERE owner_id=? AND revision=? AND ${gate}`).bind(owner,revision,...gateArgs)
 ]);
 return out[0].meta?.changes&&out.at(-1).meta?.changes?{ok:true,status:'done',message:'Cuidado concluído e sincronizado.'}:{error:'O cuidado foi alterado. Consulte a Agenda.'};
}
