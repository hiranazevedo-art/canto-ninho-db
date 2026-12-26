const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const root=path.join(__dirname,'..');
const html=fs.readFileSync(path.join(root,'public/index.html'),'utf8');
const sw=fs.readFileSync(path.join(root,'public/sw.js'),'utf8');

test('menu: grupos por uso, SisPass após anilhas e Mais ferramentas recolhido',()=>{
  assert.match(html,/\['Todo dia'/);
  assert.match(html,/\['Anilhas e SisPass',\['rings','sispass'\]\]/);
  assert.match(html,/Mais ferramentas/);
  assert.match(html,/menu-more/);
  for(const page of ['home','birds','reproduction','pairing','tasks','events','rings','sispass','feedings','health','expenses','revenues','documents','stock','tree','reports','facilities','trips','tournaments','knowledge','settings'])
    assert.ok(html.includes(`'${page}'`),page);
});
test('início: pendências e ações rápidas antes do resumo',()=>{
  assert.match(html,/Pendências de hoje/);
  assert.match(html,/Nova ave/);assert.match(html,/Nova ninhada/);
  assert.match(html,/Novo pareamento/);assert.match(html,/Ver todos os números/);
});
test('topo: quatro estados simples de sincronização',()=>{
  for(const text of ['✓ Salvo','⏳ Salvando…','Sem internet — salvo no aparelho','⚠️ Atenção — toque para ver'])
    assert.ok(html.includes(text),text);
  assert.match(html,/#backupTop\{display:none!important\}/);
});
test('login: sem jargão no caminho principal e acesso especial discreto',()=>{
  assert.match(html,/Bem-vindo ao Canto &amp; Ninho|Bem-vindo ao Canto & Ninho/);
  assert.match(html,/Seu e-mail/);assert.match(html,/Sua senha/);
  assert.match(html,/Usar acesso especial/);
  assert.doesNotMatch(html,/conta proprietária/i);
  assert.doesNotMatch(html,/identificador opcional/i);
});
test('formulário: legenda, erro no campo e nova ave sem caixa alta forçada',()=>{
  assert.match(html,/Campos com/);assert.match(html,/field-error-msg/);
  assert.match(html,/aria-invalid/);assert.match(html,/Nova ave/);
  assert.match(html,/Salvar ave/);assert.match(html,/novalidate/);
});
test('excluir: confirmação nomeada e Desfazer',()=>{
  assert.match(html,/confirmAction/);assert.match(html,/actionLabel:'Desfazer'/);
  assert.match(html,/undoDelete/);assert.match(html,/Exclusão bloqueada/);
});
test('configurações: índice, letra maior, instalar e área de risco',()=>{
  for(const id of ['cfg-conta','cfg-criadouro','cfg-aparencia','cfg-notificacoes','cfg-copias','cfg-instalar','cfg-risco'])
    assert.ok(html.includes(id),id);
  assert.match(html,/Tamanho da letra/);assert.match(html,/Instalar aplicativo/);
  assert.match(html,/Área de risco/);
});
test('listas e vazios: busca sem resultado diferente de primeiro uso',()=>{
  assert.match(html,/Limpar busca/);assert.match(html,/Cadastrar o primeiro registro/);
  assert.match(html,/max-width:900px/);assert.match(html,/data-clear-search/);
});
test('abertura e sincronização travada têm saída clara',()=>{
  assert.match(html,/boot-skeleton/);assert.match(html,/Não consegui abrir agora/);
  assert.match(html,/Um registro não foi enviado/);assert.match(html,/Resolver agora/);
  assert.match(html,/Ficha \$\{reviewIndex\+1\} de/);
});
test('nova versão: aviso sem ativar sozinho e cache enxuto',()=>{
  assert.match(html,/Nova versão disponível/);assert.match(html,/SKIP_WAITING/);
  assert.match(sw,/addEventListener\('message'/);
  assert.doesNotMatch(sw.split("addEventListener('message'")[0],/skipWaiting/);
  assert.doesNotMatch(sw,/caboclinho\.png|azulao\.png|icon-ninho-512/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'public/versao-canto-ninho.json'),'utf8')).versao,'v105-testes-layouts');
});
test('símbolo oficial idêntico e logout continua em /entrar',()=>{
  const icon=fs.readFileSync(path.join(root,'public/icon-ninho-192.png'));
  const base=path.join(root,'..','..','v105-testes','integrado','public','icon-ninho-192.png');
  if(fs.existsSync(base)){
    const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
    assert.equal(hash(icon),hash(fs.readFileSync(base)));
  }
  assert.doesNotMatch(html,/pena\.png|feather/i);
  assert.match(html,/location\.replace\('\/entrar'\)|location\.href='\/entrar'|location\.assign\('\/entrar'\)|\/entrar/);
});
test('acessibilidade: foco, toque e movimento reduzido',()=>{
  assert.match(html,/prefers-reduced-motion/);
  assert.match(html,/min-height:44px/);
  assert.match(html,/:focus-visible/);
});
