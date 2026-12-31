'use strict';

globalThis.createCantoOffspringForecast=function(rules,findBird){
 const {isTarim,traitsForSpecies,tarimTraits,forecastSpeciesCode,offspringTraitStates,offspringTraitState,dilutionForecast,sexLinkedForecast}=rules;

 function renderHypotheticalCross(slot,display){
  slot.innerHTML=`<h4 class="offspring-forecast-title">Simulação hipotética</h4>
  <p class="offspring-forecast-note">Escolha um modelo para explorar um cruzamento. O cálculo depende da hipótese escolhida, cuja aplicação à linhagem precisa ser confirmada.</p>
  <label for="offspring-model">Modelo de herança</label>
  <select id="offspring-model">
   <option value="">Selecione um modelo</option>
   <option value="dilution">Diluição dominante</option>
   <option value="recessive">Autossômica recessiva</option>
   <option value="sexLinked">Recessiva ligada ao sexo</option>
  </select>
  <div class="form-grid" data-hypothetical-parents hidden></div>
  <div data-hypothetical-result role="status"></div>`;
  const model=slot.querySelector('#offspring-model');
  const parents=slot.querySelector('[data-hypothetical-parents]');
  const result=slot.querySelector('[data-hypothetical-result]');
  function updateResult(){
   const paternal=parents.querySelector('#offspring-paternal').value;
   const maternal=parents.querySelector('#offspring-maternal').value;
   if(paternal===''||maternal===''){
    result.textContent='Informe a condição dos dois pais para simular o cruzamento.';
    return;
   }
   const a=Number(paternal),b=Number(maternal);
   if(model.value==='sexLinked'){
    const {sons,daughters}=sexLinkedForecast(a,b);
    result.innerHTML=`<div class="offspring-forecast-sex">
     <section><h6>Filhas</h6><ul>${display(daughters,['Sem a variante','Expressam a mutação'])}</ul></section>
     <section><h6>Filhos</h6><ul>${display(sons,['Sem a variante','Portadores','Expressam a mutação'])}</ul></section>
    </div><small class="offspring-forecast-note">Percentuais dentro de cada sexo.</small>`;
    return;
   }
   const labels=model.value==='dilution'?['Ancestral para diluição','Diluído','Duplo-diluído']
    :['Sem a variante','Portadores','Expressam a mutação'];
   result.innerHTML=`<ul class="offspring-forecast-results">${display(dilutionForecast(a,b),labels)}</ul>
    <small class="offspring-forecast-note">Probabilidades por filhote no cenário simulado.</small>`;
  }
  model.addEventListener('change',()=>{
   parents.hidden=!model.value;
   result.replaceChildren();
   if(!model.value){parents.replaceChildren();return;}
   const trait=model.value==='recessive'?'topaz':model.value;
   parents.innerHTML=[['paternal','Macho',true],['maternal','Fêmea',false]].map(([key,label,male])=>{
    const states=offspringTraitStates(trait,male);
    return `<div><label for="offspring-${key}">${label} no cenário</label>
     <select id="offspring-${key}">
      <option value="">Selecione a condição</option>
      ${states.map(([value,text])=>`<option value="${value}">${text==='Expressa Topázio'?'Expressa a mutação':text}</option>`).join('')}
     </select></div>`;
   }).join('');
   updateResult();
  });
  parents.addEventListener('change',updateResult);
 }

 function setupOffspringForecast(form){
  const male=form.elements.namedItem('male'),female=form.elements.namedItem('female');
  const slot=document.createElement('section');
  slot.className='wide notice offspring-forecast';
  slot.setAttribute('aria-live','polite');
  const grid=form.querySelector('.form-grid');
  const after=Array.from(grid.children).find(child=>child.contains(female));
  if(after)after.after(slot);else grid.append(slot);
  const display=(rates,labels)=>rates.map((rate,index)=>rate?`<li><strong>${rate}%</strong> ${labels[index]}</li>`:'').join('');
  const update=()=>{
   const father=findBird(male.value),mother=findBird(female.value);
   const species=forecastSpeciesCode(father?.scientific);
   slot.hidden=!(species&&species===forecastSpeciesCode(mother?.scientific));
   if(slot.hidden){slot.replaceChildren();return;}
   if(!isTarim(father.scientific)){renderHypotheticalCross(slot,display);return;}
   const dilutionMale=offspringTraitState(father,'dilution',true);
   const dilutionFemale=offspringTraitState(mother,'dilution',false);
   const dilutionRates=dilutionMale===undefined||dilutionFemale===undefined
    ?null:dilutionForecast(dilutionMale,dilutionFemale);
   const allDiluted=dilutionRates?.[1]===100;
   const dilution=dilutionRates
    ?`<div class="offspring-forecast-group"><h5 class="offspring-forecast-trait">Diluição dominante</h5>
     <ul class="offspring-forecast-results">${display(dilutionRates,['Ancestral','Diluído','Duplo-diluído'])}</ul></div>`
    :'<p><strong>Diluição dominante</strong> · Dados insuficientes para calcular.</p>';
   const missing=(parent,label)=>`<p class="offspring-forecast-missing">Informe a condição ${parent} para ${label}.</p>`;
   const traits=traitsForSpecies(father.scientific);
   const topazMale=offspringTraitState(father,'topaz',true),topazFemale=offspringTraitState(mother,'topaz',false);
   const topaz=traits===tarimTraits
    ?topazMale===undefined||topazFemale===undefined
     ?`<p><strong>Topázio</strong> · Dados insuficientes para calcular.${topazMale!==undefined? ' Informe a condição da fêmea.':topazFemale!==undefined?' Informe a condição do macho.':''}</p>`
     :`<div class="offspring-forecast-group"><h5 class="offspring-forecast-trait">Topázio · Autossômica recessiva</h5>
      <ul class="offspring-forecast-results">${display(dilutionForecast(topazMale,topazFemale),['sem a variante','portadores de Topázio','Topázio'])}</ul></div>`
    :'';
   const outputs=traits.filter(([trait])=>trait!=='dilution'&&trait!=='topaz').map(([trait,label])=>{
    const a=offspringTraitState(father,trait,true),b=offspringTraitState(mother,trait,false);
    if(a===undefined&&b===undefined)return `<p><strong>${label}</strong> · Dados insuficientes para calcular.</p>`;
    const {sons,daughters}=sexLinkedForecast(a,b);
    const femaleLabels=allDiluted?[`diluídas sem ${label}`,`diluídas e ${label}`]:[`sem ${label}`,label];
    const maleLabels=allDiluted
     ?[`diluídos sem a variante ${label}`,`diluídos portadores de ${label}`,`diluídos e ${label}`]
     :[`sem a variante ${label}`,`portadores de ${label}`,label];
    return `<div class="offspring-forecast-group"><h5 class="offspring-forecast-trait">${label} · Ligada ao sexo</h5><div class="offspring-forecast-sex">
    <section><h6>Filhas</h6>${daughters?`<ul>${display(daughters,femaleLabels)}</ul>`:missing('do macho',label)}</section>
    <section><h6>Filhos</h6>${sons?`<ul>${display(sons,maleLabels)}</ul>`:missing(a===undefined?'do macho':'da fêmea',label)}</section></div></div>`;
   });
   slot.innerHTML=`<h4 class="offspring-forecast-title">Previsão dos filhotes</h4>${dilution}${outputs.join('')}${topaz}
    <small class="offspring-forecast-note">Percentuais de mutações ligadas ao sexo dentro de cada sexo. Simulação por filhote conforme o modelo de herança indicado.</small>`;
  };
  male.addEventListener('change',update);
  female.addEventListener('change',update);
  update();
 }

 return setupOffspringForecast;
};
