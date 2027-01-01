const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8');
const css=fs.readFileSync(path.join(__dirname,'../public/canto-ninho.css'),'utf8');
const source=html.slice(html.indexOf('let financeDashboardMonth='),html.indexOf('// v163: guia opcional'));
const validSource=html.slice(html.indexOf('function validFinanceDate('),html.indexOf('function cageProduct('));
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=v=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(v);
const entry=(value,category,date,more={})=>({value,category,date,...more});
const data={
 settings:{usageMode:'creator'},revenues:[
  {value:700,paymentStatus:'RECEBIDO',receivedDate:'2026-12-02'},
  {value:100,paymentStatus:'RECEBIDO',receivedDate:'2026-11-01',cancelledDate:'2026-12-05'},
  {value:999,paymentStatus:'A RECEBER',date:'2026-12-01'},
  {value:1000,paymentStatus:'RECEBIDO',receivedDate:'2026-12-31'}
 ],
 expenses:[
  entry(400,'ALIMENTAÇÃO — SEMENTES','2026-12-02'),
  entry(250,'INSTALAÇÕES','2026-11-19',{expensePaidDate:'2026-12-02'}),
  entry(150,'VETERINÁRIO','2026-12-03'),entry(50,'OUTRAS','2026-12-03'),
  entry(999,'ALIMENTAÇÃO','2026-12-03',{expenseStatus:'PENDENTE'}),
  entry(100,'ALIMENTAÇÃO','2026-11-09'),entry(200,'ALIMENTAÇÃO','2026-11-28'),
  entry(999,'ALIMENTAÇÃO','2026-12-31'),
  entry(99,'ALIMENTAÇÃO','2026-12-32'),entry('abc','ALIMENTAÇÃO','2026-12-01')
 ]
};
function harness(input=data,day='2026-12-10'){
 const db=structuredClone(input),callbacks={};
 const ctx={db,Date,Intl,esc,brl:money,fmtDate:s=>s.split('-').reverse().join('/'),
  expensePaid:'PAGA',expenseOpen:'PENDENTE',paymentReceived:'RECEBIDO',
  usageMode:()=>db.settings.usageMode,essentialDashboardDate:()=>day,expenseRows:()=>db.expenses,
  document:{addEventListener:(type,fn)=>callbacks[type]=fn,getElementById:()=>null}};
 const f=vm.runInNewContext(validSource+source+';({financeDashboardData,financePeriodSnapshot,financeDashboardPanel,financeCategoryGroup,financeMonthEnd,financeMonthValid})',ctx);
 return {...f,db,ctx,callbacks};
}
test('realizado pelo dia do pagamento, recebimento e estorno; pendentes, inválidos e futuros excluídos',()=>{
 const h=harness(),original=JSON.stringify(h.db);
 const r=h.financeDashboardData(h.db,h.db.expenses,'','2026-12-10'),s=r.snapshot;
 assert.equal(s.paid,85000);assert.equal(s.paidCount,4);assert.equal(s.received,70000);assert.equal(s.refunds,10000);
 assert.equal(s.net,60000);assert.equal(s.balance,-25000);assert.ok(Math.abs(s.coverage-70.588235)<0.00001);
 assert.deepEqual(JSON.parse(JSON.stringify(s.categories)),[['Alimentação',40000],['Infraestrutura',25000],['Saúde',15000],['Outros',5000]]);
 assert.equal(JSON.stringify(h.db),original);
});
test('compara mês em andamento até o mesmo dia e mantém seis meses cronológicos',()=>{
 const h=harness(),r=h.financeDashboardData(h.db,h.db.expenses,'','2026-12-10');
 assert.equal(r.partial,true);assert.equal(r.previous.end,'2026-11-10');assert.equal(r.previous.paid,10000);
 assert.deepEqual(Array.from(r.history,s=>s.month),['2026-07','2026-08','2026-09','2026-10','2026-11','2026-12']);
 assert.equal(r.history[4].paid,30000);assert.equal(r.history[5].paid,85000);
 const h2=h.financeDashboardData(h.db,h.db.expenses,'2026-11','2026-12-10');
 assert.equal(h2.partial,false);assert.equal(h2.previous.end,'2026-10-31');assert.equal(h2.snapshot.paid,30000);
});
test('fevereiro bissexto e mês anterior mais curto, dezembro/janeiro, seleção inválida e futura',()=>{
 const h=harness();
 const r=h.financeDashboardData(h.db,[],'','2028-03-30');assert.equal(r.previous.end,'2028-02-29');assert.equal(h.financeMonthEnd('2027-02'),'2027-02-28');
 const jan=h.financeDashboardData(h.db,[],'2027-01','2027-01-01');
 assert.equal(jan.previous.end,'2026-12-01');assert.equal(jan.history[0].month,'2026-08');
 for(const invalid of ['2026-13','2026-2','2028-01','<script>',''])assert.equal(h.financeDashboardData(h.db,[],invalid,'2026-12-10').month,'2026-12');
});
test('sem divisão por zero, estorno maior que receita e cobertura acima de 100%',()=>{
 const h=harness();
 const revenues=[{value:200,paymentStatus:'RECEBIDO',receivedDate:'2026-12-01'}];
 const snap=expenses=>h.financePeriodSnapshot({revenues},expenses,'2026-12','2026-12-10');
 assert.equal(snap([]).coverage,null);assert.equal(snap([entry(100,'SAÚDE','2026-12-01')]).coverage,200);
 revenues[0].receivedDate='2026-11-01';revenues[0].cancelledDate='2026-12-02';
 const s=snap([entry(100,'SAÚDE','2026-12-01')]);assert.equal(s.net,-20000);assert.equal(s.coverage,null);assert.equal(s.balance,-30000);
});
test('Essencial não mostra receitas, saldo, cobertura ou atalhos avançados; Criador mostra todos',()=>{
 const h=harness();let markup=h.financeDashboardPanel();
 assert.match(markup,/Minha criação em números/);assert.match(markup,/Receitas líquidas/);assert.match(markup,/Cobertura das despesas/);
 assert.match(markup,/Saldo de caixa não é lucro/);assert.match(markup,/data-page="reports"/);assert.match(markup,/70,6%/);
 h.db.settings.usageMode='essential';markup=h.financeDashboardPanel();
 assert.match(markup,/Despesas pagas/);assert.match(markup,/Evolução dos últimos 6 meses/);
 assert.doesNotMatch(markup,/Receitas líquidas|Cobertura das despesas|Saldo de caixa|data-page="(reports|revenues)"/);
});
test('sem registros, categoria escapada e seleção de mês não altera dados',()=>{
 const h=harness({settings:{usageMode:'creator'},expenses:[],revenues:[]});
 assert.match(h.financeDashboardPanel(),/Nenhum pagamento registrado/);assert.match(h.financeDashboardPanel(),/Não há despesas pagas/);
 h.db.expenses.push(entry(100,'<script>','2026-12-01'));
 assert.match(h.financeDashboardPanel(),/&lt;script&gt;/);assert.doesNotMatch(h.financeDashboardPanel(),/<script>/);
 const original=JSON.stringify(h.db);
 h.callbacks.change({target:{id:'financeDashboardMonth',value:'2026-11'}});
 assert.match(h.financeDashboardPanel(),/value="2026-11"/);assert.equal(JSON.stringify(h.db),original);
});
test('painel considera a consolidação inteira, busca não filtra os indicadores, layout responsivo na paleta',()=>{
 assert.match(html,/groupedExpensesPage\(rows,allRows\)/);assert.match(html,/financeDashboardPanel\(allRows\)/);
 assert.match(html,/function expenseRows\(\)\{\s*return \[\.\.\.db.expenses,\.\.\.tournamentExpenses\(\),\.\.\.stockExpenseCandidates\(\).filter\(row=>!row.review\)/);
 const style=css.slice(css.indexOf('/* v164'));
 assert.match(style,/var\(--accent\)/);assert.match(style,/var\(--surface-tint\)/);
 assert.match(style,/@media\(max-width:760px\)/);assert.doesNotMatch(style,/#[0-9a-f]{3,8}\b/i);
});
