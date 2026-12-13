/* Canto & Ninho: gravação e análise acústica. Os dados ficam só neste aparelho (IndexedDB próprio). */
(()=>{
const SR=22050,N=1024,HOP=256,METHOD='acustico-v1 (não validado)';
const mean=a=>a.reduce((s,x)=>s+x,0)/(a.length||1);
function spectrum(x,start){
 const re=new Float64Array(N),im=new Float64Array(N);
 for(let i=0;i<N;i++)re[i]=(x[start+i]||0)*(.5-.5*Math.cos(2*Math.PI*i/(N-1)));
 for(let i=1,j=0;i<N;i++){let b=N>>1;for(;j&b;b>>=1)j^=b;j^=b;if(i<j)[re[i],re[j]]=[re[j],re[i]];}
 for(let L=2;L<=N;L*=2)for(let i=0;i<N;i+=L)for(let k=0;k<L/2;k++){
  const a=-2*Math.PI*k/L,c=Math.cos(a),s=Math.sin(a),p=i+k,q=p+L/2,r=re[q]*c-im[q]*s,m=re[q]*s+im[q]*c;
  re[q]=re[p]-r;im[q]=im[p]-m;re[p]+=r;im[p]+=m;}
 return Float64Array.from({length:N/2},(_,i)=>Math.hypot(re[i],im[i]));
}
function analyze(x){
 const spec=[],raw=[];
 for(let s=0;s+N<=x.length;s+=HOP){const f=spectrum(x,s);f.fill(0,0,28);/* corta < 600 Hz */spec.push(f);
  raw.push(Math.sqrt(f.reduce((t,v)=>t+v*v,0))/N);}
 const sorted=[...raw].sort((a,b)=>a-b),noise=sorted[Math.floor(sorted.length*.1)]||0,top=sorted[Math.floor(sorted.length*.98)]||0;
 const thr=Math.max(noise*3,top*.12),runs=[];
 raw.forEach((v,i)=>{if(v<=thr)return;const r=runs.at(-1);if(r&&i-r[1]<=3)r[1]=i;else runs.push([i,i]);});
 const sec=i=>i*HOP/SR;
 const elements=runs.filter(([a,b])=>b-a>=2).map(([a,b])=>{
  const shape=[],total=new Float64Array(N/2);
  for(let t=0;t<8;t++){const f=spec[Math.round(a+(b-a)*t/7)];f.forEach((v,i)=>total[i]+=v);
   const bands=Array.from({length:32},(_,k)=>Math.log1p(mean(f.slice(28+k*12,40+k*12))));
   const m=mean(bands);shape.push(...bands.map(v=>v-m));}
  const norm=Math.hypot(...shape)||1;
  return {start:sec(a),duration:sec(b-a+1),freq:Math.round(total.indexOf(Math.max(...total))*SR/N),shape:shape.map(v=>v/norm)};
 });
 const peak=x.reduce((m,v)=>Math.max(m,Math.abs(v)),0),clip=x.filter(v=>Math.abs(v)>.99).length/(x.length||1);
 const snr=20*Math.log10((top+1e-9)/(noise+1e-9)),problems=[];
 if(x.length/SR<1)problems.push('duração menor que 1 s');
 if(peak<.03)problems.push('volume muito baixo');
 if(clip>.005)problems.push('distorção (saturação)');
 if(snr<12)problems.push('muito ruído ou som contínuo');
 if(!elements.length)problems.push('nenhuma vocalização detectada');
 const gaps=elements.slice(1).map((e,i)=>Math.max(0,e.start-elements[i].start-elements[i].duration));
 const g=mean(gaps),cv=gaps.length>1&&g?Math.sqrt(mean(gaps.map(v=>(v-g)**2)))/g:null;
 return {duration:x.length/SR,snr,peak,clip,problems,elements,gaps,cv,spec};
}
const similarity=(a,b)=>Math.max(0,a.shape.reduce((s,v,i)=>s+v*b.shape[i],0))*Math.sqrt(Math.min(a.duration,b.duration)/Math.max(a.duration,b.duration));
function compare(rec,ref,extras=[]){
 const pairs=[];ref.elements.forEach((r,i)=>rec.elements.forEach((e,j)=>pairs.push({i,j,s:similarity(r,e)})));
 const found=new Map(),used=new Set();
 pairs.sort((a,b)=>b.s-a.s).forEach(p=>{if(p.s>=.75&&!found.has(p.i)&&!used.has(p.j)){found.set(p.i,p);used.add(p.j);}});
 const order=[...found.values()].sort((a,b)=>a.i-b.i).map(p=>p.j),len=order.map(()=>1);
 order.forEach((v,i)=>order.slice(0,i).forEach((w,k)=>{if(w<v)len[i]=Math.max(len[i],len[k]+1);}));
 const items=ref.elements.map((r,i)=>({n:i+1,start:r.start,freq:r.freq,found:found.has(i),
  similarity:Math.max(0,...pairs.filter(p=>p.i===i).map(p=>p.s))}));
 const extra=rec.elements.filter((_,j)=>!used.has(j));
 const known=extra.filter(e=>extras.some(x=>x.elements.some(r=>similarity(r,e)>=.75))).length;
 const bad=rec.problems.length||ref.problems.length;
 const result=bad||!items.length?'INCONCLUSIVO':items.every(x=>x.found)?'COMPLETO':items.some(x=>!x.found&&x.similarity<.5)?'PARCIAL':'INCONCLUSIVO';
 return {result,confidence:result==='INCONCLUSIVO'?'insuficiente':'baixa (método não validado)',items,extra:extra.length,known,
  completeness:items.length?found.size/items.length:0,sequence:found.size?Math.max(...len)/found.size:0,
  acoustic:mean([...found.values()].map(p=>p.s)),clarity:rec.snr,regularity:rec.cv};
}
if(typeof module!=='undefined'){module.exports={analyze,compare};return;}

let dbp,activeAccount;
const open=()=>{const name='canto_audio_'+(activeAccount||'owner');if(dbp?.name!==name){
 const p=new Promise((ok,no)=>{const r=indexedDB.open(name,1);r.onupgradeneeded=()=>r.result.createObjectStore('items',{keyPath:'id'});r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});dbp={name,p};}return dbp.p;};
const tx=async(mode,fn)=>{const d=await open();return new Promise((ok,no)=>{const t=d.transaction('items',mode),r=fn(t.objectStore('items'));t.oncomplete=()=>ok(r.result);t.onerror=t.onabort=()=>no(t.error||Error('Falha ao salvar'));});};
const all=()=>tx('readonly',s=>s.getAll()),put=v=>tx('readwrite',s=>s.put(v));
async function realType(blob){
 const t=String.fromCharCode(...new Uint8Array(await blob.slice(0,12).arrayBuffer()));
 return t.startsWith('OggS')?'conteúdo OGG/Opus, comum em áudio do WhatsApp':t.slice(4,8)==='ftyp'?'conteúdo M4A/MP4':t.startsWith('#!AMR')?'conteúdo AMR':t.startsWith('RIFF')?'conteúdo WAV':t.startsWith('ID3')||t.charCodeAt(0)===255?'parece MP3, talvez incompleto ou danificado':'formato não reconhecido';
}
async function decode(blob){
 const c=new OfflineAudioContext(1,1,SR),bytes=new Uint8Array(await blob.arrayBuffer());
 // Segunda tentativa: pula etiquetas/lixo antes do primeiro quadro MP3 (capa e metadados ID3).
 let skip=0;if(String.fromCharCode(...bytes.slice(0,3))==='ID3')skip=10+bytes.slice(6,10).reduce((n,v)=>n*128+v,0);
 while(skip<bytes.length-1&&!(bytes[skip]===255&&(bytes[skip+1]&224)===224))skip++;
 let b;try{b=await c.decodeAudioData(bytes.slice().buffer);}catch(e){
  try{b=await c.decodeAudioData(bytes.slice(skip).buffer);}catch{const err=Error('o navegador não decodificou este arquivo ('+await realType(blob)+')');err.decode=true;throw err;}}
 if(b.duration>120)throw Error('Use um áudio de até 2 minutos.');
 const x=new Float32Array(b.length);for(let ch=0;ch<b.numberOfChannels;ch++)b.getChannelData(ch).forEach((v,i)=>x[i]+=v/b.numberOfChannels);
 return {x,channels:b.numberOfChannels};
}
function draw(root,x,a){
 const [w,s]=['canvas','canvas'].map(t=>{const c=document.createElement(t);c.width=600;c.height=90;c.style.width='100%';root.append(c);return c.getContext('2d');});
 const step=Math.max(1,Math.floor(x.length/600));w.fillStyle='#365c45';
 for(let i=0;i<600;i++){let m=0;for(let j=i*step;j<(i+1)*step;j++)m=Math.max(m,Math.abs(x[j]||0));w.fillRect(i,45-m*45,1,m*90+1);}
 const max=a.spec.reduce((m,f)=>f.reduce((n,v)=>Math.max(n,v),m),1e-9);
 for(let i=0;i<600;i++){const f=a.spec[Math.floor(i*a.spec.length/600)];if(!f)continue;
  for(let y=0;y<90;y++){const v=Math.max(0,1+Math.log10(f[Math.floor((89-y)*N/2/90)]/max+1e-9)/3);s.fillStyle=`rgba(54,92,69,${v})`;s.fillRect(i,y,1,1);}}
}

async function openPanel(bird,app){
 const {modal,esc,birdName,birdSpeciesLabel}=app;activeAccount=app.account;
 const key=String(birdSpeciesLabel(bird)||bird.scientific||'').trim().toLowerCase();
 modal('Gravações e análise de canto',`<div id="ca"><p><strong>${esc(birdName(bird))}</strong> · ${esc([birdSpeciesLabel(bird),bird.ring].filter(Boolean).join(' · '))}</p>
 <p class="helper">Áudios e avaliações ficam <strong>só neste aparelho</strong>: não vão para a nuvem nem para o backup JSON. Baixe o que for importante.</p>
 <label>Descrição<input data-desc maxlength="80"></label><div class="actions"><button type="button" class="btn" data-rec>Gravar canto</button><button type="button" class="btn secondary" data-pause hidden>Pausar</button><label class="btn secondary">Importar áudio<input type="file" accept="audio/*" data-file hidden></label></div>
 <p role="status" data-msg></p><div data-list></div><div data-out></div></div>`);
 const root=document.getElementById('ca'),q=s=>root.querySelector(s),say=t=>q('[data-msg]').textContent=t;
 let recorder;const urls=[];
 const player=blob=>{const u=URL.createObjectURL(blob);urls.push(u);return `<audio controls src="${u}" style="width:100%"></audio><a href="${u}" download="canto.${(blob.type.split(/[/;]/)[1]||'audio')}">Baixar</a>`;};
 async function add(blob){
  try{say('Processando…');let x=null,channels=null,warn='';
   try{({x,channels}=await decode(blob));}catch(e){if(!e.decode)throw e;warn=' O arquivo original foi guardado, mas não pode ser analisado: '+e.message+'. Converta para WAV e importe de novo.';}
   await put({id:crypto.randomUUID(),kind:'rec',birdId:bird.id,at:new Date().toISOString(),desc:q('[data-desc]')?.value||'',duration:x?x.length/SR:null,type:blob.type,size:blob.size,channels,blob,evaluations:[]});
   say('Gravação salva.'+warn);await list();
  }catch(e){say('Não foi possível salvar: '+(e.message||'formato de áudio não suportado'));}
 }
 async function list(){
  const items=await all();urls.splice(0).forEach(URL.revokeObjectURL);
  const recs=items.filter(i=>i.kind==='rec'&&i.birdId===bird.id).sort((a,b)=>b.at.localeCompare(a.at));
  const refs=items.filter(i=>i.kind==='ref'&&i.species===key);
  const when=d=>new Date(d).toLocaleString('pt-BR');
  q('[data-list]').innerHTML=`<h4>Referências da espécie</h4>${key?'':'<p>Informe a espécie da ave para usar referências.</p>'}${refs.map(r=>`<div><strong>${r.main?'★ Principal':'Complementar'}: ${esc(r.desc||'sem nome')}</strong> · perfil ${esc(r.profile)} · ${esc(r.by)} · ${when(r.at)}${r.active?'':' (desativada)'}${player(r.blob)}<label><input type="checkbox" data-use="${r.id}" ${r.active?'checked':'disabled'}> Usar na análise</label> <button type="button" class="btn secondary" data-toggle="${r.id}">${r.active?'Desativar':'Ativar'}</button></div>`).join('')}
  <h4>Minhas gravações e avaliações</h4>${recs.map(r=>`<div><strong>${when(r.at)}</strong> · ${r.duration==null?'sem análise':r.duration.toFixed(1)+' s'} ${esc(r.desc)}${r.deleted?' (áudio excluído)':player(r.blob)+`<div class="actions">${r.duration==null?'':`<button type="button" class="btn" data-run="${r.id}">Analisar</button><button type="button" class="btn secondary" data-ref="${r.id}">Usar como referência</button>`}<button type="button" class="btn secondary" data-del="${r.id}">Excluir</button></div>`}
  <ul>${r.evaluations.map(v=>`<li>${when(v.at)}: automático <strong>${v.auto.result}</strong> (${Math.round(v.auto.completeness*100)}% dos elementos) · manual <strong>${v.manual}</strong> por ${esc(v.by)} · ref. ${esc(v.refName)} ${esc(v.notes)}</li>`).join('')}</ul></div>`).join('')||'<p>Nenhuma gravação.</p>'}`;
 }
 async function run(rec){
  const items=await all(),chosen=[...root.querySelectorAll('[data-use]:checked')].map(c=>items.find(i=>i.id===c.dataset.use));
  const mains=chosen.filter(r=>r.main);
  if(mains.length!==1)return say('Marque exatamente uma referência principal (e, se quiser, complementares).');
  say('Analisando…');const main=mains[0],extras=chosen.filter(r=>!r.main);
  const [a,b,...c]=await Promise.all([rec,main,...extras].map(async i=>{const {x}=await decode(i.blob);return {x,...analyze(x)};}));
  const auto=compare(a,b,c),pct=v=>Math.round(v*100)+'%',out=q('[data-out]');
  out.innerHTML=`<h4>Relatório: ${esc(birdName(bird))} · anilha ${esc(bird.ring||'não informada')}</h4><p>${new Date(rec.at).toLocaleString('pt-BR')} · ${a.duration.toFixed(1)} s · principal: ${esc(main.desc)} · complementares: ${esc(extras.map(r=>r.desc).join(', ')||'nenhuma')}</p>
  <p>Resultado automático: <strong>${auto.result}</strong> · confiança ${auto.confidence}${a.problems.length?' · gravação: '+a.problems.join(', '):''}${b.problems.length?' · referência: '+b.problems.join(', '):''}</p>
  <ul><li>Completude: ${pct(auto.completeness)}</li><li>Sequência: ${pct(auto.sequence)}</li><li>Correspondência acústica: ${pct(auto.acoustic)}</li><li>Clareza (sinal/ruído): ${auto.clarity.toFixed(0)} dB</li><li>Regularidade (variação das pausas; menor é mais regular): ${auto.regularity==null?'sem dados':pct(auto.regularity)}</li><li>${a.elements.length} sons detectados; ${auto.extra} adicionais, ${auto.known} deles presentes nas complementares</li></ul>
  <p class="helper">Compara sons, não mede qualidade biológica ou genética. Cada elemento é um som separado por silêncio; a referência principal define os obrigatórios.</p>
  <p>Confirme ou corrija cada elemento:</p>${auto.items.map(i=>`<label><input type="checkbox" data-el ${i.found?'checked':''}> ${i.n}: ${i.start.toFixed(2)} s, ${i.freq} Hz, ${i.found?'identificado':'não identificado'} (${pct(i.similarity)})</label><br>`).join('')}
  <label>Classificação manual<select data-class><option>INCONCLUSIVO</option><option>COMPLETO</option><option>PARCIAL</option></select></label><label>Avaliador<input data-by></label><label>Observações<textarea data-notes></textarea></label><button type="button" class="btn" data-save>Salvar avaliação</button><div data-viz></div>`;
  for(const [t,d] of [['Gravação',a],['Referência principal',b]]){q('[data-viz]').append(t+' (onda e espectrograma)');draw(q('[data-viz]'),d.x,d);}
  q('[data-save]').onclick=async()=>{
   const by=q('[data-by]').value.trim();if(!by)return say('Informe o nome do avaliador.');
   rec.evaluations.push({at:new Date().toISOString(),by,method:METHOD,refId:main.id,refName:main.desc,extraIds:extras.map(r=>r.id),auto,manualElements:[...out.querySelectorAll('[data-el]')].map(c=>c.checked),manual:q('[data-class]').value,notes:q('[data-notes]').value});
   try{await put(rec);out.innerHTML='';say('Avaliação salva.');await list();}catch(e){rec.evaluations.pop();say(e.message);}
  };say('');
 }
 root.addEventListener('click',async e=>{
  const b=e.target.closest('button');if(!b)return;const d=b.dataset;
  try{
   if('pause' in d){const p=recorder.state==='paused';p?recorder.resume():recorder.pause();b.textContent=p?'Pausar':'Continuar';return;}
   if('rec' in d){
    if(recorder?.state&&recorder.state!=='inactive')return recorder.stop();
    b.disabled=true;const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}}).finally(()=>b.disabled=false);
    const stop=()=>stream.getTracks().forEach(t=>t.stop());if(!root.isConnected)return stop();
    const chunks=[];recorder=new MediaRecorder(stream);let ms=0;
    const timer=setInterval(()=>{if(recorder.state==='recording'){ms+=250;say('Gravando: '+(ms/1000).toFixed(0)+' s');}if((!root.isConnected||ms>=120000)&&recorder.state!=='inactive')recorder.stop();},250);
    recorder.ondataavailable=v=>chunks.push(v.data);
    recorder.onstop=()=>{clearInterval(timer);stop();b.textContent='Gravar canto';q('[data-pause]').hidden=true;add(new Blob(chunks,{type:recorder.mimeType}));};
    recorder.start();b.textContent='Finalizar';q('[data-pause]').hidden=false;return;
   }
   const items=await all(),item=items.find(i=>i.id===(d.run||d.del||d.ref||d.toggle));if(!item)return;
   if(d.run)await run(item);
   if(d.del&&confirm('Excluir este áudio? As avaliações serão mantidas.')){delete item.blob;item.deleted=true;await put(item);await list();}
   if(d.toggle){item.active=!item.active;if(item.active&&item.main&&items.some(i=>i.active&&i.main&&i.species===key&&i.profile===item.profile))item.main=false;await put(item);await list();}
   if(d.ref){
    if(!key)return say('Informe a espécie da ave.');
    const desc=prompt('Nome da referência:',item.desc);if(!desc)return;
    const profile=prompt('Perfil de canto:','padrão');if(!profile)return;
    const by=prompt('Responsável pelo cadastro:');if(!by)return;
    const main=confirm('Definir como PRINCIPAL deste perfil? (Cancelar = complementar)');
    if(main)for(const o of items.filter(i=>i.kind==='ref'&&i.main&&i.species===key&&i.profile===profile))await put({...o,main:false});
    await put({id:crypto.randomUUID(),kind:'ref',species:key,profile,desc,by,main,active:true,at:new Date().toISOString(),blob:item.blob});await list();
   }
  }catch(err){say(err.name==='NotAllowedError'?'Microfone bloqueado. Libere a permissão no navegador ou importe um arquivo.':'Erro: '+err.message);}
 });
 q('[data-file]').onchange=e=>{const f=e.target.files[0];if(f)add(f);e.target.value='';};
 list().catch(e=>say('Armazenamento indisponível: '+e.message));
}
globalThis.cantoAudio={open:openPanel};
})();
