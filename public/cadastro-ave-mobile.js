/* Cadastro de nova ave em 3 etapas no celular. Só muda o que aparece: campos e gravação são os mesmos. */
new MutationObserver(()=>{
 const f=document.getElementById('recordForm');
 if(!f||f.dataset.steps||!matchMedia('(max-width:600px)').matches||!f.elements.scientific||!f.elements.condition||!/Novo registro: ave/i.test(f.parentElement?.parentElement?.textContent||''))return;
 f.dataset.steps='1';
 const titles=['Identificação','Origem e pais','Situação e manejo'],grid=f.querySelector('.form-grid'),foot=f.querySelector('.modal-foot');
 const save=foot.querySelector('button[type="submit"]');
 const second=['father','mother','birthDate','ringType','ringDiameter'],third=['status','condition','birdCage','acquisitionValue','expenseStatus'];
 let last=0;
 const stepOf=[...grid.children].map(el=>{const has=n=>n.some(x=>el.querySelector('[name="'+x+'"]'));return last=has(third)?2:has(second)?1:el.querySelector('[name]')?0:last;});
 const head=document.createElement('p');head.setAttribute('role','status');head.style.fontWeight='700';grid.before(head);
 const make=t=>{const b=document.createElement('button');b.type='button';b.className='btn secondary';b.textContent=t;return b;};
 const back=make('Voltar'),next=make('Continuar');next.classList.remove('secondary');foot.prepend(back);foot.insertBefore(next,save);foot.style.flexWrap='wrap';
 let step=0;
 const show=n=>{
  step=n;
  [...grid.children].forEach((el,i)=>el.classList.toggle('step-off',stepOf[i]!==n));
  head.textContent='Passo '+(n+1)+' de 3 · '+titles[n];
  back.style.display=n?'':'none';
  next.style.display=n<2?'':'none';
  save.style.display=n===2?'':'none';
  save.disabled=n!==2;
 };
 const fieldAt=n=>[...grid.children].filter((_,i)=>stepOf[i]===n);
 const changeStep=n=>{show(n);fieldAt(n).map(el=>el.querySelector('input:not([type=hidden]),select,textarea,button')).find(el=>el&&!el.disabled)?.focus();};
 back.onclick=()=>changeStep(step-1);next.onclick=()=>{
  const invalid=fieldAt(step).map(el=>el.querySelector(':invalid')).find(Boolean);
  if(invalid){invalid.focus();invalid.reportValidity();return;}
  changeStep(step+1);
 };
 // Ao salvar com campo obrigatório em outra etapa, abre a etapa do primeiro campo pendente.
 f.addEventListener('invalid',()=>{const bad=[...grid.children].findIndex(el=>el.querySelector(':invalid'));if(bad>=0&&stepOf[bad]!==step){show(stepOf[bad]);setTimeout(()=>f.reportValidity());}},true);
 show(0);
}).observe(document.body,{childList:true,subtree:true});
