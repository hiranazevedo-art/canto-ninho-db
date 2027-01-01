const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8');
const source=html.slice(html.indexOf('const essentialBirdMainFields='),html.indexOf('const openBeforeExpansion=openForm;'));
function harness(mode='essential'){
 const document={createElement:tag=>({tagName:tag.toUpperCase()})};
 return vm.runInNewContext(source+';({essentialBirdFieldGroups,preserveEssentialBirdSelect,revealEssentialBirdInvalid,simplifyEssentialBirdForm})',{document,usageMode:()=>mode});
}
function field(...names){
 return {names,querySelector(s){return names.includes(s.slice(7,-2))?{}:null},matches(){return false}};
}
function block(selector,...names){return Object.assign(field(...names),{matches:s=>s===selector})}
test('campos principais, origem, pagamento e gaiola são agrupados mantendo os elementos originais',()=>{
 const name=field('name'),scientific=field('scientific'),helper=block('p.helper'),ring=field('ring'),sex=field('sex'),father=field('father'),mother=field('mother'),status=field('status'),condition=field('condition'),cage=field('birdCage'),birth=field('birthDate'),diameter=field('ringDiameter'),mutation=block('.bird-mutations'),buy=block('.bird-acquisition','acquisitionValue','acquisitionDate'),pay=block('.bird-acquisition','expenseStatus','expensePaidDate');
 const elements=[name,scientific,helper,ring,sex,father,mother,status,condition,cage,birth,diameter,mutation,buy,pay];
 const g=harness().essentialBirdFieldGroups(elements);
 assert.deepEqual(Array.from(g.main),[name,scientific,helper,ring,sex,status,condition]);
 assert.deepEqual(Array.from(g.origin),[father,mother,birth,diameter,mutation]);
 assert.deepEqual(Array.from(g.acquisition),[buy,pay]);
 assert.deepEqual(Array.from(g.cage),[cage]);
 assert.equal(new Set(Object.values(g).flat()).size,elements.length);
});
test('identificação de filhotes transferidos continua visível e não vira campo editável',()=>{
 const locked=block('.born-bird-identity'),name=field('name');
 const g=harness().essentialBirdFieldGroups([name,locked]);
 assert.deepEqual(Array.from(g.main),[name,locked]);assert.equal(g.origin.length,0);
});
function select(value,values){return {value,options:values.map(value=>({value,textContent:value})),append(option){this.options.push(option)}}}
test('novo registro requer escolha explícita de situação, em vez de assumir regularidade',()=>{
 const field=select('REGULAR',['','REGULAR','PENDENTE']);
 harness().preserveEssentialBirdSelect(field,undefined,true);
 assert.equal(field.value,'');assert.equal(field.options[0].textContent,'Selecione a situação');
});
test('edição preserva situação e condição existentes, inclusive valores legados',()=>{
 const h=harness(),status=select('REGULAR',['','REGULAR','PENDENTE']),condition=select('NORMAL',['','NORMAL']);
 h.preserveEssentialBirdSelect(status,'OUTRO STATUS',true);h.preserveEssentialBirdSelect(condition,'QUARENTENA',false);
 assert.equal(status.value,'OUTRO STATUS');assert.equal(status.options.at(-1).textContent,'OUTRO STATUS');
 assert.equal(condition.value,'QUARENTENA');assert.equal(condition.options.at(-1).value,'QUARENTENA');
 h.preserveEssentialBirdSelect(status,'PENDENTE',true);assert.equal(status.value,'PENDENTE');assert.equal(status.options.length,4);
});
test('condição original não muda no cadastro novo',()=>{
 const f=select('NORMAL',['','NORMAL','QUARENTENA']);harness().preserveEssentialBirdSelect(f,undefined,false);assert.equal(f.value,'NORMAL');
});
test('validação nativa expande seções fechadas que contêm campos inválidos',()=>{
 const form={},outer={tagName:'DETAILS',open:false,parentElement:form},inner={tagName:'DETAILS',open:false,parentElement:outer},input={tagName:'INPUT',parentElement:inner},other={tagName:'DETAILS',open:false};
 harness().revealEssentialBirdInvalid(input,form);assert.equal(outer.open,true);assert.equal(inner.open,true);assert.equal(other.open,false);
});
test('Modo Criador e formulários de outros módulos não sofrem nenhuma alteração',()=>{
 const form={dataset:{type:'birds'},querySelector(){throw Error('não deveria acessar DOM')}};
 harness('creator').simplifyEssentialBirdForm(form,null);
 assert.deepEqual(form.dataset,{type:'birds'});
 const task={dataset:{type:'tasks'},querySelector(){throw Error('não deveria acessar DOM')}};
 harness().simplifyEssentialBirdForm(task,null);assert.deepEqual(task.dataset,{type:'tasks'});
});
test('layout Essencial é aplicado após os campos adicionais, e impede apenas nele o assistente móvel',()=>{
 assert.match(html,/form\.dataset\.essentialBirdForm='1';form\.dataset\.steps='essential'/);
 assert.match(html,/setupBirdMutations\(form,record\);\s*simplifyEssentialBirdForm\(form,record\)/);
 assert.match(html,/if\(type==='birds'\)setupBirdCageField\(form,record\)/);
 const mobile=fs.readFileSync(path.join(__dirname,'../public/cadastro-ave-mobile.js'),'utf8');
 assert.match(mobile,/if\(!f\|\|f\.dataset\.steps\|\|/);
 assert.match(html,/logo\.src='\.\/icon-ninho-192\.png'/);
 const css=fs.readFileSync(path.join(__dirname,'../public/canto-ninho.css'),'utf8');
 assert.match(css,/\.essential-bird-grid\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
 assert.match(css,/@media\(max-width:600px\)\{\s*\.essential-bird-dialog[\s\S]*?\.essential-bird-complement-fields\{grid-template-columns:minmax\(0,1fr\)/);
});
