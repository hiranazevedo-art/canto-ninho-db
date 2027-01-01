const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const vm=require('node:vm');
const root=resolve(__dirname,'..');
function setup(){
 const sql=new DatabaseSync(':memory:');
 for(const path of ['schema.sql','migrations/001_records.sql','migrations/003_web_push.sql','migrations/007_telegram_reminders.sql','migrations/008_personal_reminders.sql','migrations/008_personal_reminders.sql']) sql.exec(readFileSync(resolve(root,path),'utf8'));
 sql.exec('PRAGMA foreign_keys=ON');
 const DB={prepare(text){
  const stmt=sql.prepare(text);
  const withArgs=args=>({bind:(...p)=>withArgs(p),first:()=>stmt.get(...args),all:()=>({results:stmt.all(...args)}),run:()=>({meta:{changes:stmt.run(...args).changes}}),execute:()=>/^SELECT\b/i.test(text.trim())?{results:stmt.all(...args)}:{meta:{changes:stmt.run(...args).changes}}});
  return withArgs([]);
 },batch(statements){sql.exec('BEGIN');try{const results=statements.map(s=>s.execute());sql.exec('COMMIT');return results}catch(error){sql.exec('ROLLBACK');throw error}}};
 for(const owner of ['owner','pilot:other']){
  sql.prepare('INSERT INTO accounts(id,password_salt,password_hash) VALUES (?,?,?)').run(owner,'0102','unused');
  sql.prepare('INSERT INTO sync_heads(owner_id,revision) VALUES (?,1)').run(owner);
 }
 const put=(collection,id,value,owner='owner')=>sql.prepare('INSERT INTO sync_records VALUES(?,?,?,?,1,0) ON CONFLICT(owner_id,collection,record_id) DO UPDATE SET value=excluded.value').run(owner,collection,id,JSON.stringify(value));
 const get=(collection,id)=>JSON.parse(sql.prepare('SELECT value FROM sync_records WHERE owner_id=? AND collection=? AND record_id=?').get('owner',collection,id).value);
 const enable=(value={push:true,telegram:true,weekly:true})=>put('settings','personalReminders',value);
 put('settings','owner','FERNANDO SILVA');put('settings','timezone','America/Fortaleza');
 sql.prepare('INSERT INTO telegram_subscriptions(owner_id,chat_id,linked_at) VALUES (?,?,1)').run('owner','123');
 sql.prepare('INSERT INTO telegram_subscriptions(owner_id,chat_id,linked_at) VALUES (?,?,1)').run('pilot:other','456');
 sql.prepare('INSERT INTO push_subscriptions(owner_id,device_id,endpoint,p256dh,auth_key) VALUES (?,?,?,?,?)').run('owner','mobile','https://example.test/push','key','auth');
 return {sql,DB,put,get,enable,close:()=>sql.close()};
}
const clock=Date.parse('2027-01-04T10:00:00Z'); // segunda, 07:00 em Fortaleza
const task={id:'task1',name:'ÁGUA BEBEDOURO',bird:['bird1'],date:'2027-01-04',status:'PENDENTE'};
const bird={id:'bird1',name:'FOGUINHO',sex:'MACHO',molts:[{id:'molt1',start:'2026-12-15'}]};
const scheduled=async(db,now,sends,status=200)=>{const {sendPersonalScheduled}=await import('../push-worker/personal-reminders.js');await sendPersonalScheduled({DB:db},new Date(now),{telegram:async(device,message)=>{sends.push({...message,channel:'telegram'});return status},push:async(device,message)=>{sends.push({...message,channel:'push'});return status}})};
test('opt-in é necessário; mensagem por cuidado e observação de muda e resumo são enviados uma vez por canal',async()=>{
 const h=setup(),sends=[];
 try{
  h.put('tasks','task1',task);h.put('birds','bird1',bird);
  await scheduled(h.DB,clock,sends);assert.equal(sends.length,0);
  h.enable();h.put('settings','usageMode','essential');
  h.put('tasks','old',{id:'old',name:'x',date:'2026-12-31',status:'CONCLUÍDA'});
  h.put('expenses','private',{id:'private',date:'2026-12-31',value:100});
  await scheduled(h.DB,clock,sends);assert.equal(sends.length,6);
  for(const channel of ['push','telegram']){
   const messages=sends.filter(m=>m.channel===channel);
   assert.equal(messages.filter(m=>m.kind==='task').length,1);
   assert.equal(messages.find(m=>m.kind==='task').text,'Bom dia, Fernando! Hora de trocar a água do Foguinho.');
   assert.match(messages.find(m=>m.kind==='molt').text,/Foguinho está em muda há 20 dias/);
   const weekly=messages.find(m=>m.kind==='weekly');assert.equal(weekly.actionable,false);assert.match(weekly.text,/1 cuidado realizado e 0 pendentes/);assert.doesNotMatch(weekly.text,/Despesas|Nascimentos/);
  }
  await scheduled(h.DB,clock+900000,sends);assert.equal(sends.length,6);
 }finally{h.close()}
});
test('adiamento de uma hora compartilhado entre canais, gera novo botão; Feito grava delta e auditoria uma única vez',async()=>{
 const h=setup(),sends=[];const {applyCareAction}=await import('../functions/lib/personal-reminders.js');
 try{
  h.enable({push:true,telegram:true});h.put('tasks','task1',task);h.put('birds','bird1',{...bird,molts:[]});
  await scheduled(h.DB,clock,sends);assert.equal(sends.length,2);
  const m=sends[0];assert.equal(sends[1].token,m.token);
  const snoozed=await applyCareAction(h.DB,'owner',m.token,0,'snooze',clock,'telegram','123');
  assert.equal(snoozed.status,'snoozed');assert.deepEqual(h.get('tasks','task1'),task);
  assert.match((await applyCareAction(h.DB,'owner',m.token,0,'done',clock+1000)).error,/adiado/);
  await scheduled(h.DB,clock+3599999,sends);assert.equal(sends.length,2);
  await scheduled(h.DB,clock+3600000,sends);assert.equal(sends.length,4);
  assert.equal(sends[2].generation,1);assert.equal(sends[2].token,m.token);
  const result=await applyCareAction(h.DB,'owner',m.token,1,'done',clock+3600000,'push');
  assert.equal(result.ok,true);
  const updated=h.get('tasks','task1');assert.equal(updated.status,'CONCLUÍDA');assert.equal(updated.done,'2027-01-04');assert.equal(updated.date,task.date);
  assert.equal(h.sql.prepare('SELECT revision FROM sync_heads WHERE owner_id=?').get('owner').revision,2);
  const batch=JSON.parse(h.sql.prepare('SELECT changes FROM sync_operations WHERE owner_id=?').get('owner').changes);
  assert.equal(batch[0].value.status,'CONCLUÍDA');assert.equal(batch[1].collection,'audit');
  assert.match((await applyCareAction(h.DB,'owner',m.token,1,'done',clock+3600001)).error,/já foi registrado/);
  assert.equal(h.sql.prepare('SELECT COUNT(*) n FROM sync_operations').get().n,1);
  await scheduled(h.DB,clock+7200000,sends);assert.equal(sends.length,4);
 }finally{h.close()}
});
test('outra conta, chat errado e edição concorrente não conseguem concluir o registro',async()=>{
 const h=setup(),sends=[];const {applyCareAction}=await import('../functions/lib/personal-reminders.js');
 try{
  h.enable({telegram:true});h.put('tasks','task1',task);await scheduled(h.DB,clock,sends);
  const m=sends[0];assert.ok(m);
  assert.equal((await applyCareAction(h.DB,'pilot:other',m.token,0,'done',clock)).ok,undefined);
  assert.equal((await applyCareAction(h.DB,'owner',m.token,0,'done',clock,'telegram','456')).ok,undefined);
  h.put('tasks','task1',{...task,name:'NOVA ROTINA'});
  assert.match((await applyCareAction(h.DB,'owner',m.token,0,'done',clock,'telegram','123')).error,/alterado/);
  assert.equal(h.get('tasks','task1').status,'PENDENTE');
  assert.equal(h.sql.prepare('SELECT COUNT(*) n FROM sync_operations').get().n,0);
 }finally{h.close()}
});
test('conclusão de observação da muda não encerra muda nem altera o prontuário da ave',async()=>{
 const h=setup(),sends=[];const {applyCareAction}=await import('../functions/lib/personal-reminders.js');
 try{
  h.enable({telegram:true});h.put('birds','bird1',bird);
  await scheduled(h.DB,clock,sends);assert.equal(sends.length,1);
  const m=sends[0];assert.equal(m.kind,'molt');
  const out=await applyCareAction(h.DB,'owner',m.token,0,'done',clock,'telegram','123');
  assert.match(out.message,/muda continua/);assert.deepEqual(h.get('birds','bird1'),bird);
  assert.equal(h.sql.prepare('SELECT revision FROM sync_heads WHERE owner_id=?').get('owner').revision,1);
  await scheduled(h.DB,clock+900000,sends);assert.equal(sends.length,1);
 }finally{h.close()}
});
test('falha temporária permite nova tentativa; sucesso não repete; desligar canal suspende envio',async()=>{
 const h=setup(),sends=[];
 try{
  h.enable({telegram:true});h.put('tasks','task1',task);
  await scheduled(h.DB,clock,sends,429);assert.equal(sends.length,1);
  await scheduled(h.DB,clock+900000,sends);assert.equal(sends.length,2);
  await scheduled(h.DB,clock+1800000,sends);assert.equal(sends.length,2);
  h.enable({telegram:false});h.put('tasks','task2',{...task,id:'task2'});
  await scheduled(h.DB,clock+2700000,sends);assert.equal(sends.length,2);
 }finally{h.close()}
});
test('grupos de aves são representados por um só cuidado, e rotina personalizada não é reescrita indevidamente',async()=>{
 const {taskMessage}=await import('../push-worker/personal-reminders.js');
 const birds=new Map([['bird1',bird],['bird2',{id:'bird2',name:'MELODIA',sex:'FÊMEA'}]]);
 assert.match(taskMessage({...task,name:'LIMPEZA DAS GAIOLAS',bird:['bird1','bird2']},birds,'Fernando',7),/limpar as gaiolas de Foguinho e Melodia/);
 assert.match(taskMessage({...task,name:'VERIFICAR ÁGUA DO BEBEDOURO'},birds,'Fernando',7),/realizar: VERIFICAR ÁGUA DO BEBEDOURO/);
});
test('webhook rejeita callbacks alheios e ações sem segredo; callback legítimo conclui pela conversa privada',async()=>{
 const h=setup();const {fingerprint,randomToken}=await import('../functions/lib/personal-reminders.js');const {onRequest}=await import('../functions/api/telegram-webhook.js');
 try{
  h.enable({telegram:true});h.put('tasks','task1',task);
  const now=Date.now(),token=randomToken(),fp=await fingerprint(JSON.stringify(task));
  h.sql.prepare("INSERT INTO personal_reminders(token,owner_id,kind,source_id,occurrence,fingerprint,due_at,expires_at) VALUES(?,'owner','task','task1',?,?,?,?)").run(token,task.date,fp,now-1000,now+3600000);
  const env={DB:h.DB,TELEGRAM_BOT_USERNAME:'CantoTesteBot',TELEGRAM_WEBHOOK_SECRET:'secret'};
  const invoke=(chat,secret='secret',type='private',from=chat)=>onRequest({env,request:new Request('https://example.test/api/telegram-webhook',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':secret},body:JSON.stringify({callback_query:{id:'id',from:{id:from},message:{chat:{id:chat,type}},data:'cr:'+token+':0:d'}})})});
  assert.equal((await invoke(123,'wrong')).status,403);
  assert.deepEqual(await (await invoke(123,'secret','group')).json(),{ok:true});
  assert.match((await (await invoke(456)).json()).text,/indisponível/);
  assert.equal(h.get('tasks','task1').status,'PENDENTE');
  const out=await (await invoke(123)).json();assert.equal(out.method,'answerCallbackQuery');assert.match(out.text,/concluído e sincronizado/);
  assert.match((await (await invoke(123)).json()).text,/já foi registrado/);assert.equal(h.get('tasks','task1').status,'CONCLUÍDA');
 }finally{h.close()}
});
test('API exige sessão válida e conta correspondente; inspect não altera registro',async()=>{
 const h=setup();const {fingerprint,randomToken}=await import('../functions/lib/personal-reminders.js');const {onRequest}=await import('../functions/api/reminder-action.js');const {sign}=await import('../functions/api/_security.js');
 try{
  h.enable({push:true});h.put('tasks','task1',task);
  const now=Date.now(),token=randomToken();
  h.sql.prepare("INSERT INTO personal_reminders(token,owner_id,kind,source_id,occurrence,fingerprint,due_at,expires_at) VALUES(?,'owner','task','task1',?,?,?,?)").run(token,task.date,await fingerprint(JSON.stringify(task)),now-1000,now+3600000);
  const env={DB:h.DB,SESSION_SECRET:'test-only'},cookie='canto_session='+await sign(env.SESSION_SECRET,'owner','0102');
  const req=(action,headers={})=>onRequest({env,request:new Request('https://example.test/api/reminder-action',{method:'POST',headers:{cookie,'x-canto-account':'owner',origin:'https://example.test',...headers},body:JSON.stringify({token,generation:0,action})})});
  assert.equal((await req('done',{cookie:''})).status,401);
  assert.equal((await req('done',{'x-canto-account':'pilot:other'})).status,401);
  assert.equal((await req('done',{origin:'https://other.test'})).status,403);
  const info=await (await req('inspect')).json();assert.equal(info.name,task.name);assert.equal(h.get('tasks','task1').status,'PENDENTE');
  assert.equal((await (await req('done')).json()).ok,true);assert.equal(h.get('tasks','task1').status,'CONCLUÍDA');
 }finally{h.close()}
});
test('Service Worker revalida consentimento antes de exibir nomes e usa alternativa sem botões nativos',async()=>{
 const source=readFileSync(resolve(root,'public/sw.js'),'utf8'),handlers={},shown=[];
 const self={addEventListener:(type,fn)=>handlers[type]=fn,navigator:{},location:{origin:'https://example.test'},registration:{scope:'https://example.test/',pushManager:{getSubscription:async()=>({endpoint:'https://example.test/push'})},showNotification:async(title,options)=>{if(options.actions?.length&&failActions)throw Error('Sem suporte');shown.push(structuredClone({title,...options}))}}};
 let consent=false,failActions=false;
 const endpoint='https://example.test/push',device=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(endpoint))).toString('hex');
 const context={self,URL,crypto,TextEncoder,AbortSignal,fetch:async(url,options)=>({ok:true,json:async()=>({enabled:JSON.parse(options.body).action==='personal-status'?consent:true})})};
 vm.runInNewContext(source,context);
 const payload={account:'owner',device,hash:'lembrete=agenda',personal:{text:'Hora de trocar a água do Foguinho.',token:'a'.repeat(32),generation:0,actionable:true}};
 const send=async()=>{let work;handlers.push({data:{json:()=>payload},waitUntil:p=>work=p});await work};
 await send();assert.match(shown.at(-1).body,/Consulte a Agenda/);assert.equal(shown.at(-1).data.personal,undefined);
 consent=true;await send();assert.match(shown.at(-1).body,/Foguinho/);assert.deepEqual(shown.at(-1).actions.map(x=>x.title),['Feito','Lembrar depois']);
 failActions=true;await send();assert.equal(shown.at(-1).actions,undefined);assert.equal(shown.at(-1).data.personal.token,payload.personal.token);
});
test('Telegram entrega teclado de callbacks curto e uma única mensagem, sem enviar nomes a outras conversas',async()=>{
 const {deliverPersonalTelegram}=await import('../push-worker/telegram.js');
 const real=globalThis.fetch;let sent;
 try{
  globalThis.fetch=async(url,options)=>{sent=JSON.parse(options.body);return new Response(null,{status:200})};
  const token='b'.repeat(32);
  const status=await deliverPersonalTelegram({TELEGRAM_BOT_TOKEN:'test-only',TELEGRAM_APP_ORIGIN:'https://example.test'}, {chat_id:'123'},{text:'Bom dia! Hora de trocar a água do Foguinho.',token,generation:2,actionable:true});
  assert.equal(status,200);assert.equal(sent.chat_id,'123');
  assert.deepEqual(sent.reply_markup.inline_keyboard,[[{text:'Feito',callback_data:'cr:'+token+':2:d'},{text:'Lembrar depois',callback_data:'cr:'+token+':2:s'}]]);
  assert.ok(sent.reply_markup.inline_keyboard[0].every(x=>Buffer.byteLength(x.callback_data)<=64));
 }finally{globalThis.fetch=real}
});
test('adiamento passa da meia-noite; horário inicial não impede o reenvio acertado',async()=>{
 const h=setup(),sends=[];const {applyCareAction}=await import('../functions/lib/personal-reminders.js');
 try{
  h.enable({telegram:true});h.put('tasks','task1',task);
  const late=Date.parse('2027-01-05T02:30:00Z'); // 23:30 local, dia 04
  await scheduled(h.DB,late,sends);assert.equal(sends.length,1);
  const m=sends[0];assert.equal((await applyCareAction(h.DB,'owner',m.token,0,'snooze',late,'telegram','123')).status,'snoozed');
  await scheduled(h.DB,late+3599999,sends);assert.equal(sends.length,1);
  await scheduled(h.DB,late+3600000,sends);assert.equal(sends.length,2);assert.equal(sends[1].generation,1);
 }finally{h.close()}
});
test('cancelar consentimento invalida uma ação antiga e preserva os dados',async()=>{
 const h=setup(),sends=[];const {applyCareAction}=await import('../functions/lib/personal-reminders.js');
 try{
  h.enable({telegram:true});h.put('tasks','task1',task);await scheduled(h.DB,clock,sends);
  h.enable({telegram:false,push:false});
  assert.match((await applyCareAction(h.DB,'owner',sends[0].token,0,'done',clock,'telegram','123')).error,/desativados/);
  assert.equal(h.get('tasks','task1').status,'PENDENTE');
 }finally{h.close()}
});
test('resumo semanal diferencia modos e não revela códigos de anilha quando a ave não tem nome',async()=>{
 const {weeklyMessage,taskMessage}=await import('../push-worker/personal-reminders.js');
 const data={settings:{usageMode:'creator'},tasks:[{date:'2026-12-30',status:'CONCLUÍDA'},{date:'2026-12-31',status:'PENDENTE'},{date:'2026-12-30',status:'CANCELADA'}],expenses:[{date:'2026-12-31',value:20}],chicks:[{date:'2027-01-01'}]};
 assert.match(weeklyMessage(data,'2027-01-04','Fernando',7),/1 cuidado realizado e 1 pendente.*Despesas cadastradas: 1 lançamento.*Nascimentos: 1/);
 const out=taskMessage(task,new Map([['bird1',{id:'bird1',ring:'SIGILO-123'}]]),'Fernando',7);assert.doesNotMatch(out,/SIGILO/);assert.match(out,/ave vinculada/);
});
