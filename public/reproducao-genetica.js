'use strict';

globalThis.createCantoOffspringRules=function(speciesCode){
 const mutationKey=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
 const offspringTraits=[['dilution','Diluição dominante'],['agata','Ágata'],['canela','Canela'],['isabel','Isabel']];
 const tarimTraits=[['dilution','Diluição dominante'],['bruno','Canela'],['pastel','Ágata'],['topaz','Topázio']];
 const tarimMutationOptions=[
  ['Ancestral','Clássico'],['Canela','Bruno|Bruino'],['Ágata','Pastel|Pastello'],
  ['Isabel','Canela Pastel|Bruno-pastel|Isabella'],
  ['Diluído','Diluição|Diluído (fator simples)'],
  ['Duplo Diluído','Dupla diluição|Duplo-diluído (fator duplo)|Doppia dilizione'],
  ['Topázio','Topazio'],['Ino / Rubino','Rubino|Rubina'],
  ['Canela Diluído','Bruno diluído'],['Ágata Diluído','Pastel diluído'],['Isabel Diluído','Isabel diluída'],
  ['Canela Duplo Diluído','Bruno duplo diluído'],['Ágata Duplo Diluído','Pastel duplo diluído'],
  ['Isabel Duplo Diluído','Isabel duplo diluída'],
  ['Passepartout',''],['Silice (fator simples)','Silice']
 ];
 const isTarim=value=>forecastSpeciesCode(value)===forecastSpeciesCode('Spinus cucullatus');
 const traitsForSpecies=value=>isTarim(value)?tarimTraits:offspringTraits;
 function forecastSpeciesCode(value){
  const code=speciesCode(value);
  return code===speciesCode('Carduelis cucullata')?speciesCode('Spinus cucullatus'):code;
 }
 const offspringTraitStates=(trait,male)=>trait==='dilution'
  ?[['0','Ancestral'],['1','Diluído'],['2','Duplo-diluído']]
  :trait==='topaz'?[['0','Sem a variante'],['1','Portador'],['2','Expressa Topázio']]
  :[['0',male?'Ancestral sem a variante':'Ancestral'],...(male?[['1','Portador']]:[]),[male?'2':'1','Expressa a mutação']];
 function offspringTraitState(bird,trait,male){
  const explicit=bird.tarinInheritance?.[trait];
  if(offspringTraitStates(trait,male).some(([value])=>value===explicit))return Number(explicit);
  const variation=mutationKey(bird.mutationVariation);
  const tarim=isTarim(bird.scientific);
  if(trait==='dilution'){
   const states=new Map([
    ['ancestral',0],['diluicao',1],['dupla diluicao',2],
    ['diluido fator simples',1],['duplo diluido fator duplo',2]
   ]);
   if(tarim){
    if(/^(?:(?:canela|agata|isabel) )?duplo diluid[oa]$/.test(variation))return 2;
    if(/^(?:(?:canela|agata|isabel) )?diluid[oa]$/.test(variation))return 1;
   }
   return states.get(variation);
  }
  if(trait==='topaz'){
   const carrier=Array.isArray(bird.mutationCarriers)&&bird.mutationCarriers.some(value=>mutationKey(value)==='topazio');
   if(variation==='topazio')return carrier?undefined:2;
   return carrier?1:undefined;
  }
  const alternate=tarim?{bruno:'canela',pastel:'agata'}[trait]:undefined;
  const carrier=Array.isArray(bird.mutationCarriers)&&bird.mutationCarriers.some(value=>{
   const name=mutationKey(value);
   return name===trait||name===alternate;
  });
  const expressed=variation===trait||(alternate&&
   [alternate,alternate+' diluido',alternate+' diluida',alternate+' duplo diluido',alternate+' duplo diluida'].includes(variation));
  if(expressed)return carrier?undefined:male?2:1;
  if(carrier)return male?1:undefined;
  if(!male&&variation==='ancestral')return 0;
 }
 function dilutionForecast(male,female){
  const results=[0,0,0];
  for(const paternal of [male>0?1:0,male===2?1:0])
   for(const maternal of [female>0?1:0,female===2?1:0])results[paternal+maternal]+=25;
  return results;
 }
 function sexLinkedForecast(male,female){
  if(male===undefined)return {};
  const sons=female===undefined?null:[0,0,0];
  const daughters=[0,0];
  for(const allele of [male>0?1:0,male===2?1:0]){
   if(sons)sons[allele+female]+=50;
   daughters[allele]+=50;
  }
  return {sons,daughters};
 }

 return {offspringTraits,tarimTraits,tarimMutationOptions,isTarim,traitsForSpecies,forecastSpeciesCode,offspringTraitStates,offspringTraitState,dilutionForecast,sexLinkedForecast,mutationKey};
};
