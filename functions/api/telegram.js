import {accountMatches,auth,json,sameOrigin} from './_security.js';
import {linkHash,randomHex,telegramBotName} from '../lib/telegram-link.js';

export async function onRequest({request,env}){
 const {DB:db}=env;
 const bot=telegramBotName(env);
 if(!db||!bot||!env.TELEGRAM_WEBHOOK_SECRET||!env.PUSH)
  return json({error:'O Telegram ainda não foi configurado neste ambiente.'},503);

 try{
  const owner=await auth(request,env);
  if(!owner||!accountMatches(request,owner))return json({error:'Entre na conta para gerenciar o Telegram.'},401);
  if(request.method==='GET'){
   const row=await db.prepare('SELECT 1 FROM telegram_subscriptions WHERE owner_id=?').bind(owner).first();
   const pending=await db.prepare('SELECT chat_id FROM telegram_links WHERE owner_id=? AND expires_at>unixepoch()').bind(owner).first();
   return json({enabled:Boolean(row),pending:Boolean(pending),awaitingCode:Boolean(pending?.chat_id)});
  }
  if(request.method!=='POST')return json({error:'Método inválido.'},405);
  if(!sameOrigin(request))return json({error:'Origem inválida.'},403);
  let body;
  try{body=await request.json()}catch{return json({error:'Pedido inválido.'},400)}

  if(body?.action==='start'){
   const token=randomHex(24);
   const [created]=await db.batch([
    db.prepare(`INSERT INTO telegram_links(owner_id,token_hash,expires_at)
     SELECT ?,?,unixepoch()+600 WHERE NOT EXISTS(SELECT 1 FROM telegram_subscriptions WHERE owner_id=?)
     ON CONFLICT(owner_id) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at,chat_id=NULL,proof_hash=NULL`)
     .bind(owner,await linkHash(token),owner),
    db.prepare('DELETE FROM telegram_links WHERE expires_at<=unixepoch()')
   ]);
   if(!created.meta?.changes)return json({error:'Desconecte o Telegram atual antes de conectar outro.'},409);
   return json({url:'https://t.me/'+bot+'?start='+token});
  }
  if(body?.action==='confirm'){
   const code=typeof body.code==='string'?body.code.trim().toLowerCase():'';
   const invalid=()=>json({error:'Código inválido ou expirado. Confira a mensagem do bot ou gere outro vínculo.'},400);
   if(!/^[a-f0-9]{12}$/.test(code))return invalid();
   const digest=await linkHash(code);
   const [linked]=await db.batch([
    db.prepare(`INSERT OR IGNORE INTO telegram_subscriptions(owner_id,chat_id,linked_at)
     SELECT owner_id,chat_id,? FROM telegram_links
     WHERE owner_id=? AND proof_hash=? AND expires_at>unixepoch() AND chat_id IS NOT NULL`).bind(Date.now(),owner,digest),
    db.prepare(`DELETE FROM telegram_links WHERE owner_id=? AND proof_hash=? AND
     EXISTS(SELECT 1 FROM telegram_subscriptions WHERE owner_id=?)`).bind(owner,digest,owner)
   ]);
   if(!linked.meta?.changes){
    const occupied=await db.prepare(`SELECT 1 FROM telegram_links l JOIN telegram_subscriptions s ON s.chat_id=l.chat_id
     WHERE l.owner_id=? AND l.proof_hash=? AND l.expires_at>unixepoch()`).bind(owner,digest).first();
    return occupied?json({error:'Este Telegram já está vinculado a outra conta. Desconecte-o na conta anterior.'},409):invalid();
   }
   return json({enabled:true});
  }
  if(body?.action==='disable'){
   await db.batch([
    db.prepare('DELETE FROM telegram_links WHERE owner_id=?').bind(owner),
    db.prepare('DELETE FROM telegram_subscriptions WHERE owner_id=?').bind(owner)
   ]);
   return json({enabled:false});
  }
  if(body?.action==='test')return env.PUSH.fetch('https://push.internal/telegram-test',{
   method:'POST',body:JSON.stringify({owner})
  });
  return json({error:'Operação inválida.'},400);
 }catch(error){
  console.warn('Falha na configuração Telegram',error?.name);
  return json({error:'O Telegram está indisponível. Confira a configuração e o banco de dados.'},503);
 }
}
