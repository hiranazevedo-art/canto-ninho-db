const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const url=process.env.CANTO_URL||'http://127.0.0.1:8774';
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
 try{
  for(const [width,height,mobile] of [[1440,900,false],[390,844,true],[320,740,true]]){
   const context=await browser.newContext({viewport:{width,height},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'});
   await context.route('**/api/**',route=>route.fulfill(route.request().url().endsWith('/account')?{json:{account:'owner'}}:{status:503,json:{}}));
   await context.addInitScript(()=>{
    const key='caboclinho_manager_v04';
    if(localStorage.getItem(key))return;
    const bird={id:'test',name:'SAFIRA',scientific:'Cyanoloxia brissonii',ring:'BR 000123',sex:'MACHO'};
    localStorage.setItem(key,JSON.stringify({version:4,settings:{setupComplete:true,owner:'CRIADOR EXEMPLO',name:'CRIADOURO BOA VISTA'},birds:[bird,{...bird,id:'other',name:'TIZIU',ring:'BR 000124'}],
     facilities:[{id:'gaiola-teste',type:'GAIOLA',name:'GAIOLA 07'}],transfers:[{id:'occupation',bird:'test',facility:'gaiola-teste',start:'2026-01-01'}]}));
   });
   const p=await context.newPage();
   p.setDefaultTimeout(6000);
   const errors=[];
   p.on('pageerror',error=>errors.push(error.message));
   const hit=locator=>mobile?locator.tap():locator.click();
   const openPlantel=async()=>{
    await p.goto(url);
    if(mobile)await hit(p.locator('#mobileMore'));
    await hit(p.locator('#navigation [data-page=birds]'));
   };
   await openPlantel();
   await hit(p.locator('[data-open-badges]'));
   const models=p.locator('[name=badgeModel]');
   assert.equal(await models.count(),4);
   const preview=p.locator('.badge-preview');
   const download=p.locator('#badgeDownload');
   assert.equal(await p.locator('#badgeBird').inputValue(),'test');
   for(const [key,w,h] of [['classic',100,70],['photo',100,70],['compact',70,40],['qr',100,60]]){
    await hit(p.locator('.badge-model').filter({has:p.locator('[value='+key+'][name=badgeModel]')}));
    await preview.waitFor();
    assert.equal(await preview.getAttribute('width'),String(w*12));
    assert.equal(await preview.getAttribute('height'),String(h*12));
    assert.ok(await preview.evaluate(el=>el.getBoundingClientRect().right<=innerWidth));
    const pending=p.waitForEvent('download');
    await hit(download);
    const file=await pending;
    const path=await file.path();
    assert.equal(file.suggestedFilename(),'cracha-safira'+(key==='classic'?'':'-'+key)+'.pdf');
    const meta=execFileSync('pdfinfo',[path],{encoding:'utf8'});
    const size=meta.match(/Page size:\s+([\d.]+) x ([\d.]+)/);
    assert.ok(Math.abs(Number(size[1])*25.4/72-w)<.02);
    assert.ok(Math.abs(Number(size[2])*25.4/72-h)<.02);
    assert.match(execFileSync('pdftotext',[path,'-'],{encoding:'utf8'}),/BR 000123/);
    if(key==='qr'){
     const pdfImage=execFileSync('pdftoppm',['-r','250','-singlefile','-png',path]).toString('base64');
     const pdfCode=await p.evaluate(async data=>{
      const image=new Image();
      image.src='data:image/png;base64,'+data;
      await image.decode();
      const canvas=document.createElement('canvas');
      canvas.width=image.width;
      canvas.height=image.height;
      const ctx=canvas.getContext('2d');
      ctx.drawImage(image,0,0);
      const pixels=ctx.getImageData(0,0,image.width,image.height);
      return window.jsQR(pixels.data,pixels.width,pixels.height)?.data;
     },pdfImage);
     assert.equal(pdfCode,url+'/#gaiola=gaiola-teste');
    }
   }
   const link=await preview.evaluate(canvas=>{
    const c=canvas.getContext('2d');
    const image=c.getImageData(62*12,15*12,34*12,34*12);
    return window.jsQR(image.data,image.width,image.height)?.data;
   });
   assert.equal(link,url+'/#gaiola=gaiola-teste');
   await hit(p.locator('#badgeFavorite'));
   await p.locator('#badgeBird').selectOption('other');
   assert.equal(await p.locator('[value=qr][name=badgeModel]').isDisabled(),true);
   assert.equal(await p.locator('[name=badgeModel]:checked').inputValue(),'classic');
   await p.keyboard.press('Escape');
   await openPlantel();
   await hit(p.locator('[data-profile-bird=test]:visible'));
   await hit(p.locator('[data-bird-badge=test]'));
   assert.equal(await p.locator('#badgeBird').inputValue(),'test');
   assert.equal(await p.locator('[name=badgeModel]:checked').inputValue(),'qr');
   await p.goto(link);
   await p.getByRole('dialog',{name:'Ficha de gaiola'}).getByText('GAIOLA 07',{exact:true}).waitFor();
   assert.deepEqual(errors,[]);
   console.log(width+' × '+height+' | 4 modelos, PDFs, QR decodificado, favorito e acesso pela ficha aprovados');
   await context.close();
  }
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
