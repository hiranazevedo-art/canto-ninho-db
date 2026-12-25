import {accountMatches,json,toHex} from '../api/_security.js';

const validEmail = email => email.length<=254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/.test(email);
const randomHex = size => toHex(crypto.getRandomValues(new Uint8Array(size)));
const hash = async value => toHex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))));
const normalizedEmail = value => typeof value==='string'?value.trim().toLowerCase():'';
const purposes = new Set(['signup','reset','link']);

export async function emailFeatures(env,request){
 try{
  const url=new URL(env.APP_ORIGIN);
  const ready=url.protocol==='https:'&&url.href===url.origin+'/'&&url.origin===new URL(request.url).origin
   &&!!env.RESEND_API_KEY&&!!env.ACCOUNT_EMAIL_FROM;
  if(!ready)return {emailReady:false,publicSignup:false};
  const tables=await env.DB.prepare(`SELECT count(*) AS total FROM sqlite_master WHERE type='table'
   AND name IN ('account_emails','account_email_links','account_email_limits','account_recovery')`).first();
  const emailReady=tables?.total===4;
  return {emailReady,publicSignup:emailReady&&env.PUBLIC_SIGNUP==='1'};
 }catch{return {emailReady:false,publicSignup:false}}
}

export async function accountForEmail(db,value){
 const email=normalizedEmail(value);
 if(!validEmail(email))return null;
 // An installation without the optional migration still supports legacy logins.
 const exists=await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='account_emails'").first();
 if(!exists)return null;
 return (await db.prepare('SELECT account_id FROM account_emails WHERE email=?').bind(email).first())?.account_id||null;
}

async function reserve(db,scope,bucket,max){
 const result=await db.prepare(`INSERT INTO account_email_limits(scope,bucket,total) VALUES(?,?,1)
  ON CONFLICT(scope,bucket) DO UPDATE SET total=total+1 WHERE total<?`).bind(scope,bucket,max).run();
 return !!result.meta?.changes;
}

async function sendLink(env,email,purpose,token){
 const link=new URL(env.APP_ORIGIN);
 link.hash=new URLSearchParams({acao:purpose,chave:token});
 const subject={signup:'Confirme seu cadastro',reset:'Redefina sua senha',link:'Confirme seu e-mail'}[purpose];
 const response=await fetch('https://api.resend.com/emails',{
  method:'POST',
  redirect:'manual',
  signal:AbortSignal.timeout(8000),
  headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json'},
  body:JSON.stringify({from:env.ACCOUNT_EMAIL_FROM,to:[email],subject:subject+' | Canto & Ninho',
   text:subject+' no Canto & Ninho:\n\n'+link.href+'\n\nO link vale por 30 minutos. Se você não solicitou, pode ignorar este e-mail.'})
 });
 if(!response.ok)throw Error('Envio recusado pelo provedor');
}

export async function handleEmailAction({request,env,d,active,newCredentials,startSession}){
 const {DB:db}=env;
 const {emailReady,publicSignup}=await emailFeatures(env,request);
 const purpose=d.purpose;
 if(!purposes.has(purpose))return json({error:'Operação inválida.'},400);
 if(!emailReady||(purpose==='signup'&&!publicSignup))return json({error:'Este recurso está indisponível neste endereço.'},503);
 if(purpose==='link'&&(!active||!accountMatches(request,active)))return json({error:'Entre na conta que deseja vincular.'},401);
 if(purpose!=='link'&&active)return json({error:'Saia da conta ativa para continuar.'},409);

 if(d.action==='requestEmail'){
  const email=normalizedEmail(d.email);
  if(!validEmail(email))return json({error:'Informe um e-mail válido.'},400);
  const hour=Math.floor(Date.now()/3600000);
  const day=Math.floor(hour/24);
  const ip=request.headers.get('cf-connecting-ip')||'';
  if(!(await reserve(db,'ip:'+await hash(env.SESSION_SECRET+'|'+ip),hour,8)))
   return json({error:'Muitas solicitações. Tente novamente mais tarde.'},429);
  const current=await db.prepare('SELECT account_id FROM account_emails WHERE email=?').bind(email).first();
  if(purpose==='signup'&&current||purpose==='reset'&&!current||purpose==='link'&&current)return json({ok:true});
  if(purpose==='link'&&await db.prepare('SELECT 1 FROM account_emails WHERE account_id=?').bind(active).first())return json({ok:true});
  if(!(await reserve(db,'email:'+await hash(env.SESSION_SECRET+'|'+email),hour,3)))return json({ok:true});
  const allowance={signup:55,reset:15,link:10}[purpose];
  if(!(await reserve(db,'mail:'+purpose,day*24,allowance)))return json({ok:true});
  const token=randomHex(32), digest=await hash(token);
  await db.batch([
   db.prepare('DELETE FROM account_email_limits WHERE bucket < ?').bind(hour-48),
   db.prepare('DELETE FROM account_email_links WHERE expires_at <= unixepoch()'),
   db.prepare('INSERT INTO account_email_links VALUES(?,?,?,?,unixepoch()+1800)')
    .bind(digest,purpose,email,purpose==='link'?active:current?.account_id||null)
  ]);
  try{await sendLink(env,email,purpose,token)}
  catch{
   console.error('Falha no envio de e-mail de conta');
   // O provedor pode ter aceitado o envio antes de um timeout.
  }
  return json({ok:true});
 }

 const invalid=()=>json({error:'Link inválido, expirado ou já usado. Solicite outro.'},400);
 if(typeof d.token!=='string'||!/^[a-f0-9]{64}$/.test(d.token))return invalid();
 if(purpose!=='link'&&(typeof d.password!=='string'||d.password.length<12||d.password.length>128))
  return json({error:'A senha deve ter de 12 a 128 caracteres.'},400);
 const digest=await hash(d.token);
 const eligible='token_hash=? AND purpose=? AND expires_at>unixepoch()';
 const link=await db.prepare('SELECT email,account_id FROM account_email_links WHERE '+eligible).bind(digest,purpose).first();
 if(!link||purpose==='link'&&link.account_id!==active)return invalid();
 const consume=db.prepare('DELETE FROM account_email_links WHERE '+eligible).bind(digest,purpose);

 if(purpose==='link'){
  const [linked]=await db.batch([
   db.prepare(`INSERT OR IGNORE INTO account_emails(email,account_id)
    SELECT email,account_id FROM account_email_links WHERE ${eligible} AND account_id=?`).bind(digest,purpose,active),
   consume
  ]);
  return linked.meta?.changes?json({ok:true}):invalid();
 }

 const credentials=await newCredentials(d.password);
 if(purpose==='signup'){
  const account='pilot:email-'+randomHex(12);
  const response=await startSession(env,account,credentials[0],201);
  const [created]=await db.batch([
   db.prepare(`INSERT INTO accounts(id,password_salt,password_hash)
    SELECT ?,?,? FROM account_email_links AS l WHERE ${eligible}
    AND NOT EXISTS(SELECT 1 FROM account_emails WHERE email=l.email)`).bind(account,...credentials,digest,purpose),
   db.prepare(`INSERT INTO account_emails(email,account_id)
    SELECT email,? FROM account_email_links WHERE ${eligible}
    AND EXISTS(SELECT 1 FROM accounts WHERE id=?)`).bind(account,digest,purpose,account),
   consume
  ]);
  return created.meta?.changes?response:invalid();
 }
 const account=link.account_id;
 const response=await startSession(env,account,credentials[0]);
 const lookup=`EXISTS(SELECT 1 FROM account_email_links AS l JOIN account_emails AS e
  ON e.email=l.email AND e.account_id=l.account_id WHERE ${eligible} AND l.account_id=?)`;
 const [updated]=await db.batch([
  db.prepare(`UPDATE accounts SET password_salt=?,password_hash=? WHERE id=? AND ${lookup}`)
   .bind(...credentials,account,digest,purpose,account),
  db.prepare(`DELETE FROM account_recovery WHERE account_id=? AND ${lookup}`).bind(account,digest,purpose,account),
  db.prepare('DELETE FROM account_email_links WHERE purpose=? AND account_id=? AND '+lookup)
   .bind(purpose,account,digest,purpose,account)
 ]);
 return updated.meta?.changes?response:invalid();
}
