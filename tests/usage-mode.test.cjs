const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8');
require('../public/sync-core.js');
const sync = globalThis.CantoSync;
const section = html.slice(html.indexOf('const modules=['),html.indexOf('const id=()=>'));
function harness(data={settings:{},birds:[],food:[],couples:[],expenses:[]},saves=true){
 const context={db:structuredClone(data),collections:['birds','food','couples','expenses'],save:()=>saves};
 return vm.runInNewContext(section+';({validUsageMode,usageMode,visibleModules,shouldChooseMode,storeUsageMode,db,modules})', context);
}
test('usuários legados mantêm o modo Criador e seus 19 módulos',()=>{
 const h=harness({settings:{},birds:[{id:'a'}],food:[],couples:[{id:'c'}],expenses:[]});
 assert.equal(h.usageMode(),'creator');assert.equal(h.visibleModules().length,19);
 assert.equal(h.shouldChooseMode(h.db,true),false);
});
test('somente novos cadastros sem dados recebem a seleção',()=>{
 const h=harness();
 assert.equal(h.shouldChooseMode(h.db,false),false);
 assert.equal(h.shouldChooseMode(h.db,true),true);
 h.db.food.push({id:'catalog'});assert.equal(h.shouldChooseMode(h.db,true),true);
 h.db.settings.setupComplete=true;assert.equal(h.shouldChooseMode(h.db,true),false);
});
test('alternar modos não exclui registros e o modo Essencial oculta os módulos avançados',()=>{
 const data={settings:{owner:'EXEMPLO'},birds:[{id:'a'}],food:[],couples:[{id:'c'}],expenses:[{id:'e'}]};
 const h=harness(data);
 assert.equal(h.storeUsageMode('essential'),true);
 assert.equal(h.usageMode(),'essential');
 assert.deepEqual(Array.from(h.visibleModules()),['home','birds','tasks','feedings','health','events','expenses','settings']);
 assert.deepEqual(JSON.parse(JSON.stringify(h.db.birds)),data.birds);
 assert.deepEqual(JSON.parse(JSON.stringify(h.db.couples)),data.couples);
 assert.deepEqual(JSON.parse(JSON.stringify(h.db.expenses)),data.expenses);
 assert.equal(h.storeUsageMode('creator'),true);assert.equal(h.visibleModules().length,19);
 assert.equal(h.shouldChooseMode(h.db,true),false);
});
test('falha de gravação reverte a preferência; modo inválido não altera dados',()=>{
 const h=harness({settings:{usageMode:'creator'},birds:[],food:[],couples:[],expenses:[]},false);
 assert.equal(h.storeUsageMode('essential'),false);assert.equal(h.usageMode(),'creator');
 assert.equal(h.storeUsageMode('advanced'),false);assert.equal(h.db.settings.usageMode,'creator');
 const old=harness(undefined,false);assert.equal(old.storeUsageMode('essential'),false);
 assert.equal(Object.hasOwn(old.db.settings,'usageMode'),false);
});
test('preferência é sincronizável como configuração, sem alterar registros',()=>{
 const before={settings:{},birds:[{id:'a'}],couples:[{id:'c'}]};
 const after={...before,settings:{usageMode:'essential'}};
 const changes=sync.differences(before,after);
 assert.equal(changes.length,1);assert.deepEqual(changes[0],{collection:'settings',id:'usageMode',value:'essential'});
 assert.equal(sync.validChanges(changes),true);
 const received=sync.apply(before,changes);
 assert.equal(received.settings.usageMode,'essential');assert.deepEqual(received.birds,before.birds);assert.deepEqual(received.couples,before.couples);
});
test('a tela utiliza o ícone oficial e somente dois modos; versão atualiza o cache',()=>{
 assert.match(html,/id="usageModeSetup"[\s\S]*?src="\.\/icon-ninho-192\.png"/);
 assert.match(html,/\['essential','Modo Essencial'/);
 assert.match(html,/\['creator','Modo Criador'/);
 assert.match(html,/purpose==='signup'&&accountPattern\.test\(account\)/);
 assert.match(html,/clearModeOnboarding\(\);root\.innerHTML=''/);
 const css=fs.readFileSync(path.join(__dirname,'../public/canto-ninho.css'),'utf8');
 assert.match(css,/\.profile-mode-card\{max-width:460px;width:100%;min-width:0/);
 const sw=fs.readFileSync(path.join(__dirname,'../public/sw.js'),'utf8');
 assert.match(sw,/canto-ninho-v165-inteligencia-reprodutiva/);assert.match(sw,/canto-ninho.css\?v=165/);
});
test('seleção inicial chama o cadastro de espécies somente após gravar com sucesso',()=>{
 const el={focus(){}},form={},error={},app={inert:false},root={innerHTML:'',querySelector(selector){
  return selector==='#profileModeTitle'?el:selector==='#profileModeForm'?form:error
 }};
 let selected='essential',success=false,clears=0,continued=0;
 const document={querySelector(selector){return selector==='.app'?app:null},getElementById(){return root}};
 const context={document,FormData:class{get(){return selected}},storeUsageMode:()=>success,clearModeOnboarding:()=>clears++,nav(){},render(){},startSpeciesSetup:()=>continued++};
 const fn=html.slice(html.indexOf('function showUsageModeSetup(){'),html.indexOf('function maybeChooseUsageMode(){'));
 vm.runInNewContext(fn+';showUsageModeSetup()',context);
 assert.equal(app.inert,true);assert.match(root.innerHTML,/icon-ninho-192\.png/);
 form.onsubmit({preventDefault(){},currentTarget:form});
 assert.equal(continued,0);assert.equal(clears,0);assert.match(error.textContent,/Não foi possível/);
 success=true;selected='creator';
 form.onsubmit({preventDefault(){},currentTarget:form});
 assert.equal(continued,1);assert.equal(clears,1);assert.equal(root.innerHTML,'');assert.equal(app.inert,false);
});

function settingsHarness(initial='creator', saveSucceeds=true) {
 const callbacks={};
 let stored=initial, calls=0, navCalls=0, renderCalls=0;
 const inputs=['essential','creator'].map(value=>({
  value, get checked(){return selected===value},set checked(next){if(next)selected=value}
 }));
 let selected=initial;
 const button={disabled:true};
 const form={id:'usageModeForm',querySelector:()=>button,querySelectorAll:()=>inputs};
 const context={
  document:{addEventListener(type,callback){callbacks[type]=callback}},
  FormData:class{get(){return selected}},usageMode:()=>stored,validUsageMode:mode=>['essential','creator'].includes(mode),
  storeUsageMode(mode){calls++;if(saveSucceeds)stored=mode;return saveSucceeds},
  clearModeOnboarding(){},nav(){navCalls++},render(){renderCalls++},toast(){}
 };
 const source=html.slice(html.indexOf('function usageModePanel(){'),html.indexOf('function showUsageModeSetup(){'));
 const markup=vm.runInNewContext(source+';usageModePanel()',context);
 return {markup,button,choose(mode){selected=mode;callbacks.change({target:{name:'usageMode',form}})},
  submit(){callbacks.submit({target:form,preventDefault(){}})},state:()=>({stored,selected,calls,navCalls,renderCalls})};
}
test('Configurações apresenta dois botões de texto, sem ícones e sem lista suspensa',()=>{
 const h=settingsHarness();
 assert.match(h.markup,/value="essential" required ><span>Essencial<\/span>/);
 assert.match(h.markup,/value="creator" required checked><span>Criador<\/span>/);
 assert.match(h.markup,/Modo atual: <strong>Criador<\/strong>/);
 assert.doesNotMatch(h.markup,/<select|<svg|<img/);
 assert.match(h.markup,/type="submit" class="btn" disabled/);
});
test('a seleção é provisória até Aplicar modo e a alteração é confirmada uma vez',()=>{
 const h=settingsHarness();
 h.submit();assert.equal(h.state().calls,0);
 h.choose('essential');assert.equal(h.button.disabled,false);assert.equal(h.state().stored,'creator');
 h.choose('creator');assert.equal(h.button.disabled,true);assert.equal(h.state().calls,0);
 h.choose('essential');h.submit();
 assert.deepEqual(h.state(),{stored:'essential',selected:'essential',calls:1,navCalls:1,renderCalls:1});
});
test('falha de gravação restaura o modo atual e desabilita o botão',()=>{
 const h=settingsHarness('essential',false);
 h.choose('creator');assert.equal(h.button.disabled,false);h.submit();
 assert.deepEqual(h.state(),{stored:'essential',selected:'essential',calls:1,navCalls:0,renderCalls:0});
 assert.equal(h.button.disabled,true);
});
test('somente a seleção inicial inicia primeiros passos; alterações de modo posteriores não criam o guia',()=>{
 const h=harness();assert.equal(h.storeUsageMode('essential'),true);assert.equal(h.db.settings.firstSteps,undefined);
 const fresh=harness();assert.equal(fresh.storeUsageMode('creator',true),true);
 assert.equal(fresh.db.settings.firstSteps.started,true);assert.equal(fresh.db.settings.firstSteps.completed,false);
 const guide=fresh.db.settings.firstSteps;fresh.storeUsageMode('essential');assert.equal(fresh.db.settings.firstSteps,guide);
 const failed=harness(undefined,false);assert.equal(failed.storeUsageMode('creator',true),false);
 assert.equal(failed.db.settings.firstSteps,undefined);assert.equal(failed.db.settings.usageMode,undefined);
 assert.match(html,/if\(!storeUsageMode\(mode,true\)\)\{root\.querySelector\('#profileModeError'\)/);
});
