const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8');
const css=fs.readFileSync(path.join(__dirname,'../public/canto-ninho.css'),'utf8');
const source=html.slice(html.indexOf('const firstStepVersion=1;'),html.indexOf("if('serviceWorker'in navigator&&location.protocol.startsWith('http'))navigator.serviceWorker.register"));
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const newGuide=()=>({version:1,started:true,hidden:false,completed:false,notificationsVerified:false});
function data(mode='essential',overrides={}){
 return {settings:{usageMode:mode,firstSteps:newGuide()},facilities:[],birds:[],tasks:[],expenses:[],seasons:[],couples:[],...overrides};
}
function harness(db=data(),success=true){
 let saves=0;const callbacks={};
 const ctx={db,Date,esc,document:{addEventListener(type,fn){callbacks[type]=fn}},console:{warn(){}},
  home:()=>'<section class="panel assistant-panel">Assistente</section>',settings:()=>'<section>Configurações</section>',
  birds:()=>'<div class="plantel-heading-actions">Aves</div>',save:()=>{saves++;return success},
  expenseRows:()=>db.expenses,birdOutOfPlantel:b=>Boolean(b.exit||b.sold),usageMode:()=>db.settings.usageMode,
  cloudState:{ready:true,conflict:false},cageUnavailable:u=>Boolean(u.cageRetired||u.cageOffStock||u.cageSaleId),
  compareNames:(a,b)=>String(a).localeCompare(String(b)),modal:(title,markup)=>{ctx.lastModal={title,markup}},toast(){},render(){},go(){}};
 const out=vm.runInNewContext(source+';({firstStepsProgress,firstStepsPanel,firstStepsSettings,firstStepsState,allFirstStepsCompleted,markFirstStepsNotifications,setFirstStepsHidden,save,home,birds,essentialInstallations,simplifyEssentialFacilityForm})',ctx);
 return {...out,ctx,db,callbacks,saves:()=>saves,setSuccess:v=>success=v};
}
const ids=steps=>Array.from(steps,s=>s.key);
const done=steps=>Array.from(steps.filter(s=>s.done),s=>s.key);
const day='2027-01-01';
test('usuários anteriores não recebem painel e não têm registro alterado',()=>{
 const db=data();delete db.settings.firstSteps;
 const h=harness(db);assert.deepEqual(ids(h.firstStepsProgress(db)),[]);assert.equal(h.firstStepsPanel(),'');
 assert.equal(h.home(),'<section class="panel assistant-panel">Assistente</section>');
 h.save();assert.equal(db.settings.firstSteps,undefined);
});
test('contas novas têm 5 etapas no Essencial e 6 no Criador, com instalações antes das aves',()=>{
 const h=harness();
 assert.deepEqual(ids(h.firstStepsProgress(data('essential'))),['facilities','birds','tasks','expenses','notifications']);
 assert.deepEqual(ids(h.firstStepsProgress(data('creator'))),['facilities','birds','tasks','expenses','reproduction','notifications']);
 assert.match(h.firstStepsPanel(),/0 de 5 etapas/);
 assert.ok(h.home().indexOf('Primeiros passos')<h.home().indexOf('Assistente'));
});
test('progresso usa registros reais, ignora vazios e inválidos e não inventa notificações',()=>{
 const d=data('essential',{facilities:[{name:'Ninho',type:'NINHO'},{name:'Gaiola antiga',type:'GAIOLA',cageRetired:true},{name:'Gaiola nova',type:'GAIOLA'}],birds:[{id:'a',exit:true},{id:'b',sold:true}],tasks:[{name:'Água',date:day,status:'CANCELADA'},{name:'Limpeza',date:'2027-02-31'}],expenses:[{date:day,value:0}]});
 d.settings.personalReminders={push:true,telegram:true,weekly:true};
 const h=harness(d);const original=JSON.stringify(d);
 assert.deepEqual(done(h.firstStepsProgress(d,{activeBirds:0,expenses:d.expenses})),['facilities']);
 assert.match(h.firstStepsPanel(),/1 de 5 etapas/);
 assert.equal(JSON.stringify(d),original);
 d.birds.push({id:'c'});d.tasks.push({name:'Água',date:day,status:'PENDENTE'});d.expenses.push({date:day,value:20});
 assert.match(h.firstStepsPanel(),/4 de 5 etapas/);
});
test('Criador reconhece temporada ou casal válido, Essencial não exibe reprodução',()=>{
 const d=data('creator',{facilities:[{name:'Ninho',type:'NINHO'}],birds:[{id:'a'},{id:'b'}],seasons:[{name:'Planejada',start:day}]});
 const h=harness(d);assert.deepEqual(done(h.firstStepsProgress(d)),['facilities','birds','reproduction']);
 d.seasons=[];d.couples=[{male:'a',female:'b'}];assert.ok(done(h.firstStepsProgress(d)).includes('reproduction'));
 d.settings.usageMode='essential';assert.ok(!ids(h.firstStepsProgress(d)).includes('reproduction'));
});
test('notificação somente conta após confirmação real; concluir mantém a marca no mesmo save',()=>{
 const d=data('essential',{facilities:[{name:'Gaiola 1',type:'GAIOLA'}],birds:[{id:'b'}],tasks:[{name:'Água',date:day,status:'PENDENTE'}],expenses:[{date:day,value:10}]});
 const h=harness(d);
 assert.match(h.firstStepsPanel(),/4 de 5 etapas/);
 assert.equal(h.markFirstStepsNotifications(false),false);assert.equal(h.saves(),0);
 assert.equal(h.markFirstStepsNotifications(true),true);assert.equal(h.saves(),1);
 assert.equal(d.settings.firstSteps.notificationsVerified,true);assert.equal(d.settings.firstSteps.completed,true);assert.equal(h.firstStepsPanel(),'');
 d.birds=[];assert.equal(h.firstStepsPanel(),'');assert.equal(h.markFirstStepsNotifications(true),false);
});
test('falha de gravação restaura preferências e marca de conclusão',()=>{
 const d=data('essential',{facilities:[{name:'Gaiola',type:'GAIOLA'}],birds:[{id:'b'}],tasks:[{name:'Água',date:day}],expenses:[{date:day,value:5}]});
 const h=harness(d,false);assert.equal(h.markFirstStepsNotifications(true),false);
 assert.equal(d.settings.firstSteps.notificationsVerified,false);assert.equal(d.settings.firstSteps.completed,false);
 assert.equal(h.setFirstStepsHidden(true),false);assert.equal(d.settings.firstSteps.hidden,false);
});
test('ocultar e retomar guia não modifica registros nem obriga preencher etapas',()=>{
 const d=data();const h=harness(d);assert.equal(h.setFirstStepsHidden(true),true);assert.equal(h.firstStepsPanel(),'');
 assert.match(h.firstStepsSettings(),/Retomar guia/);assert.equal(h.setFirstStepsHidden(false),true);assert.match(h.firstStepsPanel(),/Primeiros passos/);
 assert.deepEqual(d.facilities,[]);assert.deepEqual(d.birds,[]);
});
test('instalações essenciais acessíveis em Minhas aves sem nova aba; lista só gaiolas e viveiros ativos e escapa nomes',()=>{
 const d=data('essential',{facilities:[{id:'g1',name:'Gaiola <script>',type:'GAIOLA'},{id:'v',name:'Viveiro',type:'VIVEIRO'},{id:'n',name:'Ninho',type:'NINHO'},{id:'x',name:'Desativada',type:'GAIOLA',cageRetired:true}]});
 const h=harness(d);assert.match(h.birds(),/Minhas instalações/);h.essentialInstallations();
 assert.match(h.ctx.lastModal.markup,/Gaiola &lt;script&gt;/);assert.match(h.ctx.lastModal.markup,/Viveiro/);assert.doesNotMatch(h.ctx.lastModal.markup,/Ninho|Desativada|<script>/);
 assert.match(h.ctx.lastModal.markup,/data-essential-facility-edit="g1"/);
 d.settings.usageMode='creator';assert.doesNotMatch(h.birds(),/Minhas instalações/);
});
test('formulário essencial mantém somente tipos de instalação aprovados e formulário Criador não é tocado',()=>{
 const h=harness();
 const options=['','VIVEIRO','GAIOLA','NINHO','AMBIENTE','OUTRO'].map(value=>({value,textContent:value,remove(){options.splice(options.indexOf(this),1)}}));
 const type={options,value:'GAIOLA',required:false};const cageType={},wrapper={contains:el=>el===cageType,remove(){this.removed=true}};
 const grid={children:[wrapper]},label={},button={},title={},modal={classList:{add(){}},querySelector:()=>title,setAttribute(){}};
 const form={dataset:{type:'facilities'},elements:{type,cageType},querySelector:s=>s==='.form-grid'?grid:s.includes('label')?label:button,closest:()=>modal};
 h.simplifyEssentialFacilityForm(form,null);
 assert.deepEqual(options.map(x=>x.value),['','VIVEIRO','GAIOLA']);assert.equal(type.required,true);assert.equal(type.value,'');assert.equal(wrapper.removed,true);
 assert.equal(title.textContent,'Cadastrar instalação');assert.equal(button.textContent,'Salvar instalação');
 h.db.settings.usageMode='creator';h.simplifyEssentialFacilityForm({dataset:{type:'facilities'},get elements(){throw Error('não acessar')}},null);
});
test('paleta e layout se adaptam ao usuário; confirmações notificações vêm de estado real, sem mudar Worker',()=>{
 const attention=css.match(/\.assistant-card\.assistant-attention\{([^}]+)\}/)?.[1];
 assert.match(attention,/background:var\(--surface-tint\)/);assert.match(attention,/border-inline-start:4px solid var\(--accent\)/);assert.doesNotMatch(attention,/#(?:[a-f0-9]{3,8})\b/i);
 assert.match(css,/\.first-steps-grid\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
 assert.match(css,/@media\(max-width:760px\)\{\.first-steps-grid\{grid-template-columns:minmax\(0,1fr\)/);
 assert.match(html,/if\(data.enabled\)markFirstStepsNotifications\(true\)/);assert.match(html,/if\(active\)markFirstStepsNotifications\(true\)/);
 assert.match(html,/go\('reproduction',\{sub:'seasons'\}\)/);
});
