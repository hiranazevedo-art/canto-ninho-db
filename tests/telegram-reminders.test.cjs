const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {DatabaseSync}=require('node:sqlite');

test('Telegram vincula a conversa privada, envia lembretes e preserva as inscrições no celular',async()=>{
 const {onRequest:accountAPI}=await import('../functions/api/telegram.js');
 const {onRequest:webhook}=await import('../functions/api/telegram-webhook.js');
 const {sign}=await import('../functions/api/_security.js');
 const {sendTelegramScheduled,sendTelegramTest}=await import('../push-worker/telegram.js');
 const db=new DatabaseSync(':memory:');
 for(const name of ['schema.sql','migrations/001_records.sql','migrations/003_web_push.sql','migrations/007_telegram_reminders.sql','migrations/007_telegram_reminders.sql']){
  db.exec(readFileSync(resolve(__dirname,'..',name),'utf8'));
 }
 const DB={
  prepare(sql){
   const stmt=db.prepare(sql);
   const withArgs=args=>({
    bind:(...params)=>withArgs(params),
    first:()=>stmt.get(...args),
    all:()=>({results:stmt.all(...args)}),
    run:()=>({meta:{changes:stmt.run(...args).changes}}),
    execute:()=>/^SELECT\b/i.test(sql.trim())?{results:stmt.all(...args)}:{meta:{changes:stmt.run(...args).changes}}
   });
   return withArgs([]);
  },
  batch(statements){
   db.exec('BEGIN');
   try{
    const results=statements.map(statement=>statement.execute());
    db.exec('COMMIT');
    return results;
   }catch(error){
    db.exec('ROLLBACK');
    throw error;
   }
  }
 };
 const origin='https://example.test';
 const env={DB,SESSION_SECRET:'session-test-only',TELEGRAM_WEBHOOK_SECRET:'webhook-test-only',
  TELEGRAM_BOT_USERNAME:'CantoTesteBot',TELEGRAM_BOT_TOKEN:'test-bot-token',TELEGRAM_APP_ORIGIN:origin};
 env.PUSH={fetch:(url,options)=>sendTelegramTest(env,new Request(url,options))};
 for(const owner of ['owner','pilot:second']){
  db.prepare('INSERT INTO accounts(id,password_salt,password_hash) VALUES (?,?,?)').run(owner,'0102','unused');
  db.prepare('INSERT INTO sync_heads(owner_id,revision) VALUES (?,1)').run(owner);
 }
 db.prepare('INSERT INTO push_subscriptions(owner_id,device_id,endpoint,p256dh,auth_key) VALUES (?,?,?,?,?)')
  .run('owner','mobile','https://example.test/push','key','auth');
 const cookie={};
 for(const owner of ['owner','pilot:second'])cookie[owner]='canto_session='+await sign(env.SESSION_SECRET,owner,'0102');
 function account(action,values={},owner='owner',headers={}){
  return accountAPI({env,request:new Request(origin+'/api/telegram',{
   method:action?'POST':'GET',
   headers:{cookie:cookie[owner],'x-canto-account':owner,origin,...headers},
   body:action?JSON.stringify({action,...values}):undefined
  })});
 }
 function update(text,id=123,type='private',secret=env.TELEGRAM_WEBHOOK_SECRET){
  return webhook({env,request:new Request(origin+'/api/telegram-webhook',{
   method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':secret},
   body:JSON.stringify({message:{text,chat:{type,id},from:{id}}})
  })});
 }
 const start=async owner=>'/start '+new URL((await (await account('start',{},owner)).json()).url).searchParams.get('start');
 const enter=async text=>(await text.json()).text.match(/\b[0-9a-f]{12}\b/)[0];
 const sends=[];
 const realFetch=globalThis.fetch;
 let status=200;
 globalThis.fetch=async(url,options)=>{
  assert.equal(url,'https://api.telegram.org/bottest-bot-token/sendMessage');
  sends.push(JSON.parse(options.body));
  return new Response(null,{status});
 };
 try{
  assert.equal((await account('start',{},'owner',{origin:'https://other.test'})).status,403);
  assert.equal((await account('start',{},'owner',{'x-canto-account':'pilot:second'})).status,401);
  const command=await start('owner');
  assert.equal((await update(command,123,'private','wrong')).status,403);
  assert.deepEqual(await (await update(command,123,'group')).json(),{ok:true});
  assert.equal((await account('test')).status,409);
  const code=await enter(await update(command));
  assert.equal((await account('confirm',{code},'pilot:second')).status,400);
  assert.equal((await account('confirm',{code:'000000000000'})).status,400);
  assert.deepEqual(await (await account('confirm',{code})).json(),{enabled:true});
  assert.equal((await account('confirm',{code})).status,400);
  assert.equal((await account()).status,200);
  assert.equal((await account('test')).status,200);
  assert.equal((await account('test')).status,409);
  assert.equal(sends[0].chat_id,'123');
  assert.equal(sends[0].reply_markup.inline_keyboard[0][0].url,origin+'/#lembrete=agenda');

  const another=await enter(await update(await start('pilot:second')));
  assert.equal((await account('confirm',{code:another},'pilot:second')).status,409);

  const insertTask=db.prepare('INSERT INTO sync_records VALUES (?,?,?,?,1,0)');
  insertTask.run('owner','tasks','own',JSON.stringify({id:'own',date:'2026-12-21',status:'PENDENTE',name:'Nome privado'}));
  insertTask.run('pilot:second','tasks','second',JSON.stringify({id:'second',date:'2026-12-21',status:'PENDENTE'}));
  await sendTelegramScheduled(env,new Date('2026-12-21T08:45:00Z'));
  assert.equal(sends.length,1);
  status=429;
  await sendTelegramScheduled(env,new Date('2026-12-21T09:00:00Z'));
  assert.equal(sends.length,2);
  status=200;
  await sendTelegramScheduled(env,new Date('2026-12-21T09:15:00Z'));
  assert.equal(sends.length,3);
  assert.match(sends.at(-1).text,/Atividades de manejo/);
  assert.match(sends.at(-1).text,/Assistente Canto & Ninho/);
  assert.match(sends.at(-1).text,/Você tem 1 cuidado previsto para hoje/);
  assert.doesNotMatch(sends.at(-1).text,/Nome privado/);
  await sendTelegramScheduled(env,new Date('2026-12-21T09:30:00Z'));
  assert.equal(sends.length,3);

  assert.deepEqual(await (await account('disable')).json(),{enabled:false});
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM push_subscriptions').get().total,1);
  assert.equal((await account('confirm',{code:another},'pilot:second')).status,200);
  const cancelled=await update('/stop');
  assert.match((await cancelled.json()).text,/desativados/);
  assert.equal((await (await account(null,{},'pilot:second')).json()).enabled,false);
  await sendTelegramScheduled(env,new Date('2026-12-21T09:45:00Z'));
  assert.equal(sends.length,3);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM push_subscriptions').get().total,1);
 }finally{
  globalThis.fetch=realFetch;
  db.close();
 }
});
