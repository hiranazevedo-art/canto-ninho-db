/* Canto & Ninho: gravação e análise acústica. Os dados ficam só neste aparelho (IndexedDB próprio). */
(()=>{
const SR=22050,N=1024,HOP=256,METHOD='acustico-v3 (não validado)';
const AUDIO_LIMIT=12*1024*1024, PACKAGE_LIMIT=80*1024*1024;
const VERDICT={COMPLETO:'Trechos semelhantes em sequência',PARCIAL:'Correspondências parciais ou fora de ordem',INCONCLUSIVO:'Comparação inconclusiva'};
const historyText=value=>String(value??'').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('pt-BR').trim();
function matchesRecording(record,query='',filter='all'){
 const latest=record.evaluations.at(-1);
 const status=record.deleted?'deleted':!latest?'pending':latest.auto.result==='INCONCLUSIVO'?'inconclusive':'compared';
 if(filter!=='all'&&status!==filter)return false;
 const date=new Date(record.at).toLocaleDateString('pt-BR');
 const text=historyText([record.desc,date,record.at.slice(0,10)].join(' '));
 return historyText(query).split(/\s+/).every(word=>text.includes(word));
}
function comparisonSeries(records){
 const groups=new Map();
 for(const rec of records)for(const result of rec.evaluations){
  if(!result.refId||!result.method||!result.auto.items.length||result.auto.result==='INCONCLUSIVO')continue;
  const key=JSON.stringify([result.refId,result.refProfile||'',result.refVersion||'',result.method,[...(result.extraIds||[])].sort()]);
  if(!groups.has(key))groups.set(key,new Map());
  const group=groups.get(key),previous=group.get(rec.id);
  if(!previous||result.at>=previous.result.at)group.set(rec.id,{rec,result});
 }
 return [...groups.values()].map(group=>[...group.values()].sort((a,b)=>a.rec.at.localeCompare(b.rec.at)))
  .sort((a,b)=>b.at(-1).result.at.localeCompare(a.at(-1).result.at));
}
function validateAudioPackage(data){
 const validDate=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
 const text=v=>typeof v==='string';
 if(data?.app!=='canto-audio'||!Array.isArray(data.items)||data.items.length>5000)throw Error('Arquivo de áudio inválido ou grande demais.');
 const seen=new Set();
 return data.items.map(item=>{
  if(!item||!text(item.id)||!item.id.trim()||seen.has(item.id)||!validDate(item.at)||!text(item.desc))
   throw Error('Identificador repetido ou registro de áudio inválido.');
  seen.add(item.id);
  if(item.kind==='rec'){
   if(!text(item.birdId)||!item.birdId||!(item.duration==null||Number.isFinite(item.duration)&&item.duration>=0)||
      !Array.isArray(item.evaluations)||!item.evaluations.every(v=>v&&validDate(v.at)&&(!v.extraIds||Array.isArray(v.extraIds)&&v.extraIds.every(text))&&v.auto&&Object.hasOwn(VERDICT,v.auto.result)&&Array.isArray(v.auto.items)&&v.auto.items.every(i=>i&&typeof i.found==='boolean')))
    throw Error('Gravação ou avaliação inválida.');
  }else if(item.kind!=='ref'||!text(item.species)||!text(item.profile)||!text(item.by)){
   throw Error('Referência de canto inválida.');
  }
  if(item.kind==='rec'&&item.deleted===true&&!item.blob)return {...item};
  const match=typeof item.blob==='string'&&/^data:((?:audio|video)\/[a-z0-9.+-]+|application\/octet-stream)(?:;[a-z0-9.+_-]+=[a-z0-9.+_, -]+)*;base64,([a-z0-9+/=]+)$/i.exec(item.blob);
  if(!match||match[2].length>Math.ceil(PACKAGE_LIMIT/3)*4)throw Error('Arquivo de áudio interno inválido.');
  let bytes;try{bytes=Uint8Array.from(atob(match[2]),c=>c.charCodeAt(0));}catch{throw Error('Áudio codificado incorretamente.');}
  return {...item,blob:new Blob([bytes],{type:match[1]})};
 });
}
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
if(typeof module!=='undefined'){module.exports={analyze,compare,comparisonSeries,validateAudioPackage,matchesRecording};return;}

if(typeof document==='undefined'){
 const analyzed=[];
 self.onmessage=({data})=>{
  try{
   if(data===null){self.postMessage({comparison:compare(analyzed[0],analyzed[1],analyzed.slice(2))});return;}
   const result=analyze(data);
   const detailed=analyzed.length<2;
   const {spec,...summary}=result;
   analyzed.push(summary);
   self.postMessage(detailed?{...summary,spec,x:data}:{});
  }catch{self.postMessage({error:'Não foi possível processar o áudio.'});}
 };
 return;
}
const audioScript=document.currentScript.src;
function workerRequest(worker,data,signal){
 return new Promise((resolve,reject)=>{
  signal.throwIfAborted();
  function settle(callback,value){
   worker.onmessage=worker.onerror=worker.onmessageerror=null;
   signal.removeEventListener('abort',abort);
   callback(value);
  }
  const abort=()=>settle(reject,signal.reason);
  worker.onmessage=({data})=>data.error?settle(reject,Error(data.error)):settle(resolve,data);
  worker.onerror=worker.onmessageerror=()=>settle(reject,Error('Análise indisponível. Recarregue o aplicativo e tente novamente.'));
  signal.addEventListener('abort',abort,{once:true});
  try{worker.postMessage(data,data?[data.buffer]:[]);}catch(error){settle(reject,error);}
 });
}

let dbp,activeAccount;
const open=(account=activeAccount)=>{const name='canto_audio_'+(account||'owner');if(dbp?.name!==name){
 const p=new Promise((ok,no)=>{const r=indexedDB.open(name,1);r.onupgradeneeded=()=>r.result.createObjectStore('items',{keyPath:'id'});r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});dbp={name,p};}return dbp.p;};
const tx=async(mode,fn,account)=>{const d=await open(account);return new Promise((ok,no)=>{const t=d.transaction('items',mode),r=fn(t.objectStore('items'));t.oncomplete=()=>ok(r.result);t.onerror=t.onabort=()=>no(t.error||Error('Falha ao salvar'));});};
const all=()=>tx('readonly',s=>s.getAll()),put=v=>tx('readwrite',s=>s.put(v));
async function restoreAudio(items){
 const database=await open();
 return new Promise((resolve,reject)=>{
  const transaction=database.transaction('items','readwrite'),store=transaction.objectStore('items');
  const keys=store.getAllKeys(),added=[];
  keys.onsuccess=()=>{
   try{
    const existing=new Set(keys.result);
    for(const item of items)if(!existing.has(item.id)){store.add(item);added.push(item);}
   }catch{transaction.abort();}
  };
  transaction.oncomplete=()=>resolve(added);
  transaction.onabort=()=>reject(transaction.error||Error('A restauração foi cancelada.'));
 });
}
function readDataURL(blob){
 return new Promise((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>resolve(reader.result);
  reader.onerror=()=>reject(reader.error||Error('Não foi possível ler um áudio.'));
  reader.onabort=()=>reject(Error('Leitura interrompida.'));
  reader.readAsDataURL(blob.type?blob:blob.slice(0,blob.size,'application/octet-stream'));
 });
}
async function exportAudio(account){
 const records=await tx('readonly',store=>store.getAll(),account), size=records.reduce((sum,r)=>sum+(r.blob?.size||0),0);
 if(size>PACKAGE_LIMIT*.74)throw Error('O pacote excede 80 MB após codificação. Baixe os áudios individualmente no histórico.');
 const items=[];
 for(const r of records)items.push(r.blob?{...r,blob:await readDataURL(r.blob)}:r);
 const file=new Blob([JSON.stringify({app:'canto-audio',version:1,items})],{type:'application/json'});
 if(file.size>PACKAGE_LIMIT)throw Error('O pacote excede 80 MB.');
 const url=URL.createObjectURL(file),a=document.createElement('a');a.href=url;a.download='canto-ninho-audios-'+new Date().toISOString().slice(0,10)+'.json';
 a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);return items.length;
}
function copyTime(kind,set=false){
 const key='canto_copy_'+kind+'_'+(activeAccount||'owner');
 try{
  if(set)localStorage.setItem(key,new Date().toISOString());
  const at=localStorage.getItem(key);
  return at?new Date(at).toLocaleString('pt-BR'):'nenhum download registrado neste navegador';
 }catch{return 'histórico de downloads indisponível';}
}
function bindCopies(root,app,refresh=()=>{}){
 const status=root.querySelector('[data-copy-status]'),preview=root.querySelector('[data-copy-preview]');
 const download=root.querySelector('[data-export]'),file=root.querySelector('[data-restore]');
 let operation=false;
 const say=t=>status.textContent=t;
 download.onclick=async()=>{
  if(operation)return;operation=true;download.disabled=true;
  try{
   const count=await exportAudio(),at=copyTime('audio',true);
   root.querySelector('[data-audio-copy-time]').textContent='Último download iniciado: '+at+'.';
   say('Download iniciado para '+count+' registros. Confira o arquivo baixado.');
  }
  catch(error){say(error.message);}
  finally{operation=false;download.disabled=false;}
 };
 file.onchange=async()=>{
  const input=file.files[0];file.value='';if(!input||operation)return;
  operation=true;preview.replaceChildren();say('Conferindo o pacote…');
  try{
   if(input.size>PACKAGE_LIMIT)throw Error('Use um pacote de até 80 MB.');
   const items=validateAudioPackage(JSON.parse(await input.text()));
   const existing=new Set((await all()).map(i=>i.id));
   const birds=new Map(app.birds.map(b=>[b.id,b]));
   const missing=items.filter(i=>!existing.has(i.id)&&i.kind==='rec'&&!birds.has(i.birdId));
   const ready=items.filter(i=>!existing.has(i.id)&&(i.kind==='ref'||birds.has(i.birdId)));
   const duplicates=items.filter(i=>existing.has(i.id)).length;
   const skipped=duplicates+' já existentes · '+missing.length+' sem ave correspondente';
   say(ready.length+' novos · '+skipped+'.');
   const list=document.createElement('ul');
   for(const item of [...ready,...missing]){
    const line=document.createElement('li'),bird=birds.get(item.birdId);
    const subject=item.kind==='ref'?'Referência de '+item.species:bird?app.birdName(bird):'Sem ave correspondente';
    line.textContent=(item.desc||'Sem descrição')+' · '+subject;list.append(line);
   }
   if(list.childElementCount){
    const details=document.createElement('details'),summary=document.createElement('summary');
    summary.textContent='Conferir vínculos das gravações e referências';details.append(summary,list);preview.append(details);
   }
   if(missing.length)preview.append('Restaure os cadastros correspondentes primeiro para importar essas gravações. ');
   if(!ready.length)return;
   const confirm=document.createElement('button');confirm.type='button';confirm.className='btn';confirm.textContent='Confirmar restauração dos registros encontrados';
   const cancel=document.createElement('button');cancel.type='button';cancel.className='btn secondary';cancel.textContent='Cancelar';
   cancel.onclick=()=>{preview.replaceChildren();say('Restauração cancelada.');};
   confirm.onclick=async()=>{
    if(operation)return;operation=true;preview.replaceChildren();
    let added;
    try{
     added=await restoreAudio(ready);
     say(added.length+' restaurados · '+(duplicates+ready.length-added.length)+' já existentes · '+missing.length+' sem ave correspondente.');
     const birdIds=new Set(added.filter(item=>item.kind==='rec').map(item=>item.birdId));
     for(const id of birdIds){
      const bird=birds.get(id);
      if(!bird||!app.openSongProfile)continue;
      const link=document.createElement('button');link.type='button';link.className='btn secondary';
      link.textContent='Abrir ficha de '+app.birdName(bird);
      link.onclick=()=>app.openSongProfile(id);preview.append(link);
     }
    }
    catch(error){say('Restauração cancelada: '+error.message);return;}
    finally{operation=false;}
    try{await refresh();}catch{status.append(' Reabra o histórico para atualizar a lista.');}
   };
   preview.append(confirm,cancel);
  }catch(error){say('Cópia recusada: '+error.message);}
  finally{operation=false;}
 };
}
const copyControls=()=>`<p data-audio-copy-time>Último download iniciado: ${copyTime('audio')}.</p><div class="actions"><button type="button" class="btn secondary" data-export>Baixar pacote de áudios</button><label>Restaurar pacote de áudios <input type="file" accept=".json,application/json" data-restore></label></div><p role="status" data-copy-status></p><div class="actions" data-copy-preview></div>`;
function openCopies(app){
 activeAccount=app.account;
 app.modal('Cópias de segurança',`<h3>Cadastros do criadouro</h3><p role="status">${app.esc(app.syncStatus)}</p><p id="cantoCopyState">Último download dos cadastros: ${app.esc(copyTime('data'))}.</p>
 <div class="actions"><button type="button" class="btn" id="cantoCopyData">Baixar cadastros</button><button type="button" class="btn secondary" id="cantoImportData">Importar cadastros</button></div>
 <h3>Áudios, referências e avaliações</h3><p>Ficam neste navegador. Para mudar de aparelho, restaure os cadastros primeiro e depois o pacote de áudios.</p><div id="cantoCopyPanel">${copyControls()}</div>`);
 document.getElementById('cantoCopyData').onclick=()=>{app.backup();document.getElementById('cantoCopyState').textContent='Último download dos cadastros: '+copyTime('data',true)+'. Confira o arquivo baixado.';};
 document.getElementById('cantoImportData').onclick=app.importData;
 bindCopies(document.getElementById('cantoCopyPanel'),app);
}
async function realType(blob){
 const t=String.fromCharCode(...new Uint8Array(await blob.slice(0,12).arrayBuffer()));
 return t.startsWith('OggS')?'conteúdo OGG/Opus, comum em áudio do WhatsApp':t.slice(4,8)==='ftyp'?'conteúdo M4A/MP4':t.startsWith('#!AMR')?'conteúdo AMR':t.startsWith('RIFF')?'conteúdo WAV':t.startsWith('ID3')||t.charCodeAt(0)===255?'parece MP3, talvez incompleto ou danificado':'formato não reconhecido';
}
async function decode(blob){
 if(blob.size>AUDIO_LIMIT)throw Error('Use um áudio de até 12 MB.');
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

function showEvolution(panel,groups,app,bird){
 const {esc,birdName}=app,date=value=>new Date(value).toLocaleString('pt-BR');
 if(!groups.length){panel.innerHTML='<p>Nenhuma comparação conclusiva no histórico.</p>';return;}
 const label=v=>[v.refName||'Referência sem nome',v.refProfile,v.refVersion?date(v.refVersion):'',v.method,v.extraIds?.length?'Complementares: '+(v.extraNames?.join(', ')||v.extraIds.length):''].filter(Boolean).join(' · ');
 const selected=panel.closest('#ca');
 const pick=Math.min(Number(selected.dataset.series)||0,groups.length-1);
 panel.innerHTML=`<h4>Evolução do canto</h4><label>Referência e método<select data-series-pick>${groups.map((g,i)=>`<option value="${i}" ${i===pick?'selected':''}>${esc(label(g.at(-1).result))} · ${g.length} gravações</option>`).join('')}</select></label><div data-series-body></div>`;
 const body=panel.querySelector('[data-series-body]');
 let playback=[];
 function renderSeries(){
  playback.splice(0).forEach(URL.revokeObjectURL);
  const group=groups[Number(panel.querySelector('select').value)];
  const latest=group.slice(-8);
  const count=v=>v.auto.items.filter(i=>i.found).length;
  const ratio=v=>count(v)+'/'+v.auto.items.length;
  const option=(row,i)=>`<option value="${i}">${esc(date(row.rec.at))} · ${ratio(row.result)}</option>`;
  body.innerHTML=`<p class="helper">Trechos semelhantes à referência escolhida. Método experimental.</p>
   <div class="song-series-chart" aria-hidden="true">${latest.map(({rec,result})=>`<div data-song-result="${result.auto.result==='COMPLETO'?'complete':'partial'}"><strong>${ratio(result)}</strong><i style="height:${Math.round(72*count(result)/result.auto.items.length)+2}px"></i><small>${esc(new Date(rec.at).toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'}))}</small></div>`).join('')}</div>
   <p class="mobile-layout-only song-series-key">Verde: sequência semelhante · Vermelho: correspondência parcial ou fora de ordem</p>
   <details><summary>Ver valores do gráfico</summary><ul>${latest.map(({rec,result})=>`<li>${esc(date(rec.at))} · ${ratio(result)} trechos semelhantes<span class="mobile-layout-only"> · ${VERDICT[result.auto.result]}</span></li>`).join('')}</ul></details>
   ${group.length>1?`<h4>Comparar gravações</h4><div class="form-grid"><label>Primeira gravação<select data-first>${group.map(option).join('')}</select></label><label>Segunda gravação<select data-second>${group.map(option).join('')}</select></label></div><div data-pair></div>`:'<p>Grave outra sessão com a mesma referência para comparar datas.</p>'}`;
  if(group.length<2)return;
  const first=body.querySelector('[data-first]'),second=body.querySelector('[data-second]'),pair=body.querySelector('[data-pair]');
  first.value=String(group.length-2);second.value=String(group.length-1);
  const compareRows=()=>{
   playback.splice(0).forEach(URL.revokeObjectURL);
   pair.innerHTML=[group[Number(first.value)],group[Number(second.value)]].map(({rec,result})=>{
    const audio=rec.blob?URL.createObjectURL(rec.blob):null;
    if(audio)playback.push(audio);
    return `<div class="panel"><strong>${esc(date(rec.at))} · ${ratio(result)} trechos semelhantes</strong><p>Trechos correspondentes: ${result.auto.items.map((item,i)=>item.found?i+1:null).filter(v=>v!==null).join(', ')||'nenhum'}.</p>${audio?`<audio aria-label="Gravação de ${esc(date(rec.at))}" controls preload="none" src="${audio}"></audio>`:'<p>Áudio indisponível neste aparelho.</p>'}</div>`;
   }).join('');
  };
  first.onchange=second.onchange=compareRows;compareRows();
  const PDF=globalThis.jspdf?.jsPDF;
  if(PDF){
   const button=document.createElement('button');button.type='button';button.className='btn secondary';button.textContent='Exportar comparativo em PDF';
   button.onclick=()=>{
    const selectedRows=[group[Number(first.value)],group[Number(second.value)]];
    const rows=selectedRows.map(({rec,result})=>[
     date(rec.at),ratio(result),
     result.auto.items.map((item,i)=>item.found?i+1:null).filter(Boolean).join(', ')||'Nenhum',
     result.notes||'Sem observação'
    ]);
    app.reportDocumentPDF(PDF,'Comparação acústica experimental',
     ['Gravação','Trechos semelhantes','Trechos correspondentes','Observação do criador'],rows,
     ['Ave: '+birdName(bird)+' · Anilha: '+(bird.ring||'não informada'),
      'Referência: '+label(selectedRows[0].result)],
     'Resultado exploratório de semelhança com a referência selecionada.').save('comparativo-canto.pdf');
   };
   body.append(button);
  }
 }
 panel.querySelector('select').onchange=e=>{selected.dataset.series=e.target.value;renderSeries();};
 renderSeries();
 return ()=>playback.splice(0).forEach(URL.revokeObjectURL);
}

async function openPanel(bird,app){
 const {modal,esc,birdName,birdSpeciesLabel}=app;activeAccount=app.account;
 const key=String(birdSpeciesLabel(bird)||bird.scientific||'').trim().toLowerCase();
 modal('Gravações e análise de canto',`<div id="ca">${app.backToProfile?'<button type="button" class="btn secondary small" data-back-to-profile>Voltar à ficha da ave</button>':''}<p><strong>${esc(birdName(bird))}</strong> · ${esc([birdSpeciesLabel(bird),bird.ring].filter(Boolean).join(' · '))}</p>
 <p class="helper">Áudios e avaliações ficam <strong>só neste aparelho</strong>: não vão para a nuvem nem para o backup JSON. Baixe o que for importante.</p>
 <label>Descrição<input data-desc maxlength="80"></label><div class="actions"><button type="button" class="btn" data-rec>Gravar canto</button><button type="button" class="btn secondary" data-pause hidden>Pausar</button><label class="btn secondary">Importar áudio<input type="file" accept="audio/*" data-file hidden></label><button type="button" class="btn secondary" data-hist aria-pressed="false">Históricos</button></div>
 <p role="status" data-msg></p><button type="button" class="btn secondary" data-cancel-analysis hidden>Cancelar análise</button><section data-exit-audio hidden></section><section data-reference-form hidden></section><div data-main><div data-draft hidden></div><div data-out></div><div data-refs></div></div><div data-list hidden></div></div>`);
 const root=document.getElementById('ca'),q=s=>root.querySelector(s),say=t=>q('[data-msg]').textContent=t;
 let historyQuery='',historyFilter='all';
 let recorder,chosenMain,outUrl,releaseEvolution,analysis,draft,draftUrl,saving=false,openingMicrophone=false,stopMicrophone;const urls=[];
 const warn=t=>{view(false);say(t);q('[data-out]').innerHTML=`<p role="alert" style="border:2px solid #8a6414;background:#fbf2da;border-radius:12px;padding:14px">${esc(t)}</p>`;q('[data-out]').scrollIntoView({block:'center'});};
 const view=history=>{q('[data-list]').hidden=!history;q('[data-main]').hidden=history;q('[data-hist]').setAttribute('aria-pressed',history);q('[data-hist]').textContent=history?'← Voltar':'Históricos';};
 const player=blob=>{const u=URL.createObjectURL(blob);urls.push(u);return `<audio controls src="${u}" style="width:100%"></audio><a href="${u}" download="canto.${(blob.type.split(/[/;]/)[1]||'audio')}">Baixar</a>`;};
 root.requestExit=leave=>{
  if(saving||openingMicrophone||recorder&&recorder.state!=='inactive'){
   say('Conclua a gravação ou o salvamento antes de sair.');return true;
  }
  if(!draft)return false;
  const panel=q('[data-exit-audio]');
  panel.hidden=false;
  panel.innerHTML=`<h4>Áudio ainda não salvo</h4><p>Deseja salvar a gravação antes de sair?</p><div class="actions">
   <button type="button" class="btn secondary" data-keep>Continuar revisando</button>
   <button type="button" class="btn" data-save-exit>Salvar e sair</button>
   <button type="button" class="btn secondary" data-discard-exit>Descartar e sair</button>
  </div>`;
  panel.querySelector('[data-keep]').onclick=()=>{
   panel.hidden=true;view(false);q('[data-save-audio]')?.focus();
  };
  panel.querySelector('[data-discard-exit]').onclick=()=>{if(!saving){resetDraft();leave();}};
  const saveExit=panel.querySelector('[data-save-exit]');
  saveExit.onclick=async()=>{
   saveExit.disabled=true;await saveDraft();
   if(!draft&&root.isConnected)leave();
   else saveExit.disabled=false;
  };
  panel.querySelector('[data-keep]').focus();
  return true;
 };
 function resetDraft(){
  if(draftUrl)URL.revokeObjectURL(draftUrl);
  draft=draftUrl=null;
  q('[data-exit-audio]').hidden=true;
  q('[data-draft]').replaceChildren();
  q('[data-draft]').hidden=true;
 }
 function review(blob){
  if(!root.isConnected)return;
  if(!blob.size)return say('Nenhum áudio foi capturado. Tente novamente.');
  if(blob.size>AUDIO_LIMIT)return say('Use um áudio de até 12 MB.');
  if(draft&&!confirm('Substituir o áudio ainda não salvo?'))return;
  resetDraft();draft=blob;draftUrl=URL.createObjectURL(blob);view(false);
  const panel=q('[data-draft]');panel.hidden=false;
  panel.innerHTML=`<h4>Ouvir antes de salvar</h4><audio controls preload="metadata" aria-label="Prévia do áudio" src="${draftUrl}"></audio><div class="actions"><button class="btn" type="button" data-save-audio>Salvar áudio</button><button class="btn secondary" type="button" data-discard-audio>Descartar áudio</button></div>`;
  panel.querySelector('audio').onerror=()=>say('Este navegador não conseguiu reproduzir a prévia. Você pode guardar o original ou importar um arquivo WAV.');
  say('Áudio pronto para revisão.');
 }
 async function saveDraft(){
  if(!draft||saving)return;
  saving=true;
  const blob=draft,desc=q('[data-desc]').value;
  q('[data-save-audio]').disabled=q('[data-discard-audio]').disabled=true;
  const id=crypto.randomUUID();let x=null,channels=null,hint='';
  try{
   say('Preparando áudio…');
   try{({x,channels}=await decode(blob));}catch(error){
    if(!error.decode)throw error;
    hint=' Para analisar, converta o áudio para WAV e importe novamente.';
   }
   if(!root.isConnected)return;
   await put({id,kind:'rec',birdId:bird.id,at:new Date().toISOString(),desc,duration:x?x.length/SR:null,type:blob.type,size:blob.size,channels,blob,evaluations:[]});
   resetDraft();say('Áudio salvo no histórico.'+hint);
   if(x)q('[data-msg]').insertAdjacentHTML('beforeend',` <button type="button" class="btn" data-run="${id}">Analisar agora</button>`);
   await list();
  }catch(error){
   say(draft?'Não foi possível salvar: '+error.message:'Áudio salvo. Reabra o histórico para atualizar a lista.');
  }finally{
   saving=false;
   if(draft)q('[data-save-audio]').disabled=q('[data-discard-audio]').disabled=false;
  }
 }
 async function list(){
  const items=await all();urls.splice(0).forEach(URL.revokeObjectURL);
  const recs=items.filter(i=>i.kind==='rec'&&i.birdId===bird.id&&!(i.deleted&&!i.evaluations.length)).sort((a,b)=>b.at.localeCompare(a.at));
  const refs=items.filter(i=>i.kind==='ref'&&i.species===key).sort((a,b)=>b.at.localeCompare(a.at));
  const mains=refs.filter(r=>r.main&&r.active);if(!mains.some(r=>r.id===chosenMain))chosenMain=mains[0]?.id;
  const when=d=>new Date(d).toLocaleString('pt-BR');
  q('[data-refs]').innerHTML=`<h4>Referências da espécie</h4>${key?'':'<p>Informe a espécie da ave para usar referências.</p>'}${refs.map(r=>`<div><strong>${r.main?'★ Principal':'Complementar'}: ${esc(r.desc||'sem nome')}</strong> · perfil ${esc(r.profile)} · ${esc(r.by)} · ${when(r.at)}${r.active?'':' (desativada)'}${player(r.blob)}<label><input type="${r.main?'radio':'checkbox'}" name="${r.main?'ca-main':'ca-extra'}" data-use="${r.id}" ${!r.active?'disabled':!r.main||r.id===chosenMain?'checked':''}> Usar na análise</label> <button type="button" class="btn secondary" data-toggle="${r.id}">${r.active?'Desativar':'Ativar'}</button> ${r.main?'':`<button type="button" class="btn" data-main-ref="${r.id}">Tornar principal</button>`} <button type="button" class="btn secondary" data-del-ref="${r.id}">Excluir</button></div>`).join('')}`;
  const groups=comparisonSeries(recs);
  q('[data-list]').innerHTML=`<div class="record-sections"><section class="panel record-section is-current" aria-label="Evolução e comparação"><div data-series></div></section><section class="panel record-section"><h4>Histórico de gravações</h4>
  <div class="form-grid">
   <label>Buscar gravação<input type="search" data-record-query placeholder="Descrição ou data"></label>
   <label>Situação<select data-record-filter><option value="all">Todas</option><option value="pending">Sem análise</option><option value="compared">Comparadas</option><option value="inconclusive">Inconclusivas</option><option value="deleted">Áudio excluído</option></select></label>
  </div><button type="button" class="btn secondary small" data-record-clear>Limpar filtros</button>
  <p role="status" data-record-count></p>
  ${recs.map((r,i)=>`<details data-record-index="${i}" style="border:1px solid #d9cfbd;border-radius:10px;padding:10px;margin:8px 0"><summary><strong>${when(r.at)}</strong> ${r.evaluations.length?VERDICT[r.evaluations.at(-1).auto.result]:''} · ${r.duration==null?'sem análise':r.duration.toFixed(1)+' s'} ${esc(r.desc)}</summary>${r.deleted?' (áudio excluído)':player(r.blob)+`<div class="actions">${r.duration==null?'':`<button type="button" class="btn" data-run="${r.id}">Analisar</button><button type="button" class="btn secondary" data-ref="${r.id}">Usar como referência</button>`}<button type="button" class="btn secondary" data-del="${r.id}">Excluir</button></div>`}
  <ul>${r.evaluations.map(v=>`<li>${when(v.at)}: ${VERDICT[v.auto.result]} · ref. ${esc(v.refName)}${v.manual?` · manual ${esc(v.manual)}  ${v.by?'por '+esc(v.by):''} ${esc(v.notes)}`:''}</li>`).join('')}</ul></details>`).join('')}</section></div>`;
  const query=q('[data-record-query]'),filter=q('[data-record-filter]'),count=q('[data-record-count]');
  const rows=[...root.querySelectorAll('[data-record-index]')];
  query.value=historyQuery;filter.value=historyFilter;
  function filterHistory(){
   historyQuery=query.value;historyFilter=filter.value;
   let visible=0;
   for(const [i,row] of rows.entries()){
    const match=matchesRecording(recs[i],historyQuery,historyFilter);
    row.hidden=!match;
    if(match)visible++;
   }
   count.textContent=visible?visible+' de '+recs.length+' gravações exibidas.':recs.length?'Nenhuma gravação corresponde à busca.':'Nenhuma gravação salva.';
  }
  query.oninput=filter.onchange=filterHistory;
  q('[data-record-clear]').onclick=()=>{query.value='';filter.value='all';filterHistory();query.focus();};
  filterHistory();
  releaseEvolution?.();releaseEvolution=showEvolution(q('[data-series]'),groups,app,bird);

 }
 async function run(rec,signal){
  const items=await all(),chosen=[...root.querySelectorAll('[data-use]:checked')].map(c=>items.find(i=>i.id===c.dataset.use));
  const mains=chosen.filter(r=>r?.main&&r.active);
  if(!mains.length)return warn('Não há referência principal ativa para esta espécie. Cadastre uma gravação como referência principal.');
  view(false);
  const main=mains[0],extras=chosen.filter(r=>r&&!r.main&&r.active&&r.profile===main.profile);
  const inputs=[rec,main,...extras],details=[];
  signal.throwIfAborted();
  const worker=new Worker(audioScript);
  let auto;
  try{
   for(const [index,item] of inputs.entries()){
    say('Preparando áudio '+(index+1)+' de '+inputs.length+'…');
    const {x}=await decode(item.blob);
    signal.throwIfAborted();
    say('Analisando áudio '+(index+1)+' de '+inputs.length+'…');
    const result=await workerRequest(worker,x,signal);
    if(index<2)details.push(result);
   }
   say('Comparando os trechos…');
   ({comparison:auto}=await workerRequest(worker,null,signal));
  }finally{worker.terminate();}
  signal.throwIfAborted();
  q('[data-cancel-analysis]').hidden=true;
  const [a,b]=details,pct=v=>Math.round(v*100)+'%',out=q('[data-out]');
  const found=auto.items.filter(i=>i.found).length,issues=[...a.problems.map(t=>'na gravação: '+t),...b.problems.map(t=>'na referência: '+t)];
  const [icon,color,bg,title]={COMPLETO:['✓','#2e6b45','#e7f3ea',VERDICT.COMPLETO],PARCIAL:['✕','#9b3b2f','#fbeae6',VERDICT.PARCIAL],INCONCLUSIVO:['!','#8a6414','#fbf2da','Não foi possível avaliar']}[auto.result];
  const bar=(t,v)=>`<div style="margin:10px 0"><div style="display:flex;justify-content:space-between"><span>${t}</span><strong>${pct(v)}</strong></div><div style="height:8px;border-radius:8px;background:#e6dfd1"><div style="height:8px;border-radius:8px;width:${pct(v)};background:${color}"></div></div></div>`;
  out.innerHTML=`<div style="border:2px solid ${color};border-radius:16px;overflow:hidden;margin:12px 0">
  <div style="background:${bg};color:${color};text-align:center;padding:18px 12px"><div style="width:64px;height:64px;line-height:64px;margin:auto;border-radius:50%;background:${color};color:#fff;font-size:34px;font-weight:bold">${icon}</div><h3 style="margin:10px 0 4px;color:${color}">${title}</h3><div>${esc(birdName(bird))} · anilha ${esc(bird.ring||'não informada')}</div></div>
  <div style="padding:14px"><p>Gravação analisada:</p><audio controls data-played style="width:100%"></audio>${auto.result==='INCONCLUSIVO'?`<p>${esc(issues.join('; '))}. Se o problema está na gravação, tente captar um trecho mais longo perto da ave e em local silencioso. Se está na referência, selecione ou importe outra.</p>`:`<p style="text-align:center"><strong>${found} de ${auto.items.length}</strong> trechos semelhantes${found&&auto.sequence<1?', fora de ordem':''}</p>
  <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:center">${auto.items.map(i=>`<span title="Trecho ${i.n}: ${i.found?'semelhante':'sem correspondência'}" style="width:40px;height:40px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:bold;border:2px solid ${i.found?'#2e6b45':'#9b3b2f'};background:${i.found?'#2e6b45':'transparent'};color:${i.found?'#fff':'#9b3b2f'}">${i.n}</span>`).join('')}</div>
  ${bar('Trechos semelhantes',auto.completeness)}${bar('Ordem',auto.sequence)}${bar('Semelhança dos trechos encontrados',auto.acoustic)}`}
  <p class="helper">Resultado automático, ainda não validado com cantos reais. Referência: ${esc(main.desc)}.</p>
  <details><summary>Ver gráficos do som</summary><p>Clareza: ${auto.clarity.toFixed(0)} dB · sons adicionais: ${auto.extra}</p><div data-viz></div></details></div></div>`;
  if(outUrl)URL.revokeObjectURL(outUrl);outUrl=URL.createObjectURL(rec.blob);out.querySelector('[data-played]').src=outUrl;
  for(const [t,d] of [['Gravação',a],['Referência principal',b]]){q('[data-viz]').append(t);draw(q('[data-viz]'),d.x,d);}
  rec.evaluations.push({at:new Date().toISOString(),method:METHOD,refId:main.id,refName:main.desc,refProfile:main.profile,refVersion:main.at,extraNames:extras.map(r=>r.desc),extraIds:extras.map(r=>r.id),auto});
  try{await put(rec);}catch(e){say('A avaliação não foi salva: '+e.message);return;}
  const note=document.createElement('button');
  note.type='button';note.className='btn secondary';note.textContent='Registrar avaliação do criador';
  note.onclick=async()=>{
   const assessment=prompt('Sua observação sobre esta gravação (até 500 caracteres):')?.trim();
   if(!assessment)return;
   try{
    const latest=await tx('readonly',store=>store.get(rec.id));
    const evaluation=latest?.evaluations.find(v=>v.at===rec.evaluations.at(-1).at&&v.refId===main.id);
    if(!evaluation)return say('A comparação não está mais disponível.');
    evaluation.notes=assessment.slice(0,500);evaluation.manual='Observação do criador';
    await put(latest);await list();say('Observação registrada.');
   }catch(error){say('Não foi possível registrar a observação: '+error.message);}
  };
  out.append(note);await list();say('Comparação salva no histórico.');
  out.scrollIntoView({behavior:'smooth',block:'start'});
 }
 root.addEventListener('click',async e=>{
  const b=e.target.closest('button');if(!b)return;const d=b.dataset;
  try{
   if('backToProfile' in d){
    if(!root.requestExit(app.backToProfile))app.backToProfile();
    return;
   }
   if('cancelAnalysis' in d)return analysis?.abort();
   if('saveAudio' in d)return await saveDraft();
   if('discardAudio' in d&&!saving){resetDraft();return say('Áudio descartado.');}
   if('hist' in d)return view(q('[data-list]').hidden);
   if('rec' in d){view(false);}
   if('pause' in d){const p=recorder.state==='paused';p?recorder.resume():recorder.pause();b.textContent=p?'Pausar':'Continuar';return;}
   if('rec' in d){
    if(recorder?.state&&recorder.state!=='inactive')return recorder.stop();
    if(saving||analysis||openingMicrophone)return;
    if(draft)return say('Salve ou descarte o áudio em revisão antes de gravar outro.');
    if(!navigator.mediaDevices?.getUserMedia||!globalThis.MediaRecorder)return warn('Gravação indisponível neste navegador. Importe um arquivo de áudio.');
    openingMicrophone=true;b.disabled=true;const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}}).finally(()=>{openingMicrophone=false;b.disabled=false;});
    const stop=()=>stream.getTracks().forEach(t=>t.stop());if(!root.isConnected)return stop();stopMicrophone=stop;
    const chunks=[];try{recorder=new MediaRecorder(stream);}catch(error){stop();throw error;}let ms=0;
    const timer=setInterval(()=>{if(recorder.state==='recording'){ms+=250;say('Gravando: '+(ms/1000).toFixed(0)+' s');}if((!root.isConnected||ms>=120000)&&recorder.state!=='inactive')recorder.stop();},250);
    recorder.ondataavailable=v=>chunks.push(v.data);
    recorder.onstop=()=>{clearInterval(timer);stop();stopMicrophone=null;b.textContent='Gravar canto';q('[data-pause]').hidden=true;q('[data-pause]').textContent='Pausar';review(new Blob(chunks,{type:recorder.mimeType}));};
    try{recorder.start();}catch(error){clearInterval(timer);stop();throw error;}b.textContent='Finalizar';q('[data-pause]').hidden=false;return;
   }
   const items=await all(),item=items.find(i=>i.id===(d.run||d.del||d.ref||d.toggle||d.mainRef||d.delRef));if(!item)return;
   if(d.delRef&&confirm('Excluir a referência "'+item.desc+'"? As avaliações já feitas continuam no histórico.')){await tx('readwrite',s=>s.delete(item.id));await list();say('Referência excluída.');}
   if(d.mainRef){for(const o of items.filter(i=>i.kind==='ref'&&i.main&&i.species===key&&i.profile===item.profile))await put({...o,main:false});await put({...item,main:true,active:true});chosenMain=item.id;await list();q('[data-out]').innerHTML='';say('Referência principal definida.');}
   if(d.run&&!analysis&&!saving&&!openingMicrophone&&(!recorder||recorder.state==='inactive')){
    analysis=new AbortController();view(false);q('[data-out]').innerHTML='';
    q('[data-cancel-analysis]').hidden=false;
    try{await run(item,analysis.signal);}
    catch(error){if(analysis.signal.aborted)say('Análise cancelada. O áudio salvo continua no histórico.');else throw error;}
    finally{analysis=null;q('[data-cancel-analysis]').hidden=true;}
   }
   if(d.del&&confirm('Excluir este áudio? As avaliações serão mantidas.')){delete item.blob;item.deleted=true;await put(item);await list();}
   if(d.toggle){item.active=!item.active;if(item.active&&item.main&&items.some(i=>i.active&&i.main&&i.species===key&&i.profile===item.profile))item.main=false;await put(item);await list();}
   if(d.ref){
    if(!key)return say('Informe a espécie da ave.');
    if(!item.blob)return say('A gravação original está indisponível.');
    const panel=q('[data-reference-form]');panel.hidden=false;
    panel.innerHTML=`<h4>Usar gravação como referência</h4><form>
     <label>Nome da referência<input name="desc" required maxlength="80" value="${esc(item.desc||'')}"></label>
     <label>Perfil<input name="profile" required maxlength="80" value="padrão"></label>
     <label>Responsável pelo cadastro<input name="by" required maxlength="80"></label>
     <label>Tipo<select name="type"><option value="extra">Complementar</option><option value="main">Principal</option></select></label>
     <div class="actions"><button type="button" class="btn secondary" data-ref-cancel>Cancelar</button>
     <button type="submit" class="btn">Salvar referência</button></div>
     <p role="status" data-ref-status></p></form>`;
    const form=panel.querySelector('form'),submit=form.querySelector('[type=submit]');
    form.querySelector('[data-ref-cancel]').onclick=()=>{if(!submit.disabled){panel.hidden=true;panel.replaceChildren();b.focus();}};
    form.onsubmit=async event=>{
     event.preventDefault();
     const {desc,profile,by,type}=Object.fromEntries(new FormData(form));
     const feedback=form.querySelector('[data-ref-status]');
     if(![desc,profile,by].every(value=>value.trim())){feedback.textContent='Preencha nome, perfil e responsável.';return;}
     if(submit.disabled)return;
     submit.disabled=true;
     const ref={id:crypto.randomUUID(),kind:'ref',species:key,desc:desc.trim(),profile:profile.trim(),by:by.trim(),main:type==='main',active:true,at:new Date().toISOString(),blob:item.blob};
     try{
      await tx('readwrite',store=>{
       const request=store.getAll();
       request.onsuccess=()=>{
        if(ref.main)for(const old of request.result)if(old.kind==='ref'&&old.main&&old.species===key&&old.profile===ref.profile)store.put({...old,main:false});
        store.add(ref);
       };
       return request;
      });
     }catch(error){feedback.textContent='Não foi possível salvar a referência: '+error.message;submit.disabled=false;return;}
     panel.hidden=true;panel.replaceChildren();
     if(ref.main)chosenMain=ref.id;
     try{await list();view(false);say('Referência cadastrada.');}
     catch{say('Referência cadastrada. Reabra o painel para atualizar a lista.');}
    };
    form.elements.desc.focus();
   }
  }catch(err){warn(err.name==='NotAllowedError'?'Microfone bloqueado. Libere a permissão no navegador ou importe um arquivo.':'Erro: '+err.message);}
 });
 root.addEventListener('change',e=>{if(e.target.name==='ca-main')chosenMain=e.target.dataset.use;});
 q('[data-file]').onchange=e=>{const f=e.target.files[0];e.target.value='';if(!f)return;if(saving||openingMicrophone||analysis||(recorder&&recorder.state!=='inactive'))return say('Aguarde a operação atual antes de importar.');review(f);};
 const cleanup=new MutationObserver(()=>{
  if(root.isConnected)return;
  cleanup.disconnect();analysis?.abort();if(recorder&&recorder.state!=='inactive')recorder.stop();stopMicrophone?.();resetDraft();releaseEvolution?.();urls.splice(0).forEach(URL.revokeObjectURL);
  if(outUrl)URL.revokeObjectURL(outUrl);
 });
 cleanup.observe(document.body,{childList:true,subtree:true});
 if(app.history)view(true);
 list().catch(e=>say('Armazenamento indisponível: '+e.message));
}
globalThis.cantoAudio={open:openPanel,openCopies,
 downloadBackup:account=>exportAudio(account),
 clearAccount:account=>tx('readwrite',store=>store.clear(),account)};

})();
