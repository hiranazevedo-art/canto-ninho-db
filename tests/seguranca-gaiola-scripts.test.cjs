const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { createContext, runInContext, Script } = require('node:vm');
const { webcrypto } = require('node:crypto');

const read = path => readFileSync(join(__dirname, '..', path), 'utf8');

function loadSync(path) {
  const context = createContext({ console });
  runInContext(read(path), context);
  return context.CantoSync;
}

test('paridade: public/sync-core.js e functions/lib/sync-core.js são idênticos', () => {
  assert.equal(read('public/sync-core.js'), read('functions/lib/sync-core.js'));
});

test('A-18: id malicioso é recusado e ids atuais são aceitos (cliente e servidor)', () => {
  for (const sync of [loadSync('public/sync-core.js'), loadSync('functions/lib/sync-core.js')]) {
    const valid = [
      '550e8400-e29b-41d4-a716-446655440000', // UUID de id()
      'id_1735689600000_k3j9x2', // id() sem randomUUID
      'ancestral_550e8400-e29b-41d4-a716-446655440000',
      'ancestral_id_1735689600000_k3j9x2',
      'catalog-seed-alpiste',
      'default-sporophila-seed-mix-v1',
      'estoque:stock:550e8400-e29b-41d4-a716-446655440000',
      'torneio:550e8400-e29b-41d4-a716-446655440000:550e8400-e29b-41d4-a716-446655440001',
      '550e8400-e29b-41d4-a716-446655440000_2026-01-31', // ocorrência de série
      'a'
    ];
    for (const id of valid) {
      assert.equal(sync.validRecordId(id), true, id);
      assert.equal(sync.validChanges([{ collection: 'birds', id, value: { id } }]), true, id);
    }
    const malicious = [
      'x"><script>alert(1)</script>',
      'x" onmouseover="alert(1)',
      "x'><img src=x onerror=alert(1)>",
      'com espaço', '', 'a'.repeat(257), '-começa-com-hífen', 'a/b', 'a\\b', null, 42
    ];
    for (const id of malicious) {
      assert.equal(sync.validRecordId(id), false, String(id));
      assert.equal(sync.validChanges([{ collection: 'birds', id, value: { id } }]), false, String(id));
    }
    // Excluir registro legado fora do formato continua possível (limpeza).
    assert.equal(sync.validChanges([{ collection: 'birds', id: 'legado "x"', value: null }]), true);
    // Settings não é id de registro: regra anterior preservada.
    assert.equal(sync.validChanges([{ collection: 'settings', id: 'name', value: 'X' }]), true);
    assert.equal(sync.validChanges([{ collection: 'settings', id: '__proto__', value: {} }]), false);
  }
});

test('A-01: regra de gaiola do servidor vale nos dois sync-core', () => {
  const kinds = [
    [{ id: 'f1', name: 'Gaiola individual 1', type: 'GAIOLA' }, true],
    [{ id: 'f2', name: 'Reprodução 1', type: 'GAIOLA', cageType: 'REPRODUÇÃO' }, false],
    [{ id: 'f3', name: 'Voadeira 1', type: 'GAIOLA' }, false],
    [{ id: 'f4', name: 'Viveiro 1', type: 'GAIOLA' }, false],
    [{ id: 'f5', name: 'Transporte 1', type: 'GAIOLA' }, false],
    [{ id: 'f6', name: 'Unidade', type: 'GAIOLA', cageStockId: 's1' }, true] // estoque diz individual
  ];
  for (const sync of [loadSync('public/sync-core.js'), loadSync('functions/lib/sync-core.js')]) {
    for (const [unit, blocks] of kinds) {
      const before = {
        stock: [{ id: 's1', name: 'GAIOLA INDIVIDUAL' }],
        facilities: [unit],
        transfers: [{ id: 't1', facility: unit.id, bird: 'a', start: '2026-11-02', end: '2026-11-10' }]
      };
      const after = { ...before, transfers: [...before.transfers,
        { id: 't2', facility: unit.id, bird: 'b', start: '2026-11-03', end: '2026-11-05' }] };
      const overlap = sync.integrityIssues(before, after).some(i => i.reason === 'cage-overlap');
      assert.equal(overlap, blocks, unit.name);
    }
  }
});

async function loadApp() {
  const storage = new Map(), elements = new Map();
  const element = () => ({
    style: {}, dataset: {}, hidden: false, textContent: '', innerHTML: '',
    addEventListener() {}, appendChild() {}, append() {}, remove() {},
    querySelector: () => element(), querySelectorAll: () => [],
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {}, focus() {}
  });
  const location = { href: 'http://localhost/', pathname: '/', search: '', hash: '', origin: 'http://localhost', protocol: 'http:' };
  const context = createContext({
    console, AbortSignal, URL, URLSearchParams, setInterval() {}, setTimeout, clearTimeout,
    navigator: { onLine: true },
    fetch: async () => ({ ok: true, json: async () => ({ account: 'owner' }) }),
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key)
    },
    location, history: { replaceState() {}, state: null },
    document: {
      body: element(),
      getElementById(key) { if (!elements.has(key)) elements.set(key, element()); return elements.get(key); },
      querySelector: () => element(), querySelectorAll: () => [],
      addEventListener() {}, createElement: () => element()
    },
    window: {
      crypto: webcrypto, addEventListener() {}, history: { replaceState() {} },
      location, matchMedia: () => ({ matches: false, addEventListener() {} })
    }
  });
  runInContext(read('public/sync-core.js'), context);
  const html = read('public/index.html');
  const script = html.match(/<script>\s*'use strict';[\s\S]*?<\/script>/)[0].slice(8, -9);
  new Script(script); // sintaxe do script principal
  const beforeStartup = script.slice(0, script.lastIndexOf("if('serviceWorker'in navigator"));
  await runInContext(beforeStartup + `
    globalThis.app={defaults:defaultDB,validateFacilityChange,validateBackupObject,
     prepare(data){db=data;cloudState.meta={revision:1,dirty:true};}};
   })();`, context);
  return context.app;
}

test('A-18/A-01 no cliente: backup com id malicioso recusado; gaiola coletiva livre', async () => {
  const app = await loadApp();
  const data = app.defaults();
  const evil = { ...data, birds: [{ id: 'x"><script>alert(1)</script>', name: 'X' }] };
  assert.throws(() => app.validateBackupObject(evil), /identificador fora do formato/);
  const ok = { ...data, birds: [{ id: 'ancestral_550e8400-e29b-41d4-a716-446655440000', name: 'X' }] };
  assert.equal(app.validateBackupObject(ok).birds.length, 1);

  data.facilities = [
    { id: 'ind', name: 'Gaiola individual 1', type: 'GAIOLA' },
    { id: 'rep', name: 'Reprodução 1', type: 'GAIOLA' },
    { id: 'voa', name: 'Voadeira 1', type: 'GAIOLA' },
    { id: 'viv', name: 'Viveiro 1', type: 'VIVEIRO' }
  ];
  data.transfers = data.facilities.map(f => ({ id: 'old-' + f.id, facility: f.id, bird: 'a', start: '2026-11-02', end: '' }));
  app.prepare(data);
  const candidate = facility => ({ id: 'new', facility, bird: 'b', start: '2026-11-03', end: '' });
  assert.match(app.validateFacilityChange('transfers', candidate('ind')), /gaiola individual/);
  for (const facility of ['rep', 'voa', 'viv']) {
    assert.equal(app.validateFacilityChange('transfers', candidate(facility)), '', facility);
  }
});

test('A-22: sem tags pesadas na abertura e usos passam pelo carregador', () => {
  const html = read('public/index.html');
  // Nenhuma biblioteca pesada carregada de forma eager; sync-core continua no núcleo.
  assert.doesNotMatch(html, /<script src="\.\/vendor\/(jspdf|jsQR|qrcode-generator|pdfjs)/);
  assert.match(html, /<script src="\.\/sync-core\.js\?v=24"><\/script>/);
  // Cada uso chama o carregador antes.
  for (const loader of ['loadJsPDF', 'loadQRCode', 'loadJsQR', 'loadPdfJs']) {
    assert.match(html, new RegExp('const ' + loader + '=async'));
    assert.ok(html.split('await ' + loader + '()').length > 1, loader + ' usado');
  }
  assert.match(html, /await loadPdfJs\(\);const doc=await pdfjsLib\.getDocument/); // importar PDF (aves)
  assert.match(html, /await loadPdfJs\(\);\n const pdf=await pdfjsLib\.getDocument/); // importar PDF (anilhas)
  assert.match(html, /await loadQRCode\(\);qr=createCageQR/); // gerar QR (ficha)
  assert.match(html, /await loadQRCode\(\);\n  const qr=createCageQR/); // gerar QR (crachá)
  assert.match(html, /await loadJsQR\(\)/); // ler QR (câmera)
  assert.ok((html.match(/await loadJsPDF\(\)/g) || []).length >= 8, 'gerar PDF em todos os caminhos');
  // Falha de download vira erro claro, sem travar a tela.
  assert.match(html, /Não foi possível baixar a biblioteca\. Verifique a conexão/);
  // Service worker não pré-baixa vendor; guarda após o primeiro uso (cache de execução).
  const sw = read('public/sw.js');
  assert.doesNotMatch(sw, /CORE=\[[^\]]*vendor\//);
  assert.match(sw, /cache\.put\(request,response\.clone\(\)\)/);
});

test('M-43/rodapé: abertura visível, erro com saída e texto verdadeiro', () => {
  const html = read('public/index.html');
  assert.match(html, /id="bootScreen"/);
  assert.match(html, /Carregando seu criatório…/);
  assert.match(html, /Verificando sua conta\./);
  assert.match(html, /id="bootRetry"[^>]*>Tentar novamente</);
  assert.match(html, /Usar a cópia guardada neste aparelho/);
  assert.match(html, /src="\.\/icon-ninho-192\.png" width="96"/); // símbolo oficial, sem redesenho
  assert.doesNotMatch(html, /Protótipo local/);
  assert.doesNotMatch(html, /Seus dados são armazenados neste dispositivo/);
  assert.match(html, /Seus dados ficam na sua conta e sincronizam entre os aparelhos/);
  // Os 4 pontos de id sem escape (A-18) agora escapados.
  assert.doesNotMatch(html, /data-id="\$\{item\.id\}"/);
  assert.doesNotMatch(html, /data-tree="\$\{b\.id\}"/);
  assert.doesNotMatch(html, /data-edit="\$\{(?:item|row)\.stockOrigin\}"/);
});
