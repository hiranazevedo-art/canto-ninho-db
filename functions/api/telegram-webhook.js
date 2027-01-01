import {json} from './_security.js';
import {applyCareAction} from '../lib/personal-reminders.js';
import {linkHash,randomHex,telegramBotName} from '../lib/telegram-link.js';

export async function onRequest({request,env}){
 const {DB:db,TELEGRAM_WEBHOOK_SECRET:secret}=env;
 if(!db||!telegramBotName(env)||!secret)return json({error:'Serviço indisponível.'},503);
 if(request.method!=='POST')return json({error:'Método inválido.'},405);
 const received=request.headers.get('X-Telegram-Bot-Api-Secret-Token')||'';
 if(received.length!==secret.length)return json({error:'Acesso inválido.'},403);
 let diff=0;
 for(let i=0;i<secret.length;i++)diff|=secret.charCodeAt(i)^received.charCodeAt(i);
 if(diff)return json({error:'Acesso inválido.'},403);

 try{
  const {message,callback_query:callback}=await request.json();
  if(callback){
   const msg=callback.message, chat=msg?.chat;
   if(typeof callback.id!=='string'||chat?.type!=='private'||!Number.isSafeInteger(chat.id)||chat.id<=0||callback.from?.id!==chat.id)return json({ok:true});
   const answer=text=>json({method:'answerCallbackQuery',callback_query_id:callback.id,text,show_alert:true});
   const parts=/^cr:([a-f0-9]{32}):(\d{1,4}):(d|s)$/.exec(callback.data||'');
   if(!parts)return answer('Lembrete inválido.');
   const subscription=await db.prepare('SELECT owner_id FROM telegram_subscriptions WHERE chat_id=?').bind(String(chat.id)).first();
   if(!subscription)return answer('Conecte sua conta novamente.');
   const result=await applyCareAction(db,subscription.owner_id,parts[1],Number(parts[2]),parts[3]==='d'?'done':'snooze',Date.now(),'telegram',String(chat.id));
   return answer(result.message||result.error||'Não foi possível registrar a ação.');
  }
  if(message?.chat?.type!=='private'||!Number.isSafeInteger(message.chat.id)||message.chat.id<=0||
   message.from?.id!==message.chat.id||typeof message.text!=='string')return json({ok:true});
  const chatId=String(message.chat.id);
  const reply=text=>json({method:'sendMessage',chat_id:chatId,text});
  if(message.text.trim()==='/stop'){
   await db.batch([
    db.prepare('DELETE FROM telegram_links WHERE chat_id=?').bind(chatId),
    db.prepare('DELETE FROM telegram_subscriptions WHERE chat_id=?').bind(chatId)
   ]);
   return reply('Os lembretes pelo Telegram foram desativados. Você pode conectar novamente em Configurações no Canto & Ninho.');
  }
  if(!/^\/start(?:\s|$)/.test(message.text))return json({ok:true});
  const token=message.text.match(/^\/start ([a-f0-9]{48})$/)?.[1];
  if(!token)return reply('Para conectar sua conta, abra Configurações → Notificações no Canto & Ninho e toque em Conectar Telegram.');
  const code=randomHex(6);
  const result=await db.prepare(`UPDATE telegram_links SET chat_id=?,proof_hash=?
   WHERE token_hash=? AND expires_at>unixepoch() AND (chat_id IS NULL OR chat_id=?)`)
   .bind(chatId,await linkHash(code),await linkHash(token),chatId).run();
  return result.meta?.changes
   ?reply('Código para conectar o Canto & Ninho: '+code+'\n\nVolte ao aplicativo e cole o código em Configurações → Notificações. Expira em até 10 minutos.')
   :reply('O link expirou ou já foi aberto em outra conversa. Volte ao Canto & Ninho para gerar outro.');
 }catch(error){
  console.warn('Falha ao processar atualização do Telegram',error?.name);
  return json({error:'Falha ao processar atualização.'},503);
 }
}
