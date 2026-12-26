const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { createContext, runInContext } = require('node:vm');
const { webcrypto } = require('node:crypto');

const read = path => readFileSync(join(__dirname, '..', path), 'utf8');
const SPECIES = 'Cyanoloxia brissonii';

async function loadApp() {
 const storage = new Map(), elements = new Map();
 const context = createContext({
  console, AbortSignal, URL, URLSearchParams, navigator:{ onLine:false }, setInterval(){},
  location:{href:'http://localhost/',hash:'',reload(){}}, history:{replaceState(){},pushState(){},state:null},
  fetch:async()=>({ok:true,json:async()=>({account:'owner'})}),
  localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
  document:{
   body:{appendChild(){}},
   getElementById(key){if(!elements.has(key))elements.set(key,{});return elements.get(key)},
   addEventListener(){},createElement:()=>({addEventListener(){}})
  },
  window:{crypto:webcrypto,addEventListener(){},history:{replaceState(){}},location:{href:'http://localhost/'},
   matchMedia:()=>({matches:false,addEventListener(){}})}
 });
 runInContext(read('public/sync-core.js'),context);
 const html=read('public/index.html');
 const script=html.match(/<script>\s*'use strict';[\s\S]*?<\/script>/)[0].slice(8,-9);
 const beforeStartup=script.slice(0,script.lastIndexOf("if('serviceWorker'in navigator"));
 await runInContext(beforeStartup+`
  globalThis.app={defaults:defaultDB,modules,menuGroups,labels,
   chickRingDiagnostic,chickRingOptions,chickRingHintHtml,chickRingButtons,nestChickCard,
   ringFemaleOptions,ringFemaleLabel,ringBatchData,validateRingCorrection,applyRingCorrection,
   sispassPage,prepare(data){db=data;cloudState.meta={revision:1,dirty:true};},
   snapshot:()=>JSON.parse(JSON.stringify(db))};
 })();`,context);
 return {app:context.app,sync:context.CantoSync,html};
}

function loadServerSync() {
 const context = createContext({ console });
 runInContext(read('functions/lib/sync-core.js'), context);
 return context.CantoSync;
}

// Caso real de referência: pareamento com fêmea externa (pedigreeBirds),
// anilha B 001 própria do criador, Cyanoloxia brissonii, sem fêmea vinculada.
function fixture(app) {
 const data = app.defaults();
 data.birds = [
  {id:'macho1',name:'Apolo',sex:'MACHO',scientific:SPECIES,ring:'M 001'},
  {id:'femea1',name:'Luna',sex:'FÊMEA',scientific:SPECIES,ring:'F 001'}
 ];
 data.pedigreeBirds = [
  {id:'ancestral_eva',name:'Eva externa',sex:'FÊMEA',scientific:SPECIES,ring:'E 001',
   breeder:'Outro criadouro',externalAncestor:true}
 ];
 data.couples = [{id:'casal1',male:'macho1',female:'ancestral_eva',
  periods:[{start:'2026-01-01',end:'2026-12-31'}]}];
 data.seasons = [{id:'temp1',couple:'casal1'}];
 data.attempts = [{id:'tent1',couple:'casal1',season:'temp1'}];
 data.nests = [{id:'ninho1',attempt:'tent1',name:'Ninhada 1',date:'2026-11-20'}];
 data.chicks = [{id:'filhote1',name:'Filhote 1',nest:'ninho1',date:'2026-12-10',ringDiameter:'2,5'}];
 data.rings = [{id:'ring-b001',code:'B 001',kind:'Própria do criador',species:SPECIES,
  year:'2026',diameter:'2,5',lot:'L1',female:'',status:'Disponível'}];
 app.prepare(data);
 return data;
}
const ring = (over={}) => ({id:'ring-s001',code:'S 001',kind:'SisPass',species:SPECIES,
 year:'2026',diameter:'2,5',lot:'L2',female:'',status:'Disponível',...over});

test('A-19: Conformidade SisPass está no menu após Cadastro de Anilhas e go() aceita a página', async () => {
 const {app, html} = await loadApp();
 assert.equal(app.labels.sispass[0], 'Conformidade SisPass');
 assert.ok(app.modules.indexOf('rings') < app.modules.indexOf('sispass'),
  'sispass precisa estar em modules (é a lista que go() consulta)');
 const aves = app.menuGroups.find(([title]) => title === 'Aves e reprodução')[1];
 assert.deepEqual(Array.from(aves.slice(-2)), ['rings','sispass']);
 assert.match(html, /if\(!modules\.includes\(next\)\)return;/);
 assert.match(html, /sispass:sispassPage/);
 fixture(app);
 const page = app.sispassPage();
 assert.match(page, /data-doc-summary/);
 assert.match(page, /Ver pendências SisPass/);
 assert.match(html, /if\(data\.docSummary!==undefined\)openDocumentarySummary\(\);/);
});

test('A-08: cartão do filhote mostra os dois botões nomeados e o caminho da B 001', async () => {
 const {app} = await loadApp();
 const data = fixture(app);
 const [chick] = data.chicks, [nest] = data.nests;
 const card = app.nestChickCard(nest, chick);
 assert.match(card, /Registrar anilha SisPass/);
 assert.match(card, /Registrar anilha própria do criador/);
 assert.match(card, /Falta registrar a anilha SisPass/);
 assert.match(card, /B 001/);
 assert.match(card, /não aparece no seletor SisPass/);
 // Os dois botões ficam fora de "Mais ações".
 assert.ok(card.indexOf('Registrar anilha própria do criador') < card.indexOf('Mais ações'));
 chick.ring = 'S 001'; chick.stockRingId = 'ring-s001';
 chick.creatorRing = 'B 001'; chick.creatorStockRingId = 'ring-b001';
 const done = app.nestChickCard(nest, chick);
 assert.match(done, /Consultar anilha SisPass/);
 assert.match(done, /Consultar anilha própria do criador/);
});

test('A-08: seletor SisPass explica que só há anilha própria; seletor própria encontra a B 001', async () => {
 const {app} = await loadApp();
 const data = fixture(app);
 const [chick] = data.chicks;
 const sispass = app.chickRingDiagnostic(chick, false);
 assert.equal(sispass.available.length, 0);
 assert.deepEqual(Array.from(sispass.otherAvailable, r => r.code), ['B 001']);
 assert.match(sispass.hint, /B 001/);
 assert.match(sispass.hint, /Registrar anilha própria do criador/);
 assert.doesNotMatch(app.chickRingOptions(chick, false), /B 001/);
 assert.match(app.chickRingHintHtml(chick, false), /data-management="creatorRing"/);
 const creator = app.chickRingDiagnostic(chick, true);
 assert.deepEqual(Array.from(creator.available, r => r.code), ['B 001'],
  'própria sem fêmea vinculada serve para pareamento com fêmea externa');
 assert.match(app.chickRingOptions(chick, true), /B 001/);
});

test('A-08: seletor dá motivo específico — espécie, situação, outra fêmea e diâmetro', async () => {
 const {app} = await loadApp();
 let data = fixture(app);
 data.rings = [ring({species:'Sporophila caerulescens'})];
 let hint = app.chickRingDiagnostic(data.chicks[0], false).hint;
 assert.match(hint, /outra espécie/); assert.match(hint, /Cyanoloxia brissonii/);
 assert.match(hint, /Corrigir dados/);

 data = fixture(app);
 data.rings = [ring({status:'Reservada'})];
 hint = app.chickRingDiagnostic(data.chicks[0], false).hint;
 assert.match(hint, /nenhuma está “Disponível”/); assert.match(hint, /Reservada/);

 data = fixture(app);
 data.rings = [ring({female:'femea1'})];
 hint = app.chickRingDiagnostic(data.chicks[0], false).hint;
 assert.match(hint, /outra fêmea/); assert.match(hint, /Eva externa \(externa/);

 data = fixture(app);
 data.rings = [ring({female:'ancestral_eva', diameter:'3,0'})];
 hint = app.chickRingDiagnostic(data.chicks[0], false).hint;
 assert.match(hint, /diâmetro não confere/); assert.match(hint, /2,5/);

 // Fêmea externa vinculada + espécie + diâmetro (vírgula) = compatível.
 data = fixture(app);
 data.rings = [ring({female:'ancestral_eva', diameter:'2,5'})];
 const ok = app.chickRingDiagnostic(data.chicks[0], false);
 assert.deepEqual(Array.from(ok.available, r => r.code), ['S 001']);
});

test('A-08: fêmea externa é vinculável no cadastro e satisfaz a preferência de vínculo', async () => {
 const {app} = await loadApp();
 const data = fixture(app);
 const options = app.ringFemaleOptions(SPECIES, 'ancestral_eva');
 assert.match(options, /Fêmeas externas \(outro criadouro\)/);
 assert.match(options, /value="ancestral_eva" selected/);
 assert.match(options, /Eva externa/);
 assert.match(app.ringFemaleLabel('ancestral_eva'), /externa — não está no plantel/);

 data.settings.requireSispassRingFemale = true;
 const values = {kind:'SisPass',species:SPECIES,year:'2026',diameter:'2,5',material:'',
  lot:'L9',order:'',received:'',breeder:'',reference:'Doc 1',female:'ancestral_eva',
  notes:'',declaredQuantity:''};
 const batch = app.ringBatchData(values, null, [{code:'S 100'}]);
 assert.equal(batch.records[0].female, 'ancestral_eva');
 assert.equal(batch.records[0].status, 'Disponível');

 assert.throws(
  () => app.ringBatchData({...values, species:'Sporophila caerulescens'}, null, [{code:'S 101'}]),
  /precisa pertencer à espécie/);
 assert.throws(
  () => app.ringBatchData({...values, female:'macho1'}, null, [{code:'S 102'}]),
  /não foi localizada como fêmea/);
});

test('A-08: duplicidade de anilha é barrada com caminho para corrigir, não recadastrar', async () => {
 const {app, sync} = await loadApp();
 const data = fixture(app);
 const values = {kind:'SisPass',species:SPECIES,year:'2026',diameter:'2,5',material:'',
  lot:'L9',order:'',received:'',breeder:'',reference:'Doc 1',female:'',
  notes:'',declaredQuantity:''};
 assert.throws(() => app.ringBatchData(values, null, [{code:'B001'}]),
  /Anilha duplicada: B001 já está cadastrada.*Corrigir dados/s);
 assert.throws(() => app.ringBatchData(values, null, [{code:'S 200'},{code:'s 200'}]),
  /Anilha duplicada/);
 const dup = JSON.parse(JSON.stringify(data));
 dup.rings.push({...dup.rings[0], id:'ring-dup'});
 assert.ok(sync.managementIssues(data, dup)
  .some(issue => /inválido ou duplicado/.test(issue.label)));
});

test('A-08: corrigir dados exige justificativa, grava histórico e vincula fêmea externa', async () => {
 const {app} = await loadApp();
 const data = fixture(app);
 const [b001] = data.rings;
 const base = {kind:'Própria do criador',species:SPECIES,year:'2025',diameter:'2,5',
  lot:'L1',female:'ancestral_eva'};
 assert.match(app.validateRingCorrection(b001, {...base, reason:'  '}).error, /justificativa/);
 assert.match(app.applyRingCorrection(b001, {...base, reason:''}), /justificativa/);
 assert.equal(b001.female, '');
 assert.equal(app.applyRingCorrection(b001, {...base, reason:'Fêmea externa do pareamento; ano conferido no documento.'}), '');
 assert.equal(b001.female, 'ancestral_eva');
 assert.equal(b001.year, '2025');
 const entry = b001.history.at(-1);
 assert.equal(entry.action, 'Correção de dados');
 assert.match(entry.reason, /Fêmea externa/);
 assert.equal(entry.changes.female.to, 'ancestral_eva');
 assert.deepEqual({...entry.changes.year}, {from:'2026', to:'2025'});
 // Depois da correção, a B 001 continua encontrável no fluxo própria.
 assert.deepEqual(
  Array.from(app.chickRingDiagnostic(data.chicks[0], true).available, r => r.code), ['B 001']);
 // Tipo também é corrigível enquanto disponível: própria -> SisPass passa ao outro seletor.
 assert.equal(app.applyRingCorrection(b001,
  {...base, kind:'SisPass', reason:'Classificação conferida: é anilha SisPass.'}), '');
 assert.deepEqual(
  Array.from(app.chickRingDiagnostic(data.chicks[0], false).available, r => r.code), ['B 001']);
 assert.match(app.validateRingCorrection(b001,
  {kind:'SisPass',species:SPECIES,year:'2025',diameter:'2,5',lot:'L1',
   female:'ancestral_eva',reason:'sem mudança'}).error, /Nenhuma alteração/);
});

test('A-08: anilha utilizada tem correção restrita e avisada, sem quebrar o uso', async () => {
 const {app} = await loadApp();
 const data = fixture(app);
 const used = ring({status:'Utilizada', chick:'filhote1', usedAt:'2026-12-12',
  pairId:'casal1', female:'ancestral_eva'});
 data.rings = [used];
 Object.assign(data.chicks[0], {ring:'S 001', stockRingId:'ring-s001', ringedAt:'2026-12-12'});
 const base = {kind:'SisPass',species:SPECIES,year:'2026',diameter:'2,5',lot:'L2',
  female:'ancestral_eva',reason:'Conferido no documento.'};
 assert.match(app.validateRingCorrection(used, {...base, year:'2025'}).error,
  /confirme que conferiu/);
 assert.match(app.validateRingCorrection(used,
  {...base, kind:'Própria do criador', confirmedUsed:'on'}).error,
  /tipo não pode ser trocado com o vínculo ativo/);
 assert.match(app.validateRingCorrection(used,
  {...base, species:'Sporophila caerulescens', female:'', confirmedUsed:'on'}).error,
  /continuar compatível com o filhote vinculado/);
 assert.match(app.validateRingCorrection(used,
  {...base, female:'femea1', confirmedUsed:'on'}).error,
  /continuar compatível com o filhote vinculado/);
 // Ano/lote com justificativa + confirmação: permitido e registrado.
 assert.equal(app.applyRingCorrection(used,
  {...base, year:'2025', lot:'L2-corrigido', confirmedUsed:'on'}), '');
 assert.equal(used.status, 'Utilizada');
 assert.equal(used.chick, 'filhote1');
 assert.equal(used.history.at(-1).changes.lot.to, 'L2-corrigido');
});

test('sync-core (cliente e servidor): fêmea externa compatível e uso válido', async () => {
 const {app, sync} = await loadApp();
 const server = loadServerSync();
 for (const core of [sync, server]) {
  assert.equal(core.compatibleRing(
   ring({female:'ancestral_eva'}),
   {species:SPECIES, female:'ancestral_eva', diameter:'2,5'}), true);
  assert.equal(core.compatibleRing(
   ring({female:'ANCESTRAL_EVA'}),
   {species:SPECIES, female:'ancestral_eva', diameter:'2,5'}), true);
  assert.equal(core.compatibleRing(
   ring({female:'femea1'}),
   {species:SPECIES, female:'ancestral_eva', diameter:'2,5'}), false);
  assert.equal(core.compatibleRing(
   ring({kind:'Própria do criador'}),
   {species:SPECIES, female:'ancestral_eva', creator:false}), false);
  assert.equal(core.compatibleRing(
   ring({kind:'Própria do criador'}),
   {species:SPECIES, female:'ancestral_eva', creator:true}), true);
  assert.equal(core.compatibleRing(
   ring({status:'Reservada'}),
   {species:SPECIES, female:'ancestral_eva'}), false);
 }
 const data = fixture(app);
 const previous = JSON.parse(JSON.stringify(data));
 previous.rings = [ring({female:'ancestral_eva'})];
 const next = JSON.parse(JSON.stringify(previous));
 Object.assign(next.rings[0], {status:'Utilizada', chick:'filhote1',
  usedAt:'2026-12-12', pairId:'casal1'});
 Object.assign(next.chicks[0], {ring:'S 001', stockRingId:'ring-s001', ringedAt:'2026-12-12'});
 for (const core of [sync, server]) {
  const issues = core.managementIssues(previous, next)
   .filter(issue => issue.collection === 'rings');
  assert.deepEqual(Array.from(issues, i => i.label), [],
   'uso com fêmea externa vinculada não pode gerar pendência de anilha');
 }
});
