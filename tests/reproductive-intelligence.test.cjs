const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8');
const css=fs.readFileSync(path.join(__dirname,'../public/canto-ninho.css'),'utf8');
const source=html.slice(html.indexOf('let reproductionInsightSelection='),html.indexOf('// v164 — inteligência financeira'));
const validSource=html.slice(html.indexOf('function validFinanceDate('),html.indexOf('function cageProduct('));
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const day='2027-01-01';
function fixture(){
 const data={settings:{usageMode:'creator'},couples:[{id:'p1',label:'Foguinho × Melodia'},{id:'p2',label:'Apolo × Luna'}],
 seasons:[{id:'s25',name:'Temporada 2025',couple:'p1',start:'2025-01-01',end:'2025-12-31'},{id:'s26a',name:'Temporada 2026',couple:'p1',start:'2026-01-01',quickRepro:true},{id:'s26b',name:'Temporada 2026',couple:'p2',start:'2026-01-01',quickRepro:true}],
 attempts:[{id:'a25',season:'s25',couple:'p1'},{id:'a26a',season:'S26A',couple:'P1'},{id:'a26b',season:'s26b',couple:'p2'}],
 nests:[{id:'n25',attempt:'a25'},{id:'n26a',attempt:'a26a'},{id:'n26b',attempt:'a26b'}],
 eggs:[],chicks:[]};
 const add=(nest,date,status,n)=>{for(let i=0;i<n;i++)data.eggs.push({id:'e'+data.eggs.length,nest,date,status})};
 add('n25','2025-02-01','ECLODIDO',8);add('n25','2025-02-01','INFÉRTIL',7);
 add('n26a','2026-02-01','ECLODIDO',6);add('n26a','2026-02-01','NÃO ECLODIDO',2);add('n26a','2026-02-01','FÉRTIL',2);
 add('n26b','2026-02-01','ECLODIDO',6);add('n26b','2026-02-01','INFÉRTIL',4);add('n26b','2026-02-01','REGISTRADO',4);
 data.chicks=[{id:'c1',egg:'e15',nest:'N26A',couple:'P1',date:'2026-02-18'},{id:'c2',nest:'n26b',couple:'p2',date:'2026-02-18'},{id:'c3',couple:'p2',date:'2026-02-18'}];
 return data;
}
function harness(data=fixture(),today=day){
 const db=structuredClone(data),callbacks={};
 const ctx={db,Date,Intl,esc,fmtDate:s=>s.split('-').reverse().join('/'),usageMode:()=>db.settings.usageMode,essentialDashboardDate:()=>today,
  pairLabel:p=>p.label,reproDisplayName:s=>s,document:{addEventListener:(type,fn)=>callbacks[type]=fn,getElementById:()=>null}};
 const f=vm.runInNewContext(validSource+source+';({reproductionInsightData,reproductionInsightRate,reproductionInsightPanel})',ctx);
 return {...f,db,callbacks,ctx};
}
test('agrega temporadas rápidas de casais distintos pelo ano de início, sem duplicar ovos ou casais',()=>{
 const h=harness(),before=JSON.stringify(h.db);
 const {selected:s,previous:p}=h.reproductionInsightData(h.db,day);
 assert.equal(s.id,'year:2026');assert.equal(s.seasonCount,2);assert.equal(s.pairs.size,2);
 assert.equal(s.eggs,24);assert.equal(s.hatched,12);assert.equal(s.notHatched,6);assert.equal(s.pending,6);assert.equal(s.chicks,2);
 assert.equal(p.id,'year:2025');assert.equal(p.hatched,8);
 assert.equal(h.reproductionInsightRate(s).known,18);assert.ok(Math.abs(h.reproductionInsightRate(s).percent-66.6667)<.001);
 assert.equal(s.pairs.get('p1').eggs,10);assert.equal(s.pairs.get('p2').eggs,14);assert.equal(JSON.stringify(h.db),before);
});
test('consulta individual compara somente temporada anterior do mesmo casal inequívoco',()=>{
 const h=harness();
 let d=h.reproductionInsightData(h.db,day,'season:s26a');assert.equal(d.selected.eggs,10);assert.equal(d.previous.id,'season:s25');
 d=h.reproductionInsightData(h.db,day,'season:s26b');assert.equal(d.selected.eggs,14);assert.equal(d.previous,undefined);
 d=h.reproductionInsightData(h.db,day,'year:2025');assert.equal(d.selected.eggs,15);assert.equal(d.previous,undefined);
 assert.equal(h.reproductionInsightData(h.db,day,'invalid').selected.id,'year:2026');
});
test('fértil, registrado, desconhecido e vazio não são desfechos; sem conhecido não calcula taxa',()=>{
 const data=fixture();data.eggs=data.eggs.filter(e=>e.nest==='n26a');
 for(const [i,e] of data.eggs.entries())e.status=['FÉRTIL','REGISTRADO','DESCONHECIDO',''][i%4];
 const h=harness(data),s=h.reproductionInsightData(h.db,day).selected;
 assert.equal(s.hatched,0);assert.equal(s.notHatched,0);assert.equal(s.pending,10);assert.equal(h.reproductionInsightRate(s).percent,null);
 assert.match(h.reproductionInsightPanel(),/Sem desfechos conhecidos/);
});
test('filhote conta separadamente mesmo com ovo vinculado, nascimento direto sem ovo e vínculos inconsistentes',()=>{
 const data=fixture();data.chicks.push(
  {id:'c4',egg:'e15',date:'2026-02-18'},
  {id:'c5',egg:'e15',nest:'n26b',date:'2026-02-18'},
  {id:'c6',egg:'e23',nest:'n26a',date:'2026-02-18'},
  {id:'c7',egg:'e15',couple:'p2',date:'2026-02-18'});
 const h=harness(data),d=h.reproductionInsightData(h.db,day),s=d.selected;
 assert.equal(s.hatched,12);assert.equal(s.chicks,4);assert.equal(d.issues.chicks,3);
 assert.equal(d.issues.contradictions,2);
 assert.match(h.reproductionInsightPanel(),/vínculos entre ovos e filhotes/);
});
test('referências ausentes, ambíguas ou conflitantes, e datas inválidas/futuras são excluídas',()=>{
 const data=fixture();
 data.attempts.push({id:'bad',season:'s26a',couple:'p2'});
 data.nests.push({id:'badnest',attempt:'bad'});
 data.eggs.push({id:'bad1',nest:'badnest',date:'2026-03-01',status:'ECLODIDO'},{id:'bad2',nest:'missing',date:'2026-03-01',status:'ECLODIDO'},
  {id:'bad3',nest:'n26a',date:'2026-02-30',status:'ECLODIDO'},{id:'bad4',nest:'n26a',date:'2027-01-02',status:'ECLODIDO'},
  {...data.eggs.find(e=>e.id==='e15'),id:'E15'});
 const h=harness(data),d=h.reproductionInsightData(h.db,day);
 assert.equal(d.selected.eggs,23);assert.equal(d.selected.hatched,11);
 assert.equal(d.issues.attempts,1);assert.equal(d.issues.eggs,2);assert.equal(d.issues.dates,2);assert.equal(d.excludedDuplicates,2);
 assert.match(h.reproductionInsightPanel(),/identificação ambígua/);
});
test('temporada legada sem casal usa o casal explicitamente vinculado à tentativa; casal sem tentativa também aparece',()=>{
 const data=fixture();delete data.seasons[1].couple;
 data.couples.push({id:'p3',label:'Terceiro casal'});data.seasons.push({id:'s26c',name:'Planejamento',start:'2026-03-01',couple:'p3'});
 const h=harness(data),d=h.reproductionInsightData(h.db,day);
 assert.equal(d.selected.pairs.size,3);assert.equal(d.selected.pairs.get('p3').eggs,0);
 assert.equal(d.selected.hatched,12);
});
test('perfil Essencial não mostra painel; Criador recebe painel, histórico e links existentes são preservados',()=>{
 const h=harness(),markup=h.reproductionInsightPanel();
 assert.match(markup,/Desempenho reprodutivo/);assert.match(markup,/66,7%/);assert.match(markup,/53,3%/);
 assert.match(markup,/13,4 pontos percentuais maior/);
 assert.match(markup,/data-sub="eggs"/);assert.match(markup,/data-sub="chicks"/);
 assert.match(html,/\$\{!history&&\(!reproSelection\|\|!getRecord\('couples',reproSelection\)\)\?reproductionInsightPanel\(\):''\}/);
 assert.match(html,/\$\{generic\(filteredMode\)\}\x60:reproductionCards\(\)/);
 h.db.settings.usageMode='essential';assert.equal(h.reproductionInsightPanel(),'');
});
test('vazio, troca de temporada, escape de texto e paleta responsiva',()=>{
 const empty=harness({settings:{usageMode:'creator'},couples:[],seasons:[],attempts:[],nests:[],eggs:[],chicks:[]});
 assert.match(empty.reproductionInsightPanel(),/Cadastre uma temporada/);assert.doesNotMatch(empty.reproductionInsightPanel(),/NaN|Infinity/);
 const h=harness();h.db.seasons[1].name='<script>';h.db.couples[0].label='<script>';
 const before=JSON.stringify(h.db);h.callbacks.change({target:{id:'reproductionInsightSelection',value:'season:s26a'}});
 const markup=h.reproductionInsightPanel();assert.match(markup,/value="season:s26a" selected/);
 assert.match(markup,/&lt;script&gt;/);assert.doesNotMatch(markup,/<script>/);assert.equal(JSON.stringify(h.db),before);
 const style=css.slice(css.indexOf('/* v165'));assert.match(style,/var\(--accent\)/);assert.match(style,/var\(--surface-tint\)/);assert.match(style,/@media\(max-width:760px\)/);assert.doesNotMatch(style,/#[0-9a-f]{3,8}\b/i);
});
