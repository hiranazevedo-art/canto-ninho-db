const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const pub=path.join(__dirname,'../public');
const presentation=fs.readFileSync(path.join(pub,'apresentacao/index.html'),'utf8');
const html=fs.readFileSync(path.join(pub,'index.html'),'utf8');
const css=fs.readFileSync(path.join(pub,'canto-ninho.css'),'utf8');
const sw=fs.readFileSync(path.join(pub,'sw.js'),'utf8');
const source=html.slice(html.indexOf('function cloudDesktopEntryMarkup('),html.indexOf('function cloudShow(mode='));
const esc=text=>String(text??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function login(publicSignup=true){
 return vm.runInNewContext(source+';({cloudDesktopEntryMarkup,cloudEntryMarkup})',{esc,emailFeatures:{publicSignup}});
}
test('apresentação divulga os dois modos e apenas recursos existentes, sem documentação/biblioteca',()=>{
 assert.match(presentation,/Cuide das suas aves\. <span>Entenda sua criação\.<\/span>/);
 assert.match(presentation,/<h3>Modo Essencial<\/h3>/);assert.match(presentation,/<h3>Modo Criador<\/h3>/);
 assert.match(presentation,/sem perder seus registros/);assert.match(presentation,/O que você pode acompanhar/);
 assert.doesNotMatch(presentation,/Documentação e biblioteca|documentos do seu criadouro|materiais de consulta/i);
 assert.match(presentation,/Inteligência financeira avançada e reprodutiva/);
 assert.match(presentation,/Resumo semanal, quando habilitado/);
 assert.match(presentation,/Exemplo ilustrativo no Modo Criador/);
});
test('CTAs preservam as rotas de login e cadastro, navegação por âncora e logo oficial',()=>{
 assert.match(presentation,/href="\/entrar"/);
 assert.ok((presentation.match(/href="\/entrar\?cadastro=1"/g)||[]).length>=3);
 assert.match(presentation,/href="https:\/\/www\.instagram\.com\/cantoeninho\.app" target="_blank" rel="noopener noreferrer"/);
 assert.match(presentation,/href="https:\/\/facebook\.com\/61598022582169\?locale=pt_BR" target="_blank" rel="noopener noreferrer"/);
 assert.match(presentation,/href="#modos"/);assert.match(presentation,/id="modos"/);
 assert.match(presentation,/href="#conteudo"/);assert.match(presentation,/id="conteudo"/);
 assert.match(presentation,/src="\/icon-ninho-192\.png"/);
 assert.match(presentation,/src="\/images\/curio-apresentacao\.jpg"/);
 assert.match(presentation,/Marcelo Schmidt Roberti/);assert.match(presentation,/https:\/\/creativecommons\.org\/licenses\/by\/4\.0\//);
 assert.equal(fs.existsSync(path.join(pub,'icon-ninho-192.png')),true);
 assert.equal(fs.existsSync(path.join(pub,'images/curio-apresentacao.jpg')),true);
});
test('exemplos de notificação são claramente ilustrativos e não são controles de ação reais',()=>{
 assert.match(presentation,/Exemplo ilustrativo/);
 assert.match(presentation,/Bom dia, Fernando! Hora de trocar a água do Foguinho\./);
 assert.match(presentation,/<span class="lembrete-acao">Feito<\/span>/);
 assert.match(presentation,/Lembrar depois/);
 assert.doesNotMatch(presentation,/<form\b|<script\b|<button\b/);
 assert.match(presentation,/após ativar os lembretes/);
});
test('desktop e mobile preservam os mecanismos de login, recuperação, convite e cadastro',()=>{
 const f=login();
 for(const markup of [f.cloudDesktopEntryMarkup('<script>'),f.cloudEntryMarkup('<script>',false),f.cloudEntryMarkup('<script>',true)]){
  assert.match(markup,/src="\.\/icon-ninho-192\.png"/);
  assert.match(markup,/Cuidado e gestão de aves/);assert.match(markup,/Entenda sua criação/);
  for(const id of ['cloudForm','cloudLogin','cloudPassword','cloudForgot','cloudShowPassword','cloudError','cloudFreeSignup'])assert.match(markup,new RegExp('id="'+id+'"'));
  assert.match(markup,/name="login"/);assert.match(markup,/name="password" type="password"/);assert.match(markup,/autocomplete="current-password"/);
  assert.match(markup,/type="submit">Entrar/);assert.match(markup,/href="\/apresentacao\/"/);
  assert.match(markup,/&lt;script&gt;/);assert.doesNotMatch(markup,/<script>/);
 }
 assert.match(f.cloudDesktopEntryMarkup(''),/id="cloudRedeemInvite"/);
 assert.match(f.cloudDesktopEntryMarkup(''),/id="cloudSwitch"/);
 assert.match(f.cloudEntryMarkup('',false),/type="email" required/);
 assert.match(f.cloudEntryMarkup('',false),/id="cloudSpecialAccess"/);
 assert.match(f.cloudEntryMarkup('',true),/id="cloudEmailAccess"/);
 assert.doesNotMatch(login(false).cloudDesktopEntryMarkup(''),/id="cloudFreeSignup"/);
});
test('metadados, cache e CSS: apresentação atualiza compartilhamento e mantém responsividade',()=>{
 assert.match(presentation,/rel="canonical" href="https:\/\/cantoeninho\.com\.br\/apresentacao\/"/);
 assert.match(presentation,/property="og:image" content="https:\/\/cantoeninho\.com\.br\/icon-ninho-512\.png"/);
 assert.match(presentation,/@media\(max-width:600px\)/);
 assert.match(presentation,/\.modos\{grid-template-columns:minmax\(0,1fr\)/);
 assert.match(presentation,/prefers-reduced-motion/);
 assert.match(css,/\.access-entry-brand \.access-entry-slogan/);
 assert.match(css,/\.access-entry-brand \.access-entry-modes\{display:none\}/);
 assert.match(sw,/canto-ninho-v166-apresentacao-e-login/);
 assert.match(sw,/\.\/apresentacao\//);assert.match(sw,/\.\/images\/curio-apresentacao\.jpg/);
 assert.match(sw,/canto-ninho\.css\?v=166/);
 assert.match(html,/canto-ninho\.css\?v=166/);
 assert.match(html,/· v166<\/small>/);
});
