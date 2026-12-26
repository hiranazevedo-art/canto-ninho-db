// Frente SINCRONIZAÇÃO da v105 de testes: C-01 (recusa definitiva destrava),
// C-02 (pacotes sequenciais abaixo dos limites) e C-03 (anilha legada vira
// aviso, não bloqueio). Sem rede, sem dados reais.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { createContext, runInContext, Script } = require('node:vm');
const { webcrypto } = require('node:crypto');

const read = path => readFileSync(join(__dirname, '..', path), 'utf8');

function loadSyncCore(path) {
  const context = createContext({ console, TextEncoder });
  runInContext(read(path), context);
  return context.CantoSync;
}
const sync = loadSyncCore('functions/lib/sync-core.js');
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');
const emptyData = () => ({ version: 4, settings: {}, ...Object.fromEntries(
  sync.collections.map(name => [name, []])) });

// ---------- paridade cliente/servidor ----------
test('public/sync-core.js e functions/lib/sync-core.js são idênticos', () => {
  assert.equal(read('public/sync-core.js'), read('functions/lib/sync-core.js'));
});

// ---------- C-03 ----------
const legacyRing = { id: 'r1', code: 'A 001', species: 'Cyanoloxia brissonii',
  status: 'Utilizada', chick: 'filhote-excluido', usedAt: '2026-01-02', pairId: 'p1' };

test('C-03: anilha legada inconsistente não bloqueia salvamento sem relação e vira aviso', () => {
  const previous = { ...emptyData(), rings: [legacyRing] };
  const next = structuredClone(previous);
  next.tasks = [{ id: 't1', name: 'Trocar água', date: '2026-12-26' }];
  next.birds = [{ id: 'b1', name: 'Azulão', ring: 'B 010' }];
  assert.equal(sync.managementIssues(previous, next).length, 0);
  assert.equal(sync.integrityIssues(previous, next).length, 0);
  const warnings = sync.managementWarnings(previous, next);
  assert.ok(warnings.length >= 1);
  assert.ok(warnings.every(warning => warning.legacy && warning.severity === 'warning'));
  // Listagem de saneamento do estado atual.
  assert.ok(sync.managementWarnings(next, next).some(warning => warning.id === 'r1'));
});

test('C-03: anilha nova inválida ou alterada para inválida bloqueia', () => {
  const previous = { ...emptyData(), rings: [legacyRing] };
  const created = structuredClone(previous);
  created.rings.push({ id: 'r2', code: 'A 001', species: 'Cyanoloxia brissonii', status: 'Disponível' });
  assert.ok(sync.managementIssues(previous, created).some(issue => issue.id === 'r2'));

  const clean = { ...emptyData(), rings: [{ id: 'r9', code: 'C 001',
    species: 'Cyanoloxia brissonii', status: 'Disponível' }] };
  const changed = structuredClone(clean);
  changed.rings[0].status = 'Utilizada'; // sem filhote
  assert.ok(sync.managementIssues(clean, changed).some(issue => issue.id === 'r9'));

  // Filhote alterado quebrando o vínculo também bloqueia (problema novo).
  const linked = { ...emptyData(),
    chicks: [{ id: 'c1', date: '2026-01-01', ring: 'C 001', stockRingId: 'r9' }] };
  assert.ok(sync.managementIssues(clean, { ...clean, ...linked })
    .some(issue => issue.collection === 'chicks'));

  // Sem estado anterior (inicialização/importação integral) tudo bloqueia.
  assert.ok(sync.managementIssues(null, previous).length >= 1);
  assert.equal(sync.managementWarnings(null, previous).length, 0);
});

// ---------- C-02 ----------
test('C-02: muitas alterações são fatiadas abaixo de 12.000 e de 1,4 MB, sem perder nenhuma', () => {
  const changes = Array.from({ length: 25000 }, (_, i) =>
    ({ collection: 'tasks', id: 't' + i, value: { id: 't' + i, name: 'Rotina ' + i } }));
  const { chunks, oversized } = sync.chunkChanges(changes);
  assert.equal(oversized.length, 0);
  assert.ok(chunks.length >= 3);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 12000, 'pacote acima de 12.000 alterações');
    assert.ok(bytes(chunk) < 1400000, 'pacote acima de 1,4 MB');
    assert.ok(sync.validChanges(chunk));
  }
  assert.equal(chunks.flat().map(change => change.id).join(','), changes.map(change => change.id).join(','));
});

test('C-02: registros grandes são fatiados por tamanho e o individual gigante é apontado', () => {
  const photo = 'x'.repeat(300000);
  const changes = Array.from({ length: 10 }, (_, i) =>
    ({ collection: 'birds', id: 'b' + i, value: { id: 'b' + i, name: 'Ave ' + i, photo } }));
  changes.push({ collection: 'birds', id: 'gigante',
    value: { id: 'gigante', name: 'Ave gigante', photo: 'y'.repeat(1500000) } });
  changes.push({ collection: 'tasks', id: 't1', value: { id: 't1', name: 'Água' } });
  const { chunks, oversized } = sync.chunkChanges(changes);
  assert.equal(oversized.length, 1);
  assert.equal(oversized[0].id, 'gigante');
  assert.equal(oversized[0].label, 'Ave gigante');
  assert.ok(oversized[0].bytes > 1400000);
  const sent = chunks.flat();
  assert.equal(sent.length, 11); // os demais sobem; só o gigante fica
  for (const chunk of chunks) assert.ok(bytes(chunk) < 1400000);
});

test('C-02: anilha e filhote vinculados nunca são separados entre pacotes', () => {
  const filler = Array.from({ length: 10999 }, (_, i) =>
    ({ collection: 'tasks', id: 't' + i, value: { id: 't' + i, name: 'Rotina' } }));
  const chick = { collection: 'chicks', id: 'c1',
    value: { id: 'c1', date: '2026-01-01', ring: 'A 001', stockRingId: 'r1' } };
  const ring = { collection: 'rings', id: 'r1',
    value: { id: 'r1', code: 'A 001', species: 'Cyanoloxia brissonii',
      status: 'Utilizada', chick: 'c1', usedAt: '2026-01-02', pairId: 'p1' } };
  const { chunks } = sync.chunkChanges([...filler, chick, ring]);
  const home = id => chunks.findIndex(chunk => chunk.some(change => change.id === id));
  assert.equal(home('c1'), home('r1'));
  // Pais antes dos filhos na sequência de pacotes.
  const order = chunks.flat().map(change => change.collection);
  assert.ok(order.indexOf('chicks') < order.indexOf('tasks'));
});

test('C-02: pacotes sequenciais preservam revisão e idempotência (servidor simulado)', () => {
  const base = { ...emptyData(), birds: [{ id: 'b0', name: 'Base' }] };
  const next = structuredClone(base);
  next.tasks = Array.from({ length: 15000 }, (_, i) => ({ id: 't' + i, name: 'Rotina ' + i }));
  const { chunks } = sync.chunkChanges(sync.differences(base, next));
  assert.ok(chunks.length >= 2);
  // Servidor simulado: exige revisão corrente; operação repetida devolve o recibo.
  let revision = 7, data = base;
  const receipts = new Map();
  const send = (operation) => {
    if (receipts.has(operation.operationId)) return receipts.get(operation.operationId);
    assert.equal(operation.revision, revision);
    assert.ok(sync.validChanges(operation.changes));
    data = sync.apply(data, operation.changes);
    const receipt = { revision: ++revision };
    receipts.set(operation.operationId, receipt);
    return receipt;
  };
  chunks.forEach((changes, index) => {
    const operation = { revision, operationId: 'op-' + index, changes };
    const receipt = send(operation);
    assert.deepEqual(send(operation), receipt); // reenvio idempotente
    assert.equal(receipt.revision, 8 + index);
  });
  assert.equal(data.tasks.length, 15000);
});

// ---------- C-01: classificação ----------
test('C-01: classificação de recusa definitiva x transitória x revisão', () => {
  assert.equal(sync.syncErrorKind({ status: 422 }), 'definitive');
  assert.equal(sync.syncErrorKind({ status: 400 }), 'definitive');
  assert.equal(sync.syncErrorKind({ status: 413 }), 'definitive');
  assert.equal(sync.syncErrorKind({ status: 409, code: 'operation-reused' }), 'definitive');
  assert.equal(sync.syncErrorKind({ status: 409, message: 'Identificador de operação já utilizado' }), 'definitive');
  assert.equal(sync.syncErrorKind({ status: 409, code: 'revision-conflict' }), 'revision-conflict');
  assert.equal(sync.syncErrorKind({ status: 503 }), 'transient');
  assert.equal(sync.syncErrorKind(new Error('rede caiu')), 'transient');
  assert.equal(sync.syncErrorKind({ status: 401 }), 'auth');
});

// ---------- cliente real (public/index.html) em harness ----------
function makeElement() {
  return { dataset: {}, style: {}, children: [], textContent: '', innerHTML: '',
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, getAttribute: () => null, addEventListener() {},
    querySelector: () => null, querySelectorAll: () => [],
    appendChild() {}, replaceChildren() {}, focus() {}, click() {} };
}

async function loadApp() {
  const storage = new Map(), elements = new Map(), idb = new Map(), requests = [];
  let handler = null;
  const fetchStub = async (path, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ path, method: options.method || 'GET', body,
      statusText: elements.get('cloudButton')?.textContent || '' });
    const reply = (status, payload) => ({ ok: status < 300, status,
      url: 'http://localhost' + path, json: async () => payload, text: async () => '' });
    if (path === '/api/account') return reply(200, { account: 'owner' });
    if (handler) return handler(path, options, body, reply);
    return reply(200, { revision: 0, data: null, incremental: true });
  };
  const location = { href: 'http://localhost/', pathname: '/', origin: 'http://localhost',
    hash: '', search: '', protocol: 'http:', reload() {}, replace() {} };
  const documentStub = { body: makeElement(), documentElement: makeElement(),
    getElementById(key) { if (!elements.has(key)) elements.set(key, makeElement()); return elements.get(key); },
    createElement: () => makeElement(), addEventListener() {},
    querySelector: () => makeElement(), querySelectorAll: () => [] };
  const indexedDB = { open() {
    const request = {};
    request.result = { objectStoreNames: { contains: () => true }, close() {},
      transaction() {
        const tx = { objectStore: () => ({
          get(key) { const r = { result: idb.get(key) }; queueMicrotask(() => tx.oncomplete?.()); return r; },
          put(value, key) { idb.set(key, structuredClone(value)); queueMicrotask(() => tx.oncomplete?.()); return {}; }
        }) };
        return tx;
      } };
    queueMicrotask(() => request.onsuccess?.());
    return request;
  } };
  const windowStub = { crypto: webcrypto, addEventListener() {}, location,
    history: { state: null, replaceState() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }) };
  const context = createContext({ console, AbortSignal, URL, URLSearchParams, TextEncoder,
    setTimeout, clearTimeout, setInterval: () => 0, navigator: { onLine: true },
    fetch: fetchStub, location, history: windowStub.history, document: documentStub,
    window: windowStub, indexedDB, MutationObserver: class { observe() {} },
    Event: class {}, alert() {}, confirm: () => true,
    localStorage: { getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: key => storage.delete(key) } });
  runInContext(read('public/sync-core.js'), context);
  const html = read('public/index.html');
  const script = html.match(/<script>\s*'use strict';[\s\S]*?<\/script>/)[0].slice(8, -9);
  new Script(script);
  const beforeStartup = script.slice(0, script.lastIndexOf("if('serviceWorker'in navigator"));
  await runInContext(beforeStartup + `
   globalThis.app={defaults:defaultDB,uploadIncrementally,cloudUpload,cloudState,syncLocalValue,
    notice:()=>syncNotice,
    prepare(data,base){db=data;syncBase=base;incrementalCloud=true;syncNotice=null;
     Object.assign(cloudState,{revision:base.revision,ready:true,pending:true,conflict:false,
      syncBlocked:false,busy:false,meta:{revision:base.revision,dirty:true}});},
    snapshot:()=>JSON.parse(JSON.stringify(db))};
  })();`, context);
  await new Promise(resolve => setTimeout(resolve, 30)); // cloudInitialize inicial
  return { app: context.app, sync: context.CantoSync, requests,
    setHandler(fn) { handler = fn; },
    patches: () => requests.filter(request => request.method === 'PATCH') };
}

test('C-01: pacote recusado (422) é descartado e o envio recalcula do estado atual', async () => {
  const { app, requests, patches, setHandler } = await loadApp();
  const baseData = app.defaults();
  baseData.birds = [{ id: 'b1', name: 'Azulão', ring: 'X1' }];
  const snapshot = structuredClone(baseData);
  snapshot.birds[0].ring = 'X2'; // correção feita pelo criador
  snapshot.tasks = [{ id: 't1', name: 'Trocar água', date: '2026-12-26' }];
  app.prepare(snapshot, { revision: 1, data: baseData });
  await app.syncLocalValue('operation', { revision: 1, operationId: 'pacote-velho',
    changes: [{ collection: 'birds', id: 'b1', value: { id: 'b1', name: 'Azulão', ring: 'X1' } }] });
  const replies = [
    [422, { error: 'Anilha em duplicidade: X1', reason: 'integrity', collection: 'birds', id: 'b1' }],
    [200, { revision: 2 }]
  ];
  setHandler((path, options, body, reply) => reply(...replies.shift()));
  const result = await app.uploadIncrementally({ revision: 1, data: baseData }, snapshot);
  assert.equal(result.revision, 2);
  const sent = patches();
  assert.equal(sent.length, 2);
  assert.equal(sent[0].body.operationId, 'pacote-velho');
  assert.notEqual(sent[1].body.operationId, 'pacote-velho');
  // Recálculo: sobe a correção atual, não o pacote recusado; nada local se perde.
  assert.ok(sent[1].body.changes.some(change => change.id === 'b1' && change.value.ring === 'X2'));
  assert.ok(sent[1].body.changes.some(change => change.id === 't1'));
  assert.equal(await app.syncLocalValue('operation'), null);
  assert.match(app.notice(), /descartado/);
  assert.match(app.notice(), /Azulão/);
  assert.equal(requests.filter(r => r.method === 'PUT').length, 0);
});

test('C-01: falha de servidor (503) mantém o pacote gravado para reenvio idempotente', async () => {
  const { app, patches, setHandler } = await loadApp();
  const baseData = app.defaults();
  const snapshot = structuredClone(baseData);
  snapshot.tasks = [{ id: 't1', name: 'Água', date: '2026-12-26' }];
  app.prepare(snapshot, { revision: 1, data: baseData });
  const operation = { revision: 1, operationId: 'pacote-gravado',
    changes: [{ collection: 'tasks', id: 't1', value: snapshot.tasks[0] }] };
  await app.syncLocalValue('operation', operation);
  setHandler((path, options, body, reply) => reply(503, { error: 'Armazenamento indisponível' }));
  await assert.rejects(app.uploadIncrementally({ revision: 1, data: baseData }, snapshot),
    error => error.status === 503);
  assert.equal(patches().length, 1);
  assert.deepEqual(await app.syncLocalValue('operation'), operation);
});

test('C-01: recusa definitiva repetida não entra em loop e limpa o pacote', async () => {
  const { app, patches, setHandler } = await loadApp();
  const baseData = app.defaults();
  baseData.birds = [{ id: 'b1', name: 'Azulão', ring: 'X1' }];
  const snapshot = structuredClone(baseData);
  snapshot.birds[0].ring = 'X1'; // ainda sem corrigir
  snapshot.tasks = [{ id: 't1', name: 'Água', date: '2026-12-26' }];
  app.prepare(snapshot, { revision: 1, data: baseData });
  await app.syncLocalValue('operation', { revision: 1, operationId: 'pacote-velho',
    changes: [{ collection: 'tasks', id: 't0', value: { id: 't0', name: 'Antiga' } }] });
  setHandler((path, options, body, reply) =>
    reply(422, { error: 'Anilha em duplicidade: X1', reason: 'integrity', collection: 'birds', id: 'b1' }));
  await assert.rejects(app.uploadIncrementally({ revision: 1, data: baseData }, snapshot),
    error => error.status === 422 && error.collection === 'birds');
  assert.equal(patches().length, 2); // gravado + recalculado, e para
  assert.equal(await app.syncLocalValue('operation'), null);
});

test('C-01: cloudUpload mostra motivo e registro, preserva local e não repete sozinho', async () => {
  const { app, setHandler } = await loadApp();
  const baseData = app.defaults();
  const snapshot = structuredClone(baseData);
  snapshot.birds = [{ id: 'b1', name: 'Azulão', ring: 'X1' }];
  app.prepare(snapshot, { revision: 1, data: baseData });
  await app.syncLocalValue('operation', null);
  setHandler((path, options, body, reply) =>
    reply(422, { error: 'Anilha em duplicidade: X1', reason: 'integrity', collection: 'birds', id: 'b1' }));
  await app.cloudUpload();
  assert.equal(app.cloudState.syncBlocked, true);
  assert.equal(app.cloudState.ready, true); // não cai em "carregar nuvem e perder local"
  assert.equal(app.cloudState.pending, true);
  assert.match(app.notice(), /Anilha em duplicidade: X1/);
  assert.match(app.notice(), /Registro afetado: .*Azulão/);
  assert.match(app.notice(), /Verificar sincronização/);
  assert.equal(app.snapshot().birds[0].ring, 'X1'); // dado local preservado
});

test('C-02: cliente envia pacotes sequenciais com progresso e revisão avançando', async () => {
  const { app, patches, setHandler } = await loadApp();
  const baseData = app.defaults();
  const snapshot = structuredClone(baseData);
  snapshot.birds = Array.from({ length: 8 }, (_, i) =>
    ({ id: 'b' + i, name: 'Ave ' + i, photo: 'x'.repeat(300000) }));
  app.prepare(snapshot, { revision: 5, data: baseData });
  await app.syncLocalValue('operation', null);
  let revision = 5;
  setHandler((path, options, body, reply) => {
    assert.equal(body.revision, revision);
    return reply(200, { revision: ++revision });
  });
  const result = await app.uploadIncrementally({ revision: 5, data: baseData }, snapshot);
  const sent = patches();
  assert.ok(sent.length >= 2);
  assert.equal(result.revision, 5 + sent.length);
  assert.equal(new Set(sent.map(r => r.body.operationId)).size, sent.length);
  for (const request of sent) assert.ok(bytes(request.body.changes) < 1400000);
  assert.match(sent[0].statusText, /pacote 1 de \d+/);
  assert.equal(result.data.birds.length, 8);
  assert.equal(await app.syncLocalValue('operation'), null);
});

test('C-02: registro individual gigante é apontado e os demais sobem', async () => {
  const { app, patches, setHandler } = await loadApp();
  const baseData = app.defaults();
  const snapshot = structuredClone(baseData);
  snapshot.birds = [{ id: 'gigante', name: 'Ave gigante', photo: 'y'.repeat(1500000) }];
  snapshot.tasks = [{ id: 't1', name: 'Água', date: '2026-12-26' }];
  app.prepare(snapshot, { revision: 1, data: baseData });
  await app.syncLocalValue('operation', null);
  setHandler((path, options, body, reply) => reply(200, { revision: 2 }));
  const result = await app.uploadIncrementally({ revision: 1, data: baseData }, snapshot);
  assert.equal(result.more, true);
  assert.equal(result.oversized[0].id, 'gigante');
  assert.ok(patches()[0].body.changes.every(change => change.id !== 'gigante'));
  assert.ok(patches()[0].body.changes.some(change => change.id === 't1'));
});
