const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8');
const source=html.slice(html.indexOf('function assistantInsights('),html.indexOf('const homeBeforeAssistant=home;'));
const day='2027-01-15';
const insights=vm.runInNewContext(source+';assistantInsights',{Intl,Date});
function dataset(mode='essential',extra={}){return {settings:{usageMode:mode},tasks:[],health:[],expenses:[],seasons:[],attempts:[],nests:[],eggs:[],...extra}}
function ids(items){return Array.from(items,x=>x.id)}
const task=(date,status='PENDENTE',extra={})=>({date,status,...extra});
test('tarefas futuras, inválidas, concluídas e canceladas não entram na orientação',()=>{
 const data=dataset('essential',{tasks:[task('2027-01-13'),task(day),task('2027-01-16'),task('2026-02-31'),task(day,'CONCLUÍDA'),task(day,'CANCELADA'),task(day,'',{done:'2027-01-15'}),task(day,'PENDENTE',{completedAt:'2027-01-15'})]});
 const old=JSON.stringify(data);
 const out=insights(data,day);
 assert.deepEqual(ids(out),['late']);assert.match(out[0].title,/1 cuidado atrasado/);assert.match(out[0].body,/1 cuidado previsto para hoje/);
 assert.equal(JSON.stringify(data),old);
});
test('registros de saúde são fatos, não prescrição, e excluem registros concluídos e futuros',()=>{
 const data=dataset('essential',{health:[{date:'2027-01-01',alert:'SIM',endDate:day},{date:'2027-01-01',alert:'SIM',completedDate:day},{date:'2027-01-21',alert:'SIM'}]});
 const out=insights(data,day);assert.deepEqual(ids(out),['health']);
 assert.match(out[0].body,/1 registro com alerta ativo/);assert.match(out[0].body,/1 registro com término previsto/);assert.match(out[0].body,/profissional responsável/);
});
test('despesas inexistentes ou antigas são apresentadas como ausência de registros, não ausência de gastos',()=>{
 assert.deepEqual(ids(insights(dataset(),day,{activeBirds:0})),[]);
 let out=insights(dataset(),day,{activeBirds:1});assert.deepEqual(ids(out),['expenses-new']);assert.match(out[0].title,/Nenhuma despesa registrada/);
 out=insights(dataset(),day,{activeBirds:1,expenses:[{date:'2026-12-10',value:40}]});
 assert.deepEqual(ids(out),['expenses-gap']);assert.match(out[0].body,/36 dias/);
});
test('categoria de maior gasto usa valores reais e ignora datas futuras e inválidas',()=>{
 const data=dataset('essential',{expenses:[{date:day,value:50,category:'Alimentação'},{date:'2027-01-01',value:25,category:'ALIMENTAÇÃO'},{date:day,value:25,category:'Outras'},{date:'2027-01-16',value:900,category:'OUTRAS'},{date:'2027-02-31',value:800}]});
 const out=insights(data,day,{activeBirds:1});assert.deepEqual(ids(out),['expenses-category']);assert.match(out[0].body,/ALIMENTAÇÃO: R\$\s*75,00 de R\$\s*100,00/);assert.match(out[0].body,/75%/);
});
const reproductive={
 seasons:[{id:'s1',name:'2025',start:'2025-01-01',end:'2025-12-31'},{id:'s2',name:'2026',start:'2026-01-01',end:'2026-12-31'},{id:'s3',name:'2027',start:'2027-01-30'},{id:'s4',name:'Posterior',start:'2027-03-01'}],
 attempts:[{id:'a1',season:'s1'},{id:'a2',season:'s2'}],
 nests:[{id:'n1',attempt:'a1'},{id:'n2',attempt:'a2'}],
 eggs:[{nest:'n1',status:'ECLODIDO'},{nest:'n1',status:'INFÉRTIL'},{nest:'n2',status:'ECLODIDO'},{nest:'n2',status:'ECLODIDO'},{nest:'n2',status:'NÃO ECLODIDO'},{nest:'n2',status:'FÉRTIL'},{nest:'unknown',status:'ECLODIDO'}]
};
test('Essencial não revela informações avançadas, mesmo com dados preexistentes',()=>{
 assert.deepEqual(ids(insights(dataset('essential',reproductive),day,{finance:{received:5000,refunds:100,paid:4000}})),[]);
});
test('Criador vê temporada cadastrada próxima e comparação de desfechos reais com denominador explícito',()=>{
 const out=insights(dataset('creator',reproductive),day);
 assert.deepEqual(ids(out),['season-soon','season-compare']);
 assert.match(out[0].body,/15 dias/);
 assert.match(out[1].body,/2026: 2\/3 eclodidos \(67% dos desfechos registrados, 1 ovo sem desfecho\)/);
 assert.match(out[1].body,/2025: 1\/2 eclodidos \(50% dos desfechos registrados\)/);
 assert.match(out[1].body,/não preveem o sucesso/);
});
test('sem desfechos em uma temporada, não calcula porcentagem enganosa',()=>{
 const data=dataset('creator',{...reproductive,eggs:[{nest:'n1',status:'ECLODIDO'},{nest:'n2',status:'FÉRTIL'}]});
 const out=insights(data,day);
 assert.ok(ids(out).includes('season-incomplete'));assert.ok(!ids(out).includes('season-compare'));
});
test('caixa usa recebimentos, estornos e pagamentos em centavos sem chamar saldo de lucro',()=>{
 const out=insights(dataset('creator'),day,{finance:{received:10000,refunds:2000,paid:9000}});
 assert.deepEqual(ids(out),['cash']);assert.match(out[0].body,/Saldo: -R\$\s*10,00/);assert.match(out[0].body,/não representa lucro/);
 assert.deepEqual(ids(insights(dataset('creator'),day,{finance:{received:0,refunds:0,paid:0}})),[]);
});
test('datas de calendário inválidas não criam orientações',()=>{assert.equal(insights(dataset('creator',reproductive),'2027-02-31').length,0)});
test('painel escapa dados de usuário, mantém navegação autorizada e exibe mais orientações recolhidas',()=>{
 const db=dataset('creator',{...reproductive,birds:[{id:'bird'}],tasks:[task('2027-01-01')],expenses:[{date:day,category:'<script>alert(1)</script>',value:10}]});
 const esc=x=>String(x??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
 const out=vm.runInNewContext(source+';assistantPanel()',{
  db,Intl,Date,esc,essentialDashboardDate:()=>day,expenseRows:()=>db.expenses,usageMode:()=> 'creator',
  birdOutOfPlantel:()=>false,financeTotals:()=>({received:100,refunds:0,paid:100}),visibleModules:()=>['tasks','expenses','reproduction']
 });
 assert.doesNotMatch(out,/<script>/);assert.match(out,/&lt;SCRIPT&gt;/);assert.match(out,/data-page="tasks"/);assert.match(out,/data-page="expenses"/);assert.match(out,/data-page="reproduction"/);assert.doesNotMatch(out,/data-page="reports"/);assert.match(out,/Ver mais 1 orientação/);
});
test('painel está disponível na página inicial dos dois perfis e na Agenda',()=>{
 assert.match(html,/const homeBeforeAssistant=home;\s*home=function\(\)/);
 assert.match(html,/agendaWithCalendar=function\(\)\{return assistantPanel\(\)\+agendaBeforeAssistant\(\)\}/);
 const css=fs.readFileSync(path.join(__dirname,'../public/canto-ninho.css'),'utf8');
 assert.match(css,/\.assistant-grid\{display:grid;grid-template-columns:repeat\(auto-fit/);
 assert.match(css,/@media\(max-width:760px\)\{\.assistant-grid\{grid-template-columns:minmax\(0,1fr\)/);
});
