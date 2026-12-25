import {accountForEmail,emailFeatures,handleEmailAction} from '../lib/account-email.js';
import {auth,json,toHex,sign,derive,sameOrigin,sessionCookie,clearCookie,accountMatches} from './_security.js';
import {pushEndpoint,pushDeviceId} from '../lib/push-subscription.js';

const passwordVersion='pbkdf2-sha256-100000:';
const currentIterations=100000;
const legacyIterations=180000;
const inviteLifetime=7*24*60*60;
const pilotLimit=10;
const validLogin=login=>/^[a-z0-9][a-z0-9_-]{2,31}$/.test(login)&&login!=='owner';
const normalizeLogin=value=>typeof value==='string'?value.trim().toLowerCase():'';
const tokenHash=async token=>toHex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))));

async function newCredentials(password){
 const salt=toHex(crypto.getRandomValues(new Uint8Array(16)));
 return [salt,passwordVersion+await derive(password,salt,currentIterations)];
}
async function startSession(env,account,salt,status=200){
 const response=json({ok:true,account},status);
 response.headers.append('Set-Cookie',sessionCookie(await sign(env.SESSION_SECRET,account,salt)));
 return response;
}

async function verifyPassword(db,request,account,password){
 const invalid=()=>json({error:'Credenciais inválidas'},401);
 if(typeof password!=='string'||password.length>128)return invalid();
 const user=await db.prepare('SELECT password_salt,password_hash FROM accounts WHERE id=?').bind(account).first();
 if(!user)return invalid();
 const storedHash=user.password_hash;
 const versioned=storedHash.startsWith(passwordVersion);
 const expected=versioned?storedHash.slice(passwordVersion.length):storedHash;
 if(!/^[a-f0-9]{64}$/.test(expected))return invalid();
 // Bloqueio: 10 senhas erradas em 15 min por conta e endereço. Falha no contador não impede o login.
 const key=await tokenHash(account+'|'+(request.headers.get('cf-connecting-ip')||''));
 const now=Math.floor(Date.now()/1000);
 try{
  await db.prepare('CREATE TABLE IF NOT EXISTS login_attempts(key TEXT PRIMARY KEY,count INTEGER NOT NULL,reset INTEGER NOT NULL)').run();
  const tries=await db.prepare('SELECT count FROM login_attempts WHERE key=? AND reset>?').bind(key,now).first();
  if(tries?.count>=10)return json({error:'Muitas tentativas. Aguarde 15 minutos.'},429);
 }catch{console.warn('Contador de login indisponível');}
 const hash=await derive(password,user.password_salt,versioned?currentIterations:legacyIterations);
 let diff=0;
 for(let i=0;i<expected.length;i++)diff|=expected.charCodeAt(i)^hash.charCodeAt(i);
 try{
  if(diff)await db.prepare('INSERT INTO login_attempts(key,count,reset) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN reset>? THEN count+1 ELSE 1 END,reset=CASE WHEN reset>? THEN reset ELSE excluded.reset END').bind(key,now+900,now,now).run();
  else await db.prepare('DELETE FROM login_attempts WHERE key=?').bind(key).run();
 }catch{console.warn('Contador de login indisponível');}
 return diff?invalid():user.password_salt;
}

export async function onRequest(context){
 const trace={step:'sessão atual'};
 try{return await handleAccount(context,trace)}
 catch(error){
  const message=String(error?.message||'')+' '+String(error?.cause?.message||'');
  const reason=[
   [/no such table/i,'tabela ausente'],
   [/no such column/i,'coluna ausente'],
   [/foreign key/i,'chave estrangeira'],
   [/constraint/i,'restrição do banco'],
   [/read.?only/i,'banco somente leitura'],
   [/timeout|timed out/i,'tempo limite'],
   [/D1_ERROR/i,'erro do D1']
  ].find(([pattern])=>pattern.test(message))?.[1]||'causa não classificada';
  console.error('Falha na operação de conta',trace.step,reason);
  return json({error:'Não foi possível concluir a operação da conta. Consulte os logs da implantação.'},500);
 }
}

async function handleAccount({request,env},trace){
 if(!env.DB||!env.SESSION_SECRET)return json({error:'Configuração do servidor incompleta'},503);
 const db=env.DB;
 const active=await auth(request,env);
 if(request.method==='GET')return json({account:active,...await emailFeatures(env,request)});
 if(request.method!=='POST')return json({error:'Método inválido'},405);
 if(!sameOrigin(request))return json({error:'Origem inválida'},403);
 let d;
 try{d=await request.json()}catch{return json({error:'JSON inválido'},400)}
 if(!d||typeof d!=='object')return json({error:'JSON inválido'},400);
 trace.step='processar operação';
 const action=d.action;
 if(action==='requestEmail'||action==='confirmEmail'){
  trace.step='cadastro ou recuperação por e-mail';
  if(action==='requestEmail'&&d.purpose==='link'){
   if(!active||!accountMatches(request,active))return json({error:'Entre na conta que deseja vincular.'},401);
   const verified=await verifyPassword(db,request,active,d.password);
   if(verified instanceof Response)return verified;
  }
  return handleEmailAction({request,env,d,active,newCredentials,startSession});
 }
 if(action==='logout'){
  if(active&&!accountMatches(request,active))return json({error:'A conta ativa mudou. Reabra o aplicativo.'},409);
  const endpoint=pushEndpoint(d.endpoint);
  if(active&&endpoint)await db.prepare('DELETE FROM push_subscriptions WHERE owner_id=? AND device_id=?')
   .bind(active,await pushDeviceId(endpoint)).run();
  const response=json({ok:true});
  response.headers.append('Set-Cookie',clearCookie);
  return response;
 }
 if(action==='status'){
  const existing=await db.prepare('SELECT id FROM accounts WHERE id=?').bind('owner').first();
  return json({registered:!!existing});
 }
 if(action==='createInvite'){
  if(active!=='owner')return json({error:'Somente a conta proprietária pode criar convites.'},403);
  if((await emailFeatures(env,request)).publicSignup)
   return json({error:'O cadastro gratuito por e-mail já está ativo. Convites existentes continuam válidos até o vencimento.'},410);
  const login=normalizeLogin(d.login);
  if(!validLogin(login))return json({error:'Use de 3 a 32 caracteres: letras sem acento, números, hífen ou sublinhado.'},400);
  const token=toHex(crypto.getRandomValues(new Uint8Array(32)));
  const expiresAt=Math.floor(Date.now()/1000)+inviteLifetime;
  const result=await db.prepare(`INSERT INTO pilot_invites(login,token_hash,expires_at)
   SELECT ?,?,? WHERE
    (SELECT count(*) FROM pilot_invites WHERE redeemed_at IS NOT NULL OR expires_at>unixepoch())<?
   ON CONFLICT(login) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at
   WHERE pilot_invites.redeemed_at IS NULL AND pilot_invites.expires_at<=unixepoch()`)
   .bind(login,await tokenHash(token),expiresAt,pilotLimit).run();
  if(!result.meta?.changes)return json({error:'Identificador já convidado ou limite de dez vagas atingido.'},409);
  return json({login,token,expiresAt},201);
 }
 const login=normalizeLogin(d.login);
 if(action==='issueRecovery'){
  if(!active||!accountMatches(request,active))return json({error:'Entre novamente para gerar um código.'},401);
  const code=toHex(crypto.getRandomValues(new Uint8Array(24)));
  await db.prepare(`INSERT INTO account_recovery(account_id,code_hash) VALUES(?,?)
   ON CONFLICT(account_id) DO UPDATE SET code_hash=excluded.code_hash`).bind(active,await tokenHash(code)).run();
  return json({code});
 }
 if(action==='recover'){
  if(active)return json({error:'Saia da conta ativa para redefinir a senha.'},409);
  const invalid=()=>json({error:'Identificador ou código de recuperação inválido.'},400);
  const code=typeof d.code==='string'?d.code.trim().toLowerCase():'';
  const byEmail=login.includes('@');
  if((login&&!byEmail&&!validLogin(login))||!/^[a-f0-9]{48}$/.test(code))return invalid();
  if(typeof d.password!=='string'||d.password.length<12||d.password.length>128)
   return json({error:'Senha deve conter de 12 a 128 caracteres.'},400);
  const account=byEmail?await accountForEmail(db,login):login?'pilot:'+login:'owner';
  if(!account)return invalid();
  trace.step='validar código de recuperação';
  const digest=await tokenHash(code);
  const eligible=await db.prepare('SELECT 1 FROM account_recovery WHERE account_id=? AND code_hash=?').bind(account,digest).first();
  if(!eligible)return invalid();
  trace.step='preparar nova credencial';
  const credentials=await newCredentials(d.password);
  trace.step='preparar nova sessão';
  const response=await startSession(env,account,credentials[0]);
  trace.step='gravar senha e consumir código';
  // Batch consumes the code and updates credentials in one transaction.
  const emailLinks=await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='account_email_links'").first();
  const [updated]=await db.batch([
   db.prepare(`UPDATE accounts SET password_salt=?,password_hash=? WHERE id=?
    AND EXISTS(SELECT 1 FROM account_recovery WHERE account_id=? AND code_hash=?)`)
    .bind(...credentials,account,account,digest),
   ...(emailLinks?[db.prepare(`DELETE FROM account_email_links WHERE purpose='reset' AND account_id=?
    AND EXISTS(SELECT 1 FROM account_recovery WHERE account_id=? AND code_hash=?)`).bind(account,account,digest)]:[]),
   db.prepare('DELETE FROM account_recovery WHERE account_id=? AND code_hash=?').bind(account,digest)
  ]);
  if(!updated.meta?.changes)return invalid();
  return response;
 }
 if(action==='register'||action==='redeem'){
  if(active)return json({error:'Saia da conta ativa antes de cadastrar outro acesso.'},409);
  if(typeof d.password!=='string'||d.password.length<12||d.password.length>128)
   return json({error:'Senha deve conter de 12 a 128 caracteres'},400);
  if(action==='register'){
   if(!env.OWNER_SETUP_CODE||typeof d.setupCode!=='string'||d.setupCode!==env.OWNER_SETUP_CODE)
    return json({error:'Código de criação inválido'},403);
   const credentials=await newCredentials(d.password);
   const result=await db.prepare('INSERT OR IGNORE INTO accounts(id,password_salt,password_hash) VALUES(?,?,?)')
    .bind('owner',...credentials).run();
   if(!result.meta?.changes)return json({error:'Conta proprietária já criada'},409);
   return startSession(env,'owner',credentials[0],201);
  }
  if(typeof d.token!=='string'||!/^[a-f0-9]{64}$/.test(d.token))
   return json({error:'Convite inválido, expirado ou já utilizado.'},400);
  const digest=await tokenHash(d.token);
  const invite=await db.prepare('SELECT login FROM pilot_invites WHERE token_hash=? AND redeemed_at IS NULL AND expires_at>unixepoch()')
   .bind(digest).first();
  if(!invite)return json({error:'Convite inválido, expirado ou já utilizado.'},400);
  const credentials=await newCredentials(d.password);
  // The insert and redemption trigger run in the same SQLite statement.
  const created=await db.prepare(`INSERT INTO accounts(id,password_salt,password_hash)
   SELECT 'pilot:'||login,?,? FROM pilot_invites WHERE token_hash=? AND redeemed_at IS NULL AND expires_at>unixepoch()
   ON CONFLICT(id) DO NOTHING RETURNING id`).bind(...credentials,digest).first();
  if(!created)return json({error:'Convite inválido, expirado ou já utilizado.'},409);
  return startSession(env,created.id,credentials[0],201);
 }
 if(action==='login'){
  const byEmail=login.includes('@');
  const account=byEmail?await accountForEmail(db,login):login?'pilot:'+login:'owner';
  const invalid=()=>json({error:'Credenciais inválidas'},401);
  if(!account||(!byEmail&&login&&!validLogin(login))||typeof d.password!=='string'||d.password.length>128)return invalid();
  if(active&&active!==account)return json({error:'Saia da conta ativa antes de entrar em outra.'},409);
  const verified=await verifyPassword(db,request,account,d.password);
  return verified instanceof Response?verified:startSession(env,account,verified);
 }
 return json({error:'Ação desconhecida'},400);
}
