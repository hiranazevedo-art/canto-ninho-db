const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {DatabaseSync}=require('node:sqlite');

test('Cadastro, vínculo e recuperação por e-mail preservam contas e sessões legadas',async()=>{
 const {onRequest}=await import('../functions/api/account.js');
 const sqlite=new DatabaseSync(':memory:');
 for(const file of ['schema.sql','migrations/004_pilot_invites.sql','migrations/005_account_recovery.sql','migrations/006_public_signup.sql','migrations/006_public_signup.sql']){
  sqlite.exec(readFileSync(resolve(__dirname,'..',file),'utf8'));
 }
 const db={
  prepare(sql){
   const stmt=sqlite.prepare(sql);
   const statement=args=>({
    bind:(...params)=>statement(params),
    first:()=>stmt.get(...args),
    run:()=>({meta:{changes:stmt.run(...args).changes}})
   });
   return statement([]);
  },
  batch(statements){
   sqlite.exec('BEGIN');
   try{
    const results=statements.map(statement=>statement.run());
    sqlite.exec('COMMIT');
    return results;
   }catch(error){
    sqlite.exec('ROLLBACK');
    throw error;
   }
  }
 };
 const origin='https://example.test';
 const env={DB:db,SESSION_SECRET:'local-test-only',OWNER_SETUP_CODE:'setup-test',APP_ORIGIN:origin,
  PUBLIC_SIGNUP:'1',RESEND_API_KEY:'mock-resend',ACCOUNT_EMAIL_FROM:'conta@example.test'};
 const emails=[];
 const fetchOriginal=globalThis.fetch;
 globalThis.fetch=async(url,options)=>{
  assert.equal(url,'https://api.resend.com/emails');
  assert.equal(options.headers.Authorization,'Bearer mock-resend');
  emails.push(JSON.parse(options.body));
  return new Response(null,{status:200});
 };
 let requestId=0;
 function call(payload,cookie='',account='',hostname=origin,ip='ip-'+(++requestId)){
  const headers={'cf-connecting-ip':ip};
  if(payload)Object.assign(headers,{'content-type':'application/json',origin:hostname});
  if(cookie)headers.cookie=cookie;
  if(account)headers['x-canto-account']=account;
  return onRequest({env,request:new Request(hostname+'/api/account',{
   method:payload?'POST':'GET',headers,body:payload?JSON.stringify(payload):undefined
  })});
 }
 const session=response=>response.headers.get('Set-Cookie').split(';')[0];
 const requestEmail=(purpose,email,cookie,account)=>call({action:'requestEmail',purpose,email,...(purpose==='link'?{password:original}:{})},cookie,account);
 const confirm=(purpose,token,password,cookie,account)=>call({action:'confirmEmail',purpose,token,password},cookie,account);
 const latest=()=>new URLSearchParams(new URL(emails.at(-1).text.match(/https:\/\/\S+/)[0]).hash.slice(1)).get('chave');
 const original='senha inicial de exemplo', newPassword='outra senha de exemplo';
 try{
  assert.equal((await (await call()).json()).publicSignup,true);
  assert.equal((await (await call(null,'','','https://other.test')).json()).publicSignup,false);
  const owner=session(await call({action:'register',setupCode:'setup-test',password:original}));
  assert.equal((await call({action:'createInvite',login:'novo'},owner,'owner')).status,410);
  env.PUBLIC_SIGNUP='0';
  const invite=await (await call({action:'createInvite',login:'antigo'},owner,'owner')).json();
  const legacy=session(await call({action:'redeem',token:invite.token,password:original}));
  env.PUBLIC_SIGNUP='1';
  assert.equal((await call({action:'login',login:'antigo',password:original})).status,200);
  assert.equal((await requestEmail('signup',' Usuaria@Example.test ')).status,200);
  assert.equal(emails.at(-1).to[0],'usuaria@example.test');
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM accounts').get().n,2);
  const signup=latest();
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM account_email_links WHERE token_hash=?').get(signup).n,0);
  const activation=await Promise.all([confirm('signup',signup,original),confirm('signup',signup,original)]);
  assert.deepEqual(activation.map(r=>r.status).sort(),[201,400]);
  const created=activation.find(r=>r.status===201);
  const signupCookie=session(created);
  const {account}=await created.json();
  assert.match(account,/^pilot:email-[a-f0-9]{24}$/);
  assert.equal((await call({action:'login',login:'USUARIA@example.test',password:original})).status,200);
  assert.equal((await call({action:'issueRecovery'},signupCookie,account)).status,200);
  await requestEmail('reset','usuaria@example.test');
  const resetA=latest();
  await requestEmail('reset','usuaria@example.test');
  const resetB=latest();
  const resetResponses=await Promise.all([confirm('reset',resetA,newPassword),confirm('reset',resetB,newPassword)]);
  assert.deepEqual(resetResponses.map(r=>r.status).sort(),[200,400]);
  assert.equal((await (await call(null,signupCookie)).json()).account,null);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM account_recovery WHERE account_id=?').get(account).n,0);
  assert.equal((await call({action:'login',login:'usuaria@example.test',password:original})).status,401);
  assert.equal((await call({action:'login',login:'usuaria@example.test',password:newPassword})).status,200);
  await requestEmail('link','legado@example.test',legacy,'pilot:antigo');
  const link=latest();
  assert.equal((await confirm('link',link,undefined,owner,'owner')).status,400);
  assert.equal((await confirm('link',link,undefined,legacy,'pilot:antigo')).status,200);
  assert.equal((await (await call({action:'login',login:'legado@example.test',password:original})).json()).account,'pilot:antigo');
  assert.equal((await (await call({action:'login',login:'antigo',password:original})).json()).account,'pilot:antigo');
  const code=await (await call({action:'issueRecovery'},legacy,'pilot:antigo')).json();
  await requestEmail('reset','legado@example.test');
  const legacyReset=latest();
  assert.equal((await call({action:'recover',login:'antigo',code:code.code,password:newPassword})).status,200);
  assert.equal((await confirm('reset',legacyReset,original)).status,400);
  const n=emails.length;
  assert.equal((await requestEmail('reset','desconhecido@example.test')).status,200);
  assert.equal(emails.length,n);
  for(let i=0;i<8;i++)assert.equal((await call({action:'requestEmail',purpose:'reset',email:'desconhecido@example.test'},'','',origin,'repeated')).status,200);
  assert.equal((await call({action:'requestEmail',purpose:'reset',email:'desconhecido@example.test'},'','',origin,'repeated')).status,429);
 }finally{
  globalThis.fetch=fetchOriginal;
  sqlite.close();
 }
});
