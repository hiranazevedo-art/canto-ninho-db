'use strict';

globalThis.createCantoRingStock=function({getRows,getState,getRecord,ringTypes,normalizeSpecies,birdSpeciesLabel,fmtDate,esc}){
 const ringStockGroups=[['sispass','SisPass'],['own','Próprias do criador'],['legacy','Sem classificação']];
 const ringStockFilters=[['','Todas'],['Disponível','Disponíveis'],['Utilizada','Utilizadas']];
 const ringStockGroup=ring=>ring.kind===ringTypes[0]?'sispass':ring.kind===ringTypes[1]?'own':'legacy';
 function ringStockCards(rows){
  const uiState=getState();
  const chosen=uiState.ringStockStatus||'';
  const query=normalizeSpecies(uiState.ringStockSearch).trim();
  const entries=rows.map(ring=>({ring,chick:getRecord('chicks',ring.chick),group:ringStockGroup(ring)}));
  const matches=entries.filter(({ring,chick})=>
   (!chosen||ring.status===chosen)&&
   (!query||[ring.code,ring.lot,chick?.name].some(value=>normalizeSpecies(value).includes(query))));
  return ringStockGroups.filter(([key])=>key!=='legacy'||entries.some(entry=>entry.group===key)).map(([key,title])=>{
   const groupEntries=entries.filter(entry=>entry.group===key);
   const groupRows=matches.filter(entry=>entry.group===key);
   const species=[...new Set(groupEntries.map(({ring})=>birdSpeciesLabel({scientific:ring.species})||ring.species).filter(Boolean))];
   const years=[...new Set(groupEntries.map(({ring})=>ring.year).filter(Boolean))].sort();
   const subtitle=[species.join(' e '),years.join(', ')].filter(Boolean).join(' · ');
   const limit=key==='sispass'?5:6;
   const expanded=uiState.ringStockExpanded?.[key]===true;
   const records=expanded?groupRows:groupRows.slice(0,limit);
   return `<section class="ring-stock-card ring-stock-${key}" aria-labelledby="ring-stock-title-${key}">
    <div class="ring-stock-card-head"><div><h3 id="ring-stock-title-${key}">${title}</h3>
    ${subtitle?`<p class="muted">${esc(subtitle)}</p>`:''}</div>
    ${groupRows.length>limit?`<button type="button" class="btn secondary small" data-ring-stock-expand="${key}" aria-expanded="${expanded}" aria-controls="ring-stock-table-${key}">${expanded?'Ver menos':'Ver todas'}</button>`:''}
    </div>
    <div class="ring-stock-table" id="ring-stock-table-${key}"><table aria-labelledby="ring-stock-title-${key}">
    <thead><tr><th scope="col">Número</th><th scope="col">Filhote / data</th><th scope="col">Situação</th></tr></thead>
    <tbody>${records.length?records.map(({ring,chick})=>{
     const status=ring.status||'Sem situação';
     const state=status==='Disponível'?'available':status==='Reservada'?'reserved':'other';
     const date=ring.usedAt?fmtDate(ring.usedAt).slice(0,5):'';
     const bird=chick?.name||(chick?'Filhote':'');
     return `<tr><td><button type="button" class="ring-stock-number" data-management="ring" data-id="${esc(ring.id)}" aria-label="Abrir ficha da anilha ${esc(ring.code)}">${esc(ring.code)}</button>
     ${ring.lot?`<small>lote ${esc(ring.lot)}</small>`:''}</td>
     <td>${esc([bird,date].filter(Boolean).join(' · ')||'—')}</td><td><span class="ring-stock-status is-${state}">${esc(status)}</span></td></tr>`;
    }).join(''):`<tr><td colspan="3" class="muted">Nenhuma anilha encontrada.</td></tr>`}</tbody></table></div></section>`;
  }).join('');
 }
 function ringsPage(){
  const uiState=getState();
  const rows=getRows();
  const count=status=>rows.filter(ring=>ring.status===status).length;
  return `<div class="ring-stock">
  <div class="ring-stock-heading"><div><h2>Anilhas</h2><p class="muted">${rows.length} no total · <strong>${count('Disponível')} disponíveis</strong> · ${count('Utilizada')} utilizadas · ${count('Reservada')} reservadas</p></div>
  <div class="ring-stock-actions">
  <button type="button" class="btn secondary" data-action="importRings">Anexar PDF</button>
  <button type="button" class="btn secondary" data-management="report" data-id="rings">Relatório</button>
  <button type="button" class="btn" data-action="manageRings">+ Cadastrar anilha</button></div></div>
  <div class="ring-stock-toolbar"><input type="search" id="ringStockSearch" aria-label="Buscar número, lote ou filhote" placeholder="Buscar número, lote ou filhote" value="${esc(uiState.ringStockSearch||'')}">
  <div class="ring-stock-actions" role="group" aria-label="Situação da anilha">${ringStockFilters.map(([status,label])=>{
  const active=status===(uiState.ringStockStatus||'');
  return `<button type="button" class="btn ${active?'':'secondary'}" data-ring-stock-status="${status}" aria-pressed="${active}">${label}</button>`;
  }).join('')}</div></div>
  <div class="ring-stock-grid" id="ringStockCards">${ringStockCards(rows)}</div></div>`;
 }

 function refreshRingStockCards(){
  const cards=document.getElementById('ringStockCards');
  if(cards)cards.innerHTML=ringStockCards(getRows());
 }
 document.addEventListener('input',event=>{
  if(event.target.id!=='ringStockSearch')return;
  getState().ringStockSearch=event.target.value;
  refreshRingStockCards();
 });
 document.addEventListener('click',event=>{
  const filter=event.target.closest('[data-ring-stock-status]');
  if(filter){
   getState().ringStockStatus=filter.dataset.ringStockStatus;
   for(const button of filter.parentElement.querySelectorAll('[data-ring-stock-status]')){
    const active=button===filter;
    button.classList.toggle('secondary',!active);
    button.setAttribute('aria-pressed',String(active));
   }
   refreshRingStockCards();
   return;
  }
  const expand=event.target.closest('[data-ring-stock-expand]');
  if(!expand)return;
  const {ringStockExpand:key}=expand.dataset;
  const uiState=getState();
  uiState.ringStockExpanded||={};
  uiState.ringStockExpanded[key]=!uiState.ringStockExpanded[key];
  refreshRingStockCards();
  document.querySelector(`[data-ring-stock-expand="${key}"]`)?.focus();
 });

 return ringsPage;
};
