/* Canto & Ninho: gravação e análise acústica. Os dados ficam só neste aparelho (IndexedDB próprio). */
(()=>{
const SR=22050,N=1024,HOP=256,METHOD='acustico-v1 (não validado)';
const VERDICT={COMPLETO:'✅ Cantando de acordo com a referência',PARCIAL:'❌ Não está de acordo com a referência',INCONCLUSIVO:'⚠️ Não foi possível avaliar esta gravação'};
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
 for(let s=0;s+N<=x.length;s+=HOP){const f=spectrum(x,s);f.fill(0,0,56);/* corta < 1200 Hz */spec.push(f);
  raw.push(Math.sqrt(f.reduce((t,v)=>t+v*v,0))/N);}
 // Redução de ruído: estima o fundo de cada frequência e o subtrai.
 const floor=Array.from({length:N/2},(_,k)=>{const v=spec.map(f=>f[k]).sort((a,b)=>a-b);return v[Math.floor(v.length*.2)]||0;});
 const before=[...raw].sort((a,b)=>a-b);
 spec.forEach((f,i)=>{f.forEach((v,k)=>f[k]=Math.max(0,v-2*floor[k]));raw[i]=Math.sqrt(f.reduce((t,v)=>t+v*v,0))/N;});
 const sorted=[...raw].sort((a,b)=>a-b),noise=sorted[Math.floor(sorted.length*.1)]||0,top=sorted[Math.floor(sorted.length*.98)]||0;
 const thr=Math.max(noise*3,top*.12),runs=[];
 raw.forEach((v,i)=>{if(v<=thr)return;const r=runs.at(-1);if(r&&i-r[1]<=3)r[1]=i;else runs.push([i,i]);});
 const sec=i=>i*HOP/SR;
 const elements=runs.filter(([a,b])=>b-a>=2).map(([a,b])=>{
  const shape=[],total=new Float64Array(N/2);
  for(let t=0;t<8;t++){const f=spec[Math.round(a+(b-a)*t/7)];f.forEach((v,i)=>total[i]+=v);
   const bands=Array.from({length:32},(_,k)=>mean(f.slice(56+k*12,68+k*12)));
   // Escala relativa ao pico: não depende do volume e ignora o que está 30 dB abaixo.
   const big=Math.max(...bands,1e-9);bands.forEach((v,k)=>bands[k]=Math.max(0,1+Math.log10(v/big+1e-9)/1.5));
   const m=mean(bands);shape.push(...bands.map(v=>v-m));}
  const norm=Math.hypot(...shape)||1;
  return {start:sec(a),duration:sec(b-a+1),freq:Math.round(total.indexOf(Math.max(...total))*SR/N),shape:shape.map(v=>v/norm)};
 });
 const peak=x.reduce((m,v)=>Math.max(m,Math.abs(v)),0),clip=x.filter(v=>Math.abs(v)>.99).length/(x.length||1);
 const snr=20*Math.log10((before[Math.floor(before.length*.98)]+1e-9)/(before[Math.floor(before.length*.1)]+1e-9)),problems=[];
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
 // Maior sequência de notas da referência que aparece na ordem certa, em qualquer ponto da gravação.
 let row=Array(rec.elements.length+1).fill(0);
 for(const r of ref.elements){const next=[0];rec.elements.forEach((e,j)=>next.push(Math.max(row[j+1],next[j],similarity(r,e)>=.75?row[j]+1:0)));row=next;}
 const ordered=row.at(-1);
 const items=ref.elements.map((r,i)=>({n:i+1,start:r.start,freq:r.freq,found:found.has(i),
  similarity:Math.max(0,...pairs.filter(p=>p.i===i).map(p=>p.s))}));
 const extra=rec.elements.filter((_,j)=>!used.has(j));
 const known=extra.filter(e=>extras.some(x=>x.elements.some(r=>similarity(r,e)>=.75))).length;
 const bad=rec.problems.length||ref.problems.length;
 const inOrder=ref.elements.length&&ordered===ref.elements.length;
 const result=bad||!items.length?'INCONCLUSIVO':items.every(x=>x.found)&&inOrder?'COMPLETO':'PARCIAL';
 return {result,confidence:result==='INCONCLUSIVO'?'insuficiente':'baixa (método não validado)',items,extra:extra.length,known,
  completeness:items.length?found.size/items.length:0,sequence:found.size?Math.min(1,ordered/found.size):0,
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
 <label>Descrição<input data-desc maxlength="80"></label><div class="actions"><button type="button" class="btn" data-rec>Gravar canto</button><button type="button" class="btn secondary" data-pause hidden>Pausar</button><label class="btn secondary">Importar áudio<input type="file" accept="audio/*" data-file hidden></label><button type="button" class="btn secondary" data-hist aria-pressed="false">Históricos</button></div>
 <p role="status" data-msg></p><div data-main><div data-out></div><div data-refs></div></div><div data-list hidden></div></div>`);
 const root=document.getElementById('ca'),q=s=>root.querySelector(s),say=t=>q('[data-msg]').textContent=t;
 let recorder,chosenMain,outUrl;const urls=[];
 const warn=t=>{view(false);say(t);q('[data-out]').innerHTML=`<p role="alert" style="border:2px solid #8a6414;background:#fbf2da;border-radius:12px;padding:14px">${esc(t)}</p>`;q('[data-out]').scrollIntoView({block:'center'});};
 const view=history=>{q('[data-list]').hidden=!history;q('[data-main]').hidden=history;q('[data-hist]').setAttribute('aria-pressed',history);q('[data-hist]').textContent=history?'← Voltar':'Históricos';};
 const player=blob=>{const u=URL.createObjectURL(blob);urls.push(u);return `<audio controls src="${u}" style="width:100%"></audio><a href="${u}" download="canto.${(blob.type.split(/[/;]/)[1]||'audio')}">Baixar</a>`;};
 async function add(blob){
  try{view(false);q('[data-out]').innerHTML='';say('Processando…');let x=null,channels=null,warn='';
   try{({x,channels}=await decode(blob));}catch(e){if(!e.decode)throw e;warn=' O arquivo original foi guardado, mas não pode ser analisado: '+e.message+'. Converta para WAV e importe de novo.';}
   const id=crypto.randomUUID();await put({id,kind:'rec',birdId:bird.id,at:new Date().toISOString(),desc:q('[data-desc]')?.value||'',duration:x?x.length/SR:null,type:blob.type,size:blob.size,channels,blob,evaluations:[]});
   say('Gravação salva.'+warn+' ');await list();
   if(x)q('[data-msg]').insertAdjacentHTML('beforeend',`<button type="button" class="btn" data-run="${id}">Analisar agora</button>`);
  }catch(e){say('Não foi possível salvar: '+(e.message||'formato de áudio não suportado'));}
 }
 async function list(){
  const items=await all();urls.splice(0).forEach(URL.revokeObjectURL);
  const recs=items.filter(i=>i.kind==='rec'&&i.birdId===bird.id&&!(i.deleted&&!i.evaluations.length)).sort((a,b)=>b.at.localeCompare(a.at));
  const refs=items.filter(i=>i.kind==='ref'&&i.species===key).sort((a,b)=>b.at.localeCompare(a.at));
  const mains=refs.filter(r=>r.main&&r.active);if(!mains.some(r=>r.id===chosenMain))chosenMain=mains[0]?.id;
  const when=d=>new Date(d).toLocaleString('pt-BR');
  q('[data-refs]').innerHTML=`<h4>Referências da espécie</h4>${key?'':'<p>Informe a espécie da ave para usar referências.</p>'}${refs.map(r=>`<div><strong>${r.main?'★ Principal':'Complementar'}: ${esc(r.desc||'sem nome')}</strong> · perfil ${esc(r.profile)} · ${esc(r.by)} · ${when(r.at)}${r.active?'':' (desativada)'}${player(r.blob)}<label><input type="${r.main?'radio':'checkbox'}" name="${r.main?'ca-main':'ca-extra'}" data-use="${r.id}" ${!r.active?'disabled':!r.main||r.id===chosenMain?'checked':''}> Usar na análise</label> <button type="button" class="btn secondary" data-toggle="${r.id}">${r.active?'Desativar':'Ativar'}</button> ${r.main?'':`<button type="button" class="btn" data-main-ref="${r.id}">Tornar principal</button>`} <button type="button" class="btn secondary" data-del-ref="${r.id}">Excluir</button></div>`).join('')}`;
  const evo=recs.flatMap(r=>r.evaluations).filter(v=>v.auto.items.length&&v.auto.result!=='INCONCLUSIVO').sort((a,b)=>a.at.localeCompare(b.at)).slice(-8);
  q('[data-list]').innerHTML=`${evo.length?`<h4>Evolução do canto</h4><div style="display:flex;gap:6px;align-items:flex-end;height:130px">${evo.map(v=>{const n=v.auto.items.filter(i=>i.found).length;return `<div style="flex:1;max-width:60px;text-align:center;font-size:12px">${n}/${v.auto.items.length}<div style="height:${Math.round(80*n/v.auto.items.length)+2}px;background:${v.auto.result==='COMPLETO'?'#2e6b45':'#9b3b2f'};border-radius:6px 6px 0 0"></div>${new Date(v.at).toLocaleDateString('pt-BR').slice(0,5)}</div>`;}).join('')}</div>`:''}
  <div class="actions"><button type="button" class="btn secondary" data-export>Salvar cópia dos áudios</button><label class="btn secondary">Restaurar cópia<input type="file" accept=".json,application/json" data-restore hidden></label></div><h4>Históricos (${recs.length})</h4>${recs.map(r=>`<details style="border:1px solid #d9cfbd;border-radius:10px;padding:10px;margin:8px 0"><summary><strong>${when(r.at)}</strong> ${r.evaluations.length?VERDICT[r.evaluations.at(-1).auto.result].split(' ')[0]:''} · ${r.duration==null?'sem análise':r.duration.toFixed(1)+' s'} ${esc(r.desc)}</summary>${r.deleted?' (áudio excluído)':player(r.blob)+`<div class="actions">${r.duration==null?'':`<button type="button" class="btn" data-run="${r.id}">Analisar</button><button type="button" class="btn secondary" data-ref="${r.id}">Usar como referência</button>`}<button type="button" class="btn secondary" data-del="${r.id}">Excluir</button></div>`}
  <ul>${r.evaluations.map(v=>`<li>${when(v.at)}: ${VERDICT[v.auto.result]} · ref. ${esc(v.refName)}${v.manual?` · manual ${v.manual} por ${esc(v.by)} ${esc(v.notes)}`:''}</li>`).join('')}</ul></details>`).join('')||'<p>Nenhuma gravação.</p>'}`;
 }
 async function run(rec){
  const items=await all(),chosen=[...root.querySelectorAll('[data-use]:checked')].map(c=>items.find(i=>i.id===c.dataset.use));
  const mains=chosen.filter(r=>r.main);
  if(!mains.length)return warn('Não há referência principal ativa para esta espécie. Cadastre uma gravação como referência principal.');
  warn('Analisando…');const main=mains[0],extras=chosen.filter(r=>!r.main);
  const [a,b,...c]=await Promise.all([rec,main,...extras].map(async i=>{const {x}=await decode(i.blob);return {x,...analyze(x)};}));
  const auto=compare(a,b,c),pct=v=>Math.round(v*100)+'%',out=q('[data-out]');
  const found=auto.items.filter(i=>i.found).length,issues=[...a.problems.map(t=>'na gravação: '+t),...b.problems.map(t=>'na referência: '+t)];
  const [icon,color,bg,title]={COMPLETO:['✓','#2e6b45','#e7f3ea','De acordo com a referência'],PARCIAL:['✕','#9b3b2f','#fbeae6','Não está de acordo'],INCONCLUSIVO:['!','#8a6414','#fbf2da','Não foi possível avaliar']}[auto.result];
  const bar=(t,v)=>`<div style="margin:10px 0"><div style="display:flex;justify-content:space-between"><span>${t}</span><strong>${pct(v)}</strong></div><div style="height:8px;border-radius:8px;background:#e6dfd1"><div style="height:8px;border-radius:8px;width:${pct(v)};background:${color}"></div></div></div>`;
  out.innerHTML=`<div style="border:2px solid ${color};border-radius:16px;overflow:hidden;margin:12px 0">
  <div style="background:${bg};color:${color};text-align:center;padding:18px 12px"><div style="width:64px;height:64px;line-height:64px;margin:auto;border-radius:50%;background:${color};color:#fff;font-size:34px;font-weight:bold">${icon}</div><h3 style="margin:10px 0 4px;color:${color}">${title}</h3><div>${esc(birdName(bird))} · anilha ${esc(bird.ring||'não informada')}</div></div>
  <div style="padding:14px"><p>Gravação analisada:</p><audio controls data-played style="width:100%"></audio>${auto.result==='INCONCLUSIVO'?`<p>${esc(issues.join('; '))}. Grave novamente, perto da ave e em lugar silencioso.</p>`:`<p style="text-align:center"><strong>${found} de ${auto.items.length}</strong> notas reconhecidas${found&&auto.sequence<1?', fora de ordem':''}</p>
  <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:center">${auto.items.map(i=>`<span title="Nota ${i.n}: ${i.found?'reconhecida':'não reconhecida'}" style="width:40px;height:40px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:bold;border:2px solid ${i.found?'#2e6b45':'#9b3b2f'};background:${i.found?'#2e6b45':'transparent'};color:${i.found?'#fff':'#9b3b2f'}">${i.n}</span>`).join('')}</div>
  ${bar('Notas reconhecidas',auto.completeness)}${bar('Ordem',auto.sequence)}${bar('Semelhança das notas reconhecidas',auto.acoustic)}`}
  <p class="helper">Resultado automático, ainda não validado com cantos reais. Referência: ${esc(main.desc)}.</p>
  <details><summary>Ver gráficos do som</summary><p>Clareza: ${auto.clarity.toFixed(0)} dB · sons adicionais: ${auto.extra}</p><div data-viz></div></details></div></div>`;
  if(outUrl)URL.revokeObjectURL(outUrl);outUrl=URL.createObjectURL(rec.blob);out.querySelector('[data-played]').src=outUrl;
  for(const [t,d] of [['Gravação',a],['Referência principal',b]]){q('[data-viz]').append(t);draw(q('[data-viz]'),d.x,d);}
  rec.evaluations.push({at:new Date().toISOString(),method:'acustico-v3 (não validado)',refId:main.id,refName:main.desc,extraIds:extras.map(r=>r.id),auto});
  try{await put(rec);await list();say('Avaliação salva no histórico.');out.scrollIntoView({behavior:'smooth',block:'start'});}catch(e){rec.evaluations.pop();say('A avaliação não foi salva: '+e.message);}
 }
 root.addEventListener('click',async e=>{
  const b=e.target.closest('button');if(!b)return;const d=b.dataset;
  try{
   if('export' in d){
    const out=[];for(const i of await all())out.push(i.blob?{...i,blob:await new Promise(ok=>{const f=new FileReader();f.onload=()=>ok(f.result);f.readAsDataURL(i.blob);})}:i);
    const u=URL.createObjectURL(new Blob([JSON.stringify({app:'canto-audio',items:out})],{type:'application/json'})),a=document.createElement('a');a.href=u;a.download='canto-ninho-audios-'+new Date().toISOString().slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),60000);return say('Cópia com '+out.length+' registros gerada. Guarde fora deste aparelho.');
   }
   if('hist' in d)return view(q('[data-list]').hidden);
   if('rec' in d){view(false);}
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
   const items=await all(),item=items.find(i=>i.id===(d.run||d.del||d.ref||d.toggle||d.mainRef||d.delRef));if(!item)return;
   if(d.delRef&&confirm('Excluir a referência "'+item.desc+'"? As avaliações já feitas continuam no histórico.')){await tx('readwrite',s=>s.delete(item.id));await list();say('Referência excluída.');}
   if(d.mainRef){for(const o of items.filter(i=>i.kind==='ref'&&i.main&&i.species===key&&i.profile===item.profile))await put({...o,main:false});await put({...item,main:true,active:true});chosenMain=item.id;await list();q('[data-out]').innerHTML='';say('Referência principal definida.');}
   if(d.run){view(false);q('[data-out]').innerHTML='';await run(item);}
   if(d.del&&confirm('Excluir este áudio? As avaliações serão mantidas.')){delete item.blob;item.deleted=true;await put(item);await list();}
   if(d.toggle){item.active=!item.active;if(item.active&&item.main&&items.some(i=>i.active&&i.main&&i.species===key&&i.profile===item.profile))item.main=false;await put(item);await list();}
   if(d.ref){
    if(!key)return say('Informe a espécie da ave.');
    const desc=prompt('Nome da referência:',item.desc);if(!desc)return;
    const profile=prompt('Perfil de canto:','padrão');if(!profile)return;
    const by=prompt('Responsável pelo cadastro:');if(!by)return;
    const main=confirm('Definir como PRINCIPAL deste perfil? (Cancelar = complementar)');
    if(main)for(const o of items.filter(i=>i.kind==='ref'&&i.main&&i.species===key&&i.profile===profile))await put({...o,main:false});
    await put({id:crypto.randomUUID(),kind:'ref',species:key,profile,desc,by,main,active:true,at:new Date().toISOString(),blob:item.blob});await list();view(false);say('Referência cadastrada.');
   }
  }catch(err){warn(err.name==='NotAllowedError'?'Microfone bloqueado. Libere a permissão no navegador ou importe um arquivo.':'Erro: '+err.message);}
 });
 root.addEventListener('change',e=>{if(e.target.name==='ca-main')chosenMain=e.target.dataset.use;});
 root.addEventListener('change',async e=>{if(!('restore' in e.target.dataset))return;const f=e.target.files[0];if(!f)return;
  try{const data=JSON.parse(await f.text());if(data.app!=='canto-audio'||!Array.isArray(data.items))throw Error('arquivo não é uma cópia de áudios');
   const have=new Set((await all()).map(i=>i.id));let n=0;
   for(const i of data.items){if(!i?.id||have.has(i.id)||!['rec','ref'].includes(i.kind))continue;
    if(i.blob){if(!/^data:(audio|video)\//.test(i.blob))continue;const [head,body]=i.blob.split(/;base64,/);i.blob=new Blob([Uint8Array.from(atob(body),c=>c.charCodeAt(0))],{type:head.slice(5)});}
    await put(i);n++;}
   await list();say(n+' registros restaurados.');
  }catch(err){say('Não foi possível restaurar: '+err.message);}});
 q('[data-file]').onchange=e=>{const f=e.target.files[0];if(f)add(f);e.target.value='';};
 list().catch(e=>say('Armazenamento indisponível: '+e.message));
}
globalThis.cantoAudio={open:openPanel};
})();
