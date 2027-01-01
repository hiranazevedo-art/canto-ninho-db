const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8');
const css=fs.readFileSync(path.join(__dirname,'../public/canto-ninho.css'),'utf8');
const section=html.slice(html.indexOf('function essentialDashboardDate('),html.indexOf('const originalHomeView=home;'));
const validSource=html.slice(html.indexOf('function validFinanceDate('),html.indexOf('function moneyCents('));
const day='2027-01-01';
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function harness(db={tasks:[],birds:[],settings:{setupComplete:true,timezone:'America/Fortaleza'}}){
 const context={db,esc,Intl,Date,sectionIcon:key=>'<i class="icon-'+key+'"></i>',birdOutOfPlantel:b=>!!b.exit,
  financeTotals:month=>({paid:month==='2027-01'?4850:0}),fmtDate:d=>d.split('-').reverse().join('/'),
  brl:n=>'R$ '+n.toFixed(2).replace('.',','),homeGreeting:()=> 'Bom dia, Fernando!',homeProfile:()=>'<section>Configurar perfil</section>'};
 const api=vm.runInNewContext(validSource+section+';({essentialDashboardDate,essentialTaskGroups,essentialHome})',context);
 function render(){return vm.runInNewContext(validSource+section+';essentialDashboardDate=()=>'+JSON.stringify(day)+';essentialHome()',context)}
 return {api,render,db};
}
const pending=(id,date,name='Atividade')=>({id,date,name,status:'PENDENTE'});
test('tarefas de hoje, atrasadas e sem data são separadas; concluídas, canceladas e futuras são excluídas',()=>{
 const tasks=[pending('t',day),pending('l2','2026-12-31'),pending('l1','2026-12-29'),pending('f','2027-01-02'),
  {...pending('c',day),status:'CONCLUÍDA'},{...pending('x',day),status:'CANCELADA'},pending('bad','2027-02-31'),pending('missing',null)];
 const original=JSON.stringify(tasks),g=harness().api.essentialTaskGroups(tasks,day);
 assert.deepEqual(Array.from(g.current,t=>t.id),['t']);assert.deepEqual(Array.from(g.late,t=>t.id),['l1','l2']);
 assert.deepEqual(Array.from(g.undated,t=>t.id),['bad','missing']);
 assert.equal(JSON.stringify(tasks),original);
});
test('data utiliza o fuso configurado, com fallback seguro',()=>{
 const {api}=harness(),now=new Date('2027-01-01T01:00:00Z');
 assert.equal(api.essentialDashboardDate({timezone:'America/Fortaleza'},now),'2026-12-31');
 assert.equal(api.essentialDashboardDate({timezone:'Europe/Lisbon'},now),'2027-01-01');
 assert.equal(api.essentialDashboardDate({timezone:'inválido'},now),'2026-12-31');
});
test('painel calcula indicadores reais, exibe grupos, exclui aves inativas e mantém botões funcionais',()=>{
 const db={settings:{setupComplete:true},birds:[{id:'a'},{id:'b'},{id:'c',exit:{reason:'FUGA'}}],
 tasks:[pending('t',day,'Alimentação'),pending('a','2026-12-29','Água'),pending('b','2026-12-31','Limpeza')]};
 const h=harness(db),old=JSON.stringify(db),out=h.render();
 assert.match(out,/essential-stat-grid[\s\S]*?<strong>2<\/strong><span class="essential-stat-desktop">Aves no plantel/);
 assert.match(out,/<strong>1<\/strong><span class="essential-stat-desktop">Cuidado de hoje/);
 assert.match(out,/<strong>2<\/strong><span class="essential-stat-desktop">Cuidados atrasados/);
 assert.match(out,/data-task-group="today"[\s\S]*?data-complete="t"/);
 assert.ok(out.indexOf('data-complete="t"')<out.indexOf('data-complete="a"'));
 assert.match(out,/R\$ 48,50/);
 for(const action of ['data-action="new:birds"','data-page="birds"','data-page="feedings"','data-page="health"','data-page="tasks"','data-page="events"','data-page="expenses"','data-song-choose'])
  assert.ok(out.includes(action),action);
 assert.equal(JSON.stringify(db),old);
});
test('todos os cuidados atrasados permanecem acessíveis, inclusive além de cinco',()=>{
 const tasks=Array.from({length:8},(_,i)=>pending('task'+i,'2026-12-29'));
 const out=harness({settings:{setupComplete:true},birds:[],tasks}).render();
 assert.match(out,/Ver mais 3 cuidados/);
 for(const t of tasks)assert.ok(out.includes('data-complete="'+t.id+'"'));
 assert.match(out,/<strong>8<\/strong><span class="essential-stat-desktop">Cuidados atrasados/);
});
test('conta nova tem acesso à configuração inicial; estado vazio não inventa tarefas',()=>{
 const out=harness({settings:{},birds:[],tasks:[]}).render();
 assert.match(out,/Configurar perfil/);assert.match(out,/Nenhum cuidado pendente para hoje/);
 assert.match(out,/Nenhum cuidado atrasado/);
 assert.doesNotMatch(out,/data-complete=/);
});
test('tarefas com conteúdo inserido pelo usuário são escapadas',()=>{
 const out=harness({settings:{setupComplete:true},birds:[],tasks:[pending('x"onclick="bad',day,'<script>bad</script>')]}).render();
 assert.doesNotMatch(out,/<script>/);assert.match(out,/&lt;script&gt;bad&lt;\/script&gt;/);assert.match(out,/data-complete="x&quot;onclick=&quot;bad"/);
});
test('layout desktop e mobile usa grade responsiva, logo e fronteira exclusiva para Essencial',()=>{
 assert.match(css,/\.essential-dashboard-columns\{display:grid;grid-template-columns:minmax\(0,1\.8fr\) minmax\(280px,1fr\)/);
 assert.match(css,/@media\(max-width:760px\)[\s\S]*?\.essential-dashboard-columns,\.essential-dashboard-aside\{grid-template-columns:minmax\(0,1fr\)/);
 assert.match(css,/\.essential-task-row button\{min-height:44px/);
 assert.match(html,/class="essential-mobile-brand"><img src="\.\/icon-ninho-192\.png"/);
 assert.match(html,/home=function\(\)\{\s*if\(usageMode\(\)==='essential'\)return essentialHome\(\);/);
});
