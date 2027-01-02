import '../public/sync-core.js';
const unavailable=new Set(['INFÉRTIL','NÃO ECLODIDO','ECLODIDO']);
const rowKey=id=>String(id||'').toLowerCase();
function validDate(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const date=new Date(value+'T00:00:00Z');
 return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
}
function daysFrom(date,days){
 if(!validDate(date)||!Number.isInteger(days)||Math.abs(days)>365)return '';
 const value=new Date(date+'T00:00:00Z');
 value.setUTCDate(value.getUTCDate()+days);
 return value.toISOString().slice(0,10);
}
export function localClock(date,timezone){
 let formatter;
 const options={year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'};
 try{formatter=new Intl.DateTimeFormat('en-CA',{...options,timeZone:timezone||'America/Fortaleza'});}
 catch{formatter=new Intl.DateTimeFormat('en-CA',{...options,timeZone:'America/Fortaleza'});}
 const parts=Object.fromEntries(formatter.formatToParts(date).map(part=>[part.type,part.value]));
 return {day:parts.year+'-'+parts.month+'-'+parts.day,hour:Number(parts.hour)};
}
export function remindersForDay(data,day){
 const items=[];
 const add=(date,kind,id,label,extra='')=>{
  if(date===day&&typeof id==='string'&&id)items.push({key:JSON.stringify([kind,id,date,extra]),kind,id,date,label,extra});
 };
 for(const notice of globalThis.CantoSync.managementNotices(data,day)){
  add(notice.date,notice.kind,notice.id,notice.label,notice.cycle||'');
 }
 const nests=new Map(data.nests.map(nest=>[rowKey(nest.id),nest]));
 const eggs=new Map(data.eggs.map(egg=>[rowKey(egg.id),egg]));
 for(const nest of data.nests){
  if(nest.closedAt)continue;
  const timing=nest.timing||{};
  const waiting=data.eggs.filter(egg=>rowKey(egg.nest)===rowKey(nest.id)&&!egg.hatchedAt&&!unavailable.has(egg.status));
  if(waiting.some(egg=>['REGISTRADO','DESCONHECIDO',''].includes(egg.status||'')))
   add(daysFrom(nest.incubationStart,timing.check),'ovoscopy',nest.id,'Ovoscopia');
  const expected=daysFrom(nest.incubationStart,timing.hatch);
  if(waiting.length&&expected)add(daysFrom(expected,-1),'hatching',nest.id,'Véspera da eclosão',expected);
 }
 for(const chick of data.chicks){
  if(chick.ring)continue;
  const nestId=chick.egg?eggs.get(rowKey(chick.egg))?.nest:chick.nest;
  const {ringStart,ringEnd}=nests.get(rowKey(nestId))?.timing||{};
  if(Number.isInteger(ringEnd))add(daysFrom(chick.date,ringStart),'ringing',chick.id,'Anilhamento de manejo');
 }
 for(const doc of data.documents){
  const advance=Number(doc.noticeDays||0);
  add(daysFrom(doc.expiresAt,-advance),'document',doc.id,'Vencimento de documento');
 }
 for(const tournament of data.tournaments){
  if(tournament.status==='AGENDADO')add(tournament.date,'tournament',tournament.id,'Torneio agendado');
 }
 for(const record of data.health||[]){
  if(record.completedDate||!validDate(record.date)||!validDate(record.endDate)||record.endDate<record.date)continue;
  const reminderDate=record.date===record.endDate?record.endDate:daysFrom(record.endDate,-1);
  add(reminderDate,'health',record.id,'Término previsto de saúde',record.endDate);
 }
 const pending=(data.tasks||[]).filter(task=>task?.date===day&&
  !['CONCLUÍDA','CANCELADA'].includes(task.status)&&
  (task.status||!task.done&&!task.completedAt)).length;
 if(pending){
  const count=pending===1?'1 atividade':pending+' atividades';
  add(day,'management','daily','Você tem '+count+' de manejo para hoje');
 }
 return items;
}

export function scheduledRecords(db,owner,date){
 return db.prepare(`SELECT collection,record_id,
    CASE WHEN collection IN ('birds','pedigreeBirds') THEN json_object(
      'id',record_id,
      'scientific',json_extract(value,'$.scientific'),
      'scientificName',json_extract(value,'$.scientificName'),
      'species',json_extract(value,'$.species'),
      'sispassScope',json_extract(value,'$.sispassScope'),
      'sispassEvidence',json_object('confirmedAt',json_extract(value,'$.sispassEvidence.confirmedAt')),
      'sourceChick',json_extract(value,'$.sourceChick'),
      'sispassDeclaredAt',json_extract(value,'$.sispassDeclaredAt')
    ) ELSE value END AS value FROM sync_records
    WHERE owner_id=? AND value IS NOT NULL AND (collection IN ('nests','eggs','chicks','documents','tournaments','couples')
    OR (collection IN ('attempts','seasons','birds','pedigreeBirds') AND EXISTS (
      SELECT 1 FROM sync_records AS rules WHERE rules.owner_id=sync_records.owner_id
      AND rules.collection='settings' AND rules.record_id='sispassRules' AND json_extract(rules.value,'$.enabled')=1
    ))
    OR (collection='tasks' AND json_extract(value,'$.date') BETWEEN date(?,'-1 day') AND date(?,'+1 day'))
    OR (collection='health' AND json_extract(value,'$.endDate') BETWEEN date(?,'-1 day') AND date(?,'+2 day'))
    OR (collection='settings' AND record_id IN ('timezone','sispassRules','personalReminders')))`).bind(owner,date.toISOString(),date.toISOString(),date.toISOString(),date.toISOString());
}

export function scheduledReminders(records,date){
  const data={nests:[],eggs:[],chicks:[],documents:[],tournaments:[],tasks:[],health:[],couples:[],attempts:[],seasons:[],birds:[],pedigreeBirds:[],settings:{}};
  let timezone;
  for(const row of records){
   const value=JSON.parse(row.value);
   if(row.collection==='settings'){
    data.settings[row.record_id]=value;
    if(row.record_id==='timezone')timezone=value;
   }
   else data[row.collection].push(value);
  }
  const {day,hour}=localClock(date,timezone);
  return hour<6?[]:remindersForDay(data,day);
}

export function personalChannel(records,channel){
 const item=records.find(row=>row.collection==='settings'&&row.record_id==='personalReminders');
 try{return JSON.parse(item?.value||'null')?.[channel]===true}catch{return false}
}
