import {auth,accountMatches,sameOrigin,json} from './_security.js';
import {applyCareAction,careState,validToken} from '../lib/personal-reminders.js';
export async function onRequest({request,env}){
 if(!env.DB)return json({error:'Serviço indisponível.'},503);
 if(request.method!=='POST'||!sameOrigin(request))return json({error:'Método ou origem inválida.'},403);
 const owner=await auth(request,env);
 if(!owner||!accountMatches(request,owner))return json({error:'Entre na conta para responder ao lembrete.'},401);
 try{
  const text=await request.text();if(text.length>1024)return json({error:'Solicitação inválida.'},400);
  const {token,generation,action,source}=JSON.parse(text);
  if(!validToken(token,generation))return json({error:'Lembrete inválido.'},400);
  if(action==='inspect'){
   const state=await careState(env.DB,owner,token,generation);
   if(state.error)return json({error:state.error},409);
   return json({kind:state.row.kind,name:state.current.name||'',date:state.row.kind==='task'?state.current.date:null,bird:state.row.kind==='task'?state.current.bird:null});
  }
  const result=await applyCareAction(env.DB,owner,token,generation,action,Date.now(),source==='push'?'push':'app');
  return json(result,result.ok?200:409);
 }catch(error){console.warn('Falha ao responder lembrete',error?.name);return json({error:'Não foi possível registrar a ação.'},503)}
}
