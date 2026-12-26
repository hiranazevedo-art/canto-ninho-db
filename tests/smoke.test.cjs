// Testes de fumaça (v105, frente testes): sintaxe, JSONs e paridade básica.
// Não duplicam os testes de comportamento das outras frentes; só garantem que
// nenhum arquivo quebra na carga e que cliente/servidor não divergem em silêncio
// nas superfícies que precisam andar juntas (API do sync-core, versão/cache,
// ícones e arquivos do cache offline). Sem rede, sem dependências.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { existsSync, readFileSync, readdirSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { test } = require('node:test');
const { createContext, runInContext, Script } = require('node:vm');

const root = resolve(__dirname, '..');
const read = path => readFileSync(join(root, path), 'utf8');

function jsFiles(dir) {
  const found = [];
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const path = dir + '/' + entry.name;
    if (entry.isDirectory()) found.push(...jsFiles(path));
    else if (entry.name.endsWith('.js') || entry.name.endsWith('.cjs')) found.push(path);
  }
  return found;
}

test('sintaxe: todo o JavaScript do projeto compila (node --check)', () => {
  const files = [...jsFiles('public'), ...jsFiles('functions'), ...jsFiles('push-worker'), ...jsFiles('tests')];
  assert.ok(files.length >= 20, 'esperava pelo menos 20 arquivos JS, achei ' + files.length);
  for (const file of files) {
    // --check só compila, não executa; o Node detecta ESM (functions/) sozinho.
    execFileSync(process.execPath, ['--check', join(root, file)], { stdio: 'pipe' });
  }
});

test('sintaxe: scripts embutidos nas páginas compilam', () => {
  for (const page of ['public/index.html', 'public/apresentacao/index.html']) {
    const html = read(page);
    const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
      .map(match => match[1]).filter(code => code.trim());
    for (const code of inline) new Script(code, { filename: page });
  }
});

test('JSONs do projeto são válidos', () => {
  for (const file of ['package.json', 'public/versao-canto-ninho.json',
    'public/manifest.webmanifest', 'push-worker/package.json']) {
    assert.doesNotThrow(() => JSON.parse(read(file)), file);
  }
});

test('paridade: sync-core do cliente e do servidor expõem a mesma API', () => {
  const load = path => {
    const context = createContext({ console });
    runInContext(read(path), context);
    return context.CantoSync;
  };
  const client = load('public/sync-core.js');
  const server = load('functions/lib/sync-core.js');
  assert.deepEqual(Object.keys(client).sort(), Object.keys(server).sort());
  assert.deepEqual(Array.from(client.collections), Array.from(server.collections));
  // v105 (A-01): os dois sync-core são o mesmo arquivo; qualquer divergência
  // futura entre cliente e servidor quebra este teste de propósito.
  assert.equal(read('public/sync-core.js'), read('functions/lib/sync-core.js'));
});

test('paridade: versão publicada e cache do service worker andam juntos', () => {
  const { versao } = JSON.parse(read('public/versao-canto-ninho.json'));
  const cache = read('public/sw.js').match(/const CACHE='([^']+)'/)[1];
  assert.equal(cache, 'canto-ninho-' + versao);
});

test('paridade: ícones do manifesto e arquivos do cache offline existem', () => {
  const manifest = JSON.parse(read('public/manifest.webmanifest'));
  // O símbolo é a ave sobre o ninho (icon-ninho-*); este teste só confere que
  // os arquivos referenciados existem — não redesenha nem substitui o símbolo.
  for (const icon of manifest.icons) {
    assert.ok(existsSync(join(root, 'public', icon.src.replace(/^\.\//, ''))), icon.src);
  }
  const assets = read('public/sw.js').match(/const ASSETS=\[([\s\S]*?)\];/)[1]
    .match(/'([^']+)'/g).map(quoted => quoted.slice(1, -1));
  for (const asset of assets) {
    const path = asset.replace(/^\.\//, '').split('?')[0];
    if (!path) continue; // './' é a raiz
    assert.ok(existsSync(join(root, 'public', path)), asset);
  }
});
