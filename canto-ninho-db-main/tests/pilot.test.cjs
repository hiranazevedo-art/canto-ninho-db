const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { join, resolve, extname } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createContext, runInContext } = require('node:vm');
const { createECDH, randomBytes } = require('node:crypto');
const { chromium } = require('playwright');
const webPush = require('../push-worker/node_modules/web-push');

const root = resolve(__dirname, '..');
const source = name => readFileSync(join(root, name), 'utf8');
const secret = 'local-pilot-test-secret-not-for-production';
const password = 'senha exclusiva do proprietário';
const pilotPassword = 'senha exclusiva de quem recebeu o convite';
const taskDay = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Fortaleza' });
const legacyData = { version: 4, settings: { name: 'CRIADOURO LEGADO', setupComplete: true }, audit: [],
 birds: [{ id: 'ave-legada', name: 'AVE EXCLUSIVA LEGADA' }] };
const sqlite = new DatabaseSync(':memory:');
const DB = {
 prepare(sql) {
  const prepare = args => {
   const stmt = sqlite.prepare(sql);
   return {
    bind: (...bound) => prepare(bound),
    first: () => stmt.get(...args) || null,
    all: () => ({ results: stmt.all(...args) }),
    run: () => ({ meta: { changes: stmt.run(...args).changes } }),
    execute: () => /^SELECT\b/i.test(sql.trim()) ? { results: stmt.all(...args) } : { meta: { changes: stmt.run(...args).changes } }
   };
  };
  return prepare([]);
 },
 async batch(statements) {
  sqlite.exec('BEGIN');
  try {
   const results = [];
   for (const statement of statements) results.push(statement.execute());
   sqlite.exec('COMMIT');
   return results;
  } catch (error) {
   sqlite.exec('ROLLBACK');
   throw error;
  }
 }
};
async function main() {
 const { derive, sign } = await import('../functions/api/_security.js');
 const { pushDeviceId } = await import('../functions/lib/push-subscription.js');
 const handlers = Object.fromEntries(await Promise.all(['account', 'data', 'push'].map(async name =>
  [name, (await import('../functions/api/' + name + '.js')).onRequest])));
 const salt = '0123456789abcdef0123456789abcdef';
 const legacyHash = await derive(password, salt, 180000);
 sqlite.exec(source('schema.sql'));
 for (const file of ['001_records.sql', '002_tournament_relations.sql', '003_web_push.sql']) {
  sqlite.exec(source('migrations/' + file));
 }
 sqlite.prepare('INSERT INTO accounts(id,password_salt,password_hash) VALUES (?,?,?)').run('owner', salt, legacyHash);
 const legacyRows = { ...legacyData, ...Object.fromEntries(globalThis.CantoSync.collections.map(name =>
  [name, legacyData[name] || []])) };
 legacyRows.birds=[
  {...legacyData.birds[0],father:'former-parent'},
  {id:'former-parent',name:'PAI FORA DO PLANTEL',exit:{date:'2026-11-01',reason:'Óbito'}},
  {id:'sold-bird',name:'AVE VENDIDA'}
 ];
 legacyRows.revenues=[{id:'sale',kind:'bird',itemId:'sold-bird',deliveryDate:'2026-11-01'}];
 legacyRows.facilities=[
  {id:'carrier-one',name:'GAIOLA DE TRANSPORTE 1',type:'GAIOLA'},
  {id:'individual-ten',name:'GAIOLA INDIVIDUAL 10',type:'GAIOLA'},
  {id:'individual-two',name:'GAIOLA INDIVIDUAL 2',type:'GAIOLA'}
 ];
 sqlite.prepare('INSERT INTO snapshots(owner_id,revision,payload) VALUES (?,?,?)').run('owner', 7, JSON.stringify(legacyRows));
 sqlite.exec(source('migrations/004_pilot_invites.sql'));
 sqlite.exec(source('migrations/004_pilot_invites.sql'));
 const { default: pushWorker } = await import('../push-worker/worker.js');
 const deliveries = [];
 const actualFetch = globalThis.fetch;
 globalThis.fetch = async (input, options) => {
  if (typeof input === 'string' && input.startsWith('https://fcm.googleapis.com/fcm/send/')) {
   assert.equal(options.method, 'POST');
   assert.ok(options.body.length > 0);
   deliveries.push(input);
   return new Response(null, { status: 201 });
  }
  return actualFetch(input, options);
 };
 const vapid = webPush.generateVAPIDKeys();
 const pushEnv = { DB, VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey,
  VAPID_SUBJECT: 'mailto:pilot-test@example.com' };
 const env = { DB, SESSION_SECRET: secret, PUSH: {
  fetch: (url, options) => pushWorker.fetch(new Request(url, options), pushEnv)
 } };
 const mime = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.webmanifest':'application/manifest+json' };
 const server = createServer(async (req, res) => {
  try {
   const url = new URL(req.url, 'http://' + req.headers.host);
   const handler = handlers[url.pathname.split('/')[2]];
   if (url.pathname.startsWith('/api/') && handler) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = new Request(url, { method: req.method, headers: req.headers,
     body: ['GET','HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
    const response = await handler({ request, env });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    return res.end(Buffer.from(await response.arrayBuffer()));
   }
   const file = join(root, 'public', url.pathname === '/' ? 'index.html' : url.pathname);
   res.setHeader('content-type', mime[extname(file)] || 'application/octet-stream');
   return res.end(readFileSync(file));
  } catch (error) {
   res.writeHead(error.code === 'ENOENT' ? 404 : 500);
   res.end(String(error));
  }
 });
 await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
 const origin = 'http://127.0.0.1:' + server.address().port;
 let browser;
 try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('dialog', dialog => dialog.accept());
  await page.goto(origin);
  await page.evaluate(data => localStorage.setItem('caboclinho_manager_v04', JSON.stringify(data)), legacyRows);
  const appReady = async tab => {
   await tab.locator('.app').waitFor({ state: 'visible' });
   try { await tab.locator('#cloudButton[data-status=synced]').waitFor({ timeout: 10000 }); }
   catch (error) {
    const status = await tab.locator('#cloudButton').textContent();
    const content = await tab.locator('#content').textContent();
    throw new Error('Sincronização: ' + status + ' | ' + content.slice(0, 200), { cause: error });
   }
  };
  const login = async (login = '', tab = page) => {
   if (login) await tab.locator('#cloudLogin').fill(login);
   await tab.locator('#cloudPassword').fill(login ? pilotPassword : password);
   await tab.locator('#cloudForm [type=submit]').click();
   await appReady(tab);
  };
  const api = async (name, action, account, extra = {}, tab = page) => tab.evaluate(
   async ({ name, action, account, extra }) => {
    const response = await fetch('/api/' + name, {
     method: action ? 'POST' : 'GET',
     headers: { ...(account ? { 'x-canto-account': account } : {}), 'content-type': 'application/json' },
     body: action ? JSON.stringify({ action, ...extra }) : undefined
    });
    return { status: response.status, data: await response.json() };
   }, { name, action, account, extra });
  const signOut = async () => {
   await page.locator('#cloudButton').click();
   await page.locator('#cloudLogout').click();
   await page.locator('.app').waitFor({ state: 'hidden' });
   await page.locator('#cloudForm').waitFor();
  };
  await login();
  assert.equal((await api('data', null, 'owner')).data.data.birds[0].name, legacyData.birds[0].name);
  await page.locator('#navigation [data-page="tree"]').click();
  const choices=page.locator('#treeSelect option');
  assert.deepEqual(await choices.evaluateAll(options=>options.map(option=>option.value)),['','ave-legada']);
  await page.getByText('PAI FORA DO PLANTEL',{exact:true}).first().waitFor();
  assert.deepEqual(await page.locator('.pedigree-parents h4').allTextContents(),['Ramo paterno','Ramo materno']);
  assert.equal(await page.getByRole('button',{name:'Baixar pedigree em PDF'}).count(),1);
  await page.locator('#navigation [data-page="settings"]').click();
  assert.equal(await page.locator('input[name=appPalette]').count(),10);
  const paletteIds=await page.locator('input[name=appPalette]').evaluateAll(inputs=>inputs.map(input=>input.value));
  for(const paletteId of paletteIds){
   await page.locator(`input[name=appPalette][value=${paletteId}]`).check();
   await page.locator('#navigation [data-page="tasks"]').click();
   await page.locator('[data-action="new:tasks"]').click();
   for(const width of [1280,390]){
    await page.setViewportSize({width,height:820});
    const colors=await page.evaluate(()=>{
     const probe=document.createElement('span');
     document.body.append(probe);
     function color(variable){
      probe.style.color=`var(${variable})`;
      return getComputedStyle(probe).color;
     }
     const header=getComputedStyle(document.querySelector('.data-table th'));
     const picker=getComputedStyle(document.querySelector('#recordForm select'));
     const result={
      headerColor:header.color, accent:color('--accent'),
      headerFill:header.backgroundColor, expectedFill:color('--table-header'),
      fieldBorder:picker.borderTopColor, expectedBorder:color('--control-border')
     };
     probe.remove();
     return result;
    });
    assert.equal(colors.headerColor,colors.accent,paletteId);
    assert.equal(colors.headerFill,colors.expectedFill,paletteId);
    assert.equal(colors.fieldBorder,colors.expectedBorder,paletteId);
    if(paletteId==='slate')assert.equal(colors.headerFill,'rgb(232, 238, 242)');
   }
   await page.setViewportSize({width:1280,height:820});
   await page.locator('#modalRoot button.close').click();
   await page.locator('#navigation [data-page="settings"]').click();
  }
  await page.locator('input[name=appPalette][value=petroleum]').check();
  await appReady(page);
  await page.reload();
  await appReady(page);
  assert.equal(await page.locator('html').getAttribute('data-app-palette'),'petroleum');
  await page.locator('#navigation [data-page="tree"]').click();
  const pedigree=page.locator('.pedigree-visual');
  const readLayout=()=>pedigree.evaluate(el=>{
   const [paternal,maternal]=el.querySelectorAll('.pedigree-parent');
   return {
    fits:el.scrollWidth<=el.clientWidth+1,
    sideBySide:paternal.offsetTop===maternal.offsetTop,
    paternal:getComputedStyle(paternal).backgroundColor,
    maternal:getComputedStyle(maternal).backgroundColor,
    accent:getComputedStyle(el.querySelector('.pedigree-root')).borderTopColor
   };
  });
  const desktop=await readLayout();
  assert.equal(desktop.fits,true);
  assert.equal(desktop.sideBySide,true);
  assert.equal(desktop.paternal,desktop.maternal);
  assert.equal(desktop.accent,'rgb(23, 73, 83)');
  for(const width of [360,390]){
   await page.setViewportSize({width,height:820});
   const mobile=await readLayout();
   assert.equal(mobile.fits,true);
   assert.equal(mobile.sideBySide,true);
  }
  await page.setViewportSize({width:1280,height:820});
  await page.locator('#navigation [data-page="birds"]').click();
  await page.locator('[data-action="new:birds"]').click();
  assert.equal(await page.locator('#recordForm #birdCageSearch').count(),0);
  await page.getByLabel('Gaiola atual (opcional)').selectOption('carrier-one');
  await page.locator('#recordForm [name=name]').fill('AVE NOVA DE TESTE');
  await page.locator('#recordForm [name=scientific]').fill('Sporophila bouvreuil');
  await page.locator('#recordForm [type=submit]').click();
  await page.locator('#recordForm').waitFor({state:'detached'});
  await appReady(page);
  const registered=(await api('data',null,'owner')).data.data;
  const bird=registered.birds.find(row=>row.name==='AVE NOVA DE TESTE');
  assert.ok(bird);
  assert.ok(registered.transfers.some(row=>row.bird===bird.id&&row.facility==='carrier-one'&&!row.end));
  await page.locator(`[data-edit="birds"][data-id="${bird.id}"]`).click();
  await page.getByLabel('Buscar gaiola').waitFor();
  assert.equal(await page.getByLabel('Gaiola atual (opcional)').inputValue(),'carrier-one');
  await page.locator('#modalRoot button.close').click();
  for (const width of [360,390,1280]) {
   await page.setViewportSize({width,height:820});
   const target=page.locator('#navigation [data-page="facilities"]');
   if(width<761)await page.locator('#menuBtn').click();
   await target.click();
   const group=page.getByRole('table',{name:'Gaiolas individuais'});
   assert.deepEqual(await group.locator('tbody td:first-child').allTextContents(),
    ['GAIOLA INDIVIDUAL 2','GAIOLA INDIVIDUAL 10']);
   const layout=await group.evaluate(el=>({
    row:getComputedStyle(el.tBodies[0].rows[0]).display,
    fits:el.parentElement.scrollWidth<=el.parentElement.clientWidth+1
   }));
   assert.deepEqual(layout,{row:width<761?'grid':'table-row',fits:true});
   await page.getByRole('searchbox',{name:'Buscar por instalação ou ave'}).fill('TRANSPORTE');
   assert.equal(await group.count(),0);
   await page.getByRole('searchbox',{name:'Buscar por instalação ou ave'}).fill('');
  }
  const overlapping=await page.evaluate(async()=>{
   const headers={'x-canto-account':'owner','content-type':'application/json'};
   const {revision}=await (await fetch('/api/data',{headers})).json();
   const changes=['first','second'].map(id=>({collection:'transfers',id,
    value:{id,bird:'ave-legada',facility:'individual-two',start:'2026-11-01',end:'2026-11-02'}}));
   const response=await fetch('/api/data',{method:'PATCH',headers,
    body:JSON.stringify({revision,operationId:'overlap-test',changes})});
   return {status:response.status,data:await response.json()};
  });
  assert.equal(overlapping.status,422);
  assert.match(overlapping.data.error,/ocupação/);
  assert.equal((await api('data',null,'owner')).data.data.transfers.length,registered.transfers.length);
  const navigateAgenda=tab=>tab.locator('#navigation [data-page="events"]').click();
  const saveEvent=async(tab,title,eventId)=>{
   const button=eventId?`[data-edit="events"][data-id="${eventId}"]`:'[data-action="new:events"]';
   await tab.locator(button).click();
   await tab.locator('#recordForm [name=title]').fill(title);
   if(!eventId)await tab.locator('#recordForm [name=date]').fill(taskDay);
   await tab.locator('#recordForm [type=submit]').click();
   await tab.locator('#recordForm').waitFor({state:'detached'});
  };
  await navigateAgenda(page);
  await saveEvent(page,'COMPROMISSO ORIGINAL');
  await appReady(page);
  const eventId=(await api('data',null,'owner')).data.data.events[0].id;
  const otherContext=await browser.newContext();
  try {
   const other=await otherContext.newPage();
   other.on('pageerror',error=>pageErrors.push(error.message));
   other.on('dialog',dialog=>dialog.accept());
   await other.goto(origin);
   await login('',other);
   await navigateAgenda(other);
   await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
   await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));
   await context.setOffline(true);
   await page.reload();
   await page.locator('.app').waitFor({state:'visible'});
   await navigateAgenda(page);
   await saveEvent(page,'COMPROMISSO LOCAL',eventId);
   await saveEvent(page,'OUTRO COMPROMISSO LOCAL');
   await saveEvent(other,'COMPROMISSO NUVEM',eventId);
   await appReady(other);
   await context.setOffline(false);
   await page.locator('#cloudButton[data-status=conflict]').waitFor();
   await page.locator('#cloudButton').click();
   await page.getByRole('button',{name:'Revisar fichas em conflito'}).click();
   await page.getByText('COMPROMISSO LOCAL',{exact:false}).last().waitFor();
   await page.getByText('COMPROMISSO NUVEM',{exact:false}).last().waitFor();
   await page.getByRole('radio',{name:'Neste aparelho'}).check();
   await page.getByRole('button',{name:'Aplicar escolhas'}).click();
   await appReady(page);
   const result=(await api('data',null,'owner')).data.data.events;
   assert.deepEqual(result.map(event=>event.title).sort(),['COMPROMISSO LOCAL','OUTRO COMPROMISSO LOCAL']);
  } finally {
   await context.setOffline(false);
   await otherContext.close();
  }
  await page.locator('#cloudButton').click();
  await page.locator('#cloudInvites').click();
  async function createInvite(login) {
   await page.locator('#pilotLogin').fill(login);
   await page.locator('#pilotInviteForm [type=submit]').click();
   return page.getByRole('textbox', { name: 'Link do convite' }).inputValue();
  }
  const invitation = await createInvite('criadouro-teste');
  const second = await createInvite('criadouro-dois');
  await createInvite('criadouro-tres');
  assert.equal((await api('account', 'createInvite', 'owner', { login: 'criadouro-quatro' })).status, 409);
  assert.notEqual(invitation, second);
  const token = new URL(invitation).hash.slice('#convite='.length);
  assert.notEqual(sqlite.prepare('SELECT token_hash FROM pilot_invites WHERE login=?').get('criadouro-teste').token_hash, token);
  await page.locator('#pilotBack').click();
  await page.locator('#cloudDone').click();
  const secondTab = await context.newPage();
  await secondTab.goto(origin);
  await appReady(secondTab);
  const endpoint = 'https://fcm.googleapis.com/fcm/send/browser-owner';
  const keyPair = createECDH('prime256v1');
  keyPair.generateKeys();
  const keys = { p256dh: keyPair.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') };
  const device = await pushDeviceId(endpoint);
  assert.equal((await api('push', 'enable', 'owner', { endpoint, keys })).status, 200);
  assert.equal((await api('push', 'test', 'owner', { endpoint })).status, 200);
  const otherOwnerEndpoint = 'https://fcm.googleapis.com/fcm/send/owner-other-device';
  assert.equal((await api('push', 'enable', 'owner', { endpoint: otherOwnerEndpoint, keys })).status, 200);
  // Execute the real service worker push handlers with a simulated browser subscription.
  let currentEndpoint = endpoint;
  const shown = [];
  const locations = [];
  const workerEvents = {};
  const realm = createContext({ URL, TextEncoder, AbortSignal, crypto, fetch: async (url, options) => {
   const response = await api('push', 'status', options.headers['x-canto-account'], JSON.parse(options.body));
   return Response.json(response.data, { status: response.status });
  }, self: { navigator: {}, location: { origin }, addEventListener: (name, handler) => { workerEvents[name] = handler; },
   registration: { scope: origin + '/', pushManager: { getSubscription: async () => ({ endpoint: currentEndpoint }) },
    showNotification: async (title, options) => shown.push({ title, ...options }) },
   clients: { matchAll: async () => [], openWindow: async url => locations.push(url) } } });
  runInContext(source('public/sw.js'), realm);
  async function push(account, device, hash) {
   let done;
   workerEvents.push({ data: { json: () => ({ account, device, hash }) }, waitUntil: promise => { done = promise; } });
   await done;
  }
  await push('owner', device, 'lembrete=agenda');
  assert.equal(shown.length, 1);
  assert.equal(shown[0].body, 'Você tem um lembrete. Consulte a Agenda.');
  // Make logout see the same endpoint the simulated push service registered.
  await page.evaluate(endpoint => {
   const original = PushManager.prototype.getSubscription;
   PushManager.prototype.getSubscription = async function () {
    return (await original.call(this)) || { endpoint, unsubscribe: async () => true };
   };
  }, endpoint);
  await signOut();
  await secondTab.locator('.app').waitFor({ state: 'hidden' });
  await secondTab.locator('#cloudLogin').waitFor();
  await secondTab.close();
  assert.equal(sqlite.prepare('SELECT count(*) AS count FROM push_subscriptions WHERE owner_id=?').get('owner').count, 1);
  assert.equal(sqlite.prepare('SELECT endpoint FROM push_subscriptions WHERE owner_id=?').get('owner').endpoint, otherOwnerEndpoint);
  await page.goto(invitation);
  await page.locator('#cloudPassword').fill(pilotPassword);
  await page.locator('#cloudConfirm').fill(pilotPassword);
  await page.locator('#cloudForm [type=submit]').click();
  await appReady(page);
  const pilot = 'pilot:criadouro-teste';
  assert.equal((await api('data', null, pilot)).data.revision, 0);
  assert.equal((await api('data', null, 'owner')).status, 401);
  assert.equal((await api('data', null, null)).status, 401);
  assert.equal((await api('account', 'createInvite', pilot, { login: 'sem-acesso' })).status, 403);
  await page.locator('#navigation [data-page="tasks"]').click();
  await page.locator('[data-action="new:tasks"]').click();
  await page.locator('#recordForm [name="name"]').selectOption('LIMPEZA DAS GAIOLAS');
  await page.locator('#recordForm [name="date"]').fill(taskDay);
  const upload = page.waitForResponse(r => r.url() === origin + '/api/data' && r.request().method() === 'PUT');
  await page.locator('#recordForm [type=submit], #recordForm button:not([type])').first().click();
  await page.locator('#recordForm').waitFor({ state: 'detached' });
  assert.equal((await upload).status(), 200);
  assert.ok((await api('data', null, pilot)).data.data.tasks.some(item => item.name === 'LIMPEZA DAS GAIOLAS'));
  await appReady(page);
  await page.reload();
  await appReady(page);
  await page.locator('#navigation [data-page="tasks"]').click();
  await page.getByText('LIMPEZA DAS GAIOLAS', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 8000 });

  const pilotEndpoint = 'https://fcm.googleapis.com/fcm/send/browser-pilot';
  const pilotDevice = await pushDeviceId(pilotEndpoint);
  assert.equal((await api('push', 'enable', pilot, { endpoint: pilotEndpoint, keys })).status, 200);
  assert.equal((await api('push', 'test', pilot, { endpoint })).status, 409);
  assert.equal((await api('push', 'test', pilot, { endpoint: pilotEndpoint })).status, 200);
  await push('owner', device, 'lembrete=agenda'); // Delayed delivery from the previous account.
  assert.equal(shown.length, 1);
  let clicked;
  workerEvents.notificationclick({ notification: { data: shown[0].data, close() {} }, waitUntil: promise => { clicked = promise; } });
  await clicked;
  assert.deepEqual(locations, []);
  currentEndpoint = pilotEndpoint;
  await push(pilot, pilotDevice, 'lembrete=teste');
  assert.equal(shown.length, 2);
  assert.deepEqual(deliveries, [endpoint, pilotEndpoint]);
  let scheduled;
  await pushWorker.scheduled({ scheduledTime: Date.parse(taskDay + 'T15:00:00Z') }, pushEnv, {
   waitUntil(promise) { scheduled = promise; }
  });
  await scheduled;
  assert.deepEqual(deliveries, [endpoint, pilotEndpoint, pilotEndpoint]);
  assert.deepEqual(sqlite.prepare('SELECT DISTINCT owner_id FROM push_deliveries').all().map(row => row.owner_id), [pilot]);

  await signOut();
  await page.goto(invitation);
  await page.locator('#cloudPassword').fill(pilotPassword);
  await page.locator('#cloudConfirm').fill(pilotPassword);
  await page.locator('#cloudForm [type=submit]').click();
  await page.locator('#cloudError').getByText(/já utilizado/).waitFor();
  await page.goto(origin);
  await login();
  assert.equal((await api('data', null, 'owner')).data.data.birds[0].name, legacyData.birds[0].name);
  assert.equal((await api('data', null, 'owner')).data.data.tasks.length, 0);
  await signOut();
  await page.goto(origin);
  assert.equal((await api('account', 'login', null, { login: 'criadouro-teste', password })).status, 401);
  await login('criadouro-teste');
  assert.equal((await api('data', null, pilot)).data.data.tasks[0].name, 'LIMPEZA DAS GAIOLAS');
  assert.equal((await api('data', null, pilot)).data.data.birds.length, 0);

  const concurrentToken = new URL(second).hash.slice('#convite='.length);
  const redeem = () => fetch(origin + '/api/account', { method: 'POST',
   headers: { 'content-type': 'application/json' },
   body: JSON.stringify({ action: 'redeem', token: concurrentToken, password }) });
  const results = await Promise.all([redeem(), redeem()]);
  assert.equal(results.filter(r => r.status === 201).length, 1);
  assert.ok(results.some(r => [400, 409].includes(r.status)));
  const third = sqlite.prepare('SELECT login FROM pilot_invites WHERE login=?').get('criadouro-tres').login;
  sqlite.prepare('UPDATE pilot_invites SET expires_at=0 WHERE login=?').run(third);
  const ownerToken = await sign(secret, 'owner');
  const renewed = await fetch(origin + '/api/account', { method: 'POST',
   headers: { 'content-type': 'application/json', authorization: 'Bearer ' + ownerToken },
   body: JSON.stringify({ action: 'createInvite', login: third }) });
  assert.equal(renewed.status, 201);
  assert.equal(sqlite.prepare('SELECT password_hash FROM accounts WHERE id=?').get('owner').password_hash, legacyHash);
  const change = (collection, id, values) => ({
   collection, id, value: values === null ? null : collection === 'settings' ? values : { id, ...values }
  });
  const write = (method, body) => page.evaluate(async ({ method, body, pilot }) => {
   const response = await fetch('/api/data', { method,
    headers: { 'x-canto-account': pilot, 'content-type': 'application/json' }, body: JSON.stringify(body) });
   return { status: response.status, data: await response.json() };
  }, { method, body, pilot });
  const readPilot = async () => (await api('data', null, pilot)).data;
  let snapshot = await readPilot();
  const pair = { male: 'blue-male', female: 'blue-female', start: taskDay };
  const species = 'cyanoloxia brissonii';
  const seed = [
   change('settings', 'appPalette', 'sage'),
   change('settings', 'speciesFeatured', species),
   change('settings', 'speciesSelected', [species]),
   change('birds', pair.male, { name: 'AZUL', sex: 'MACHO', scientific: 'Cyanoloxia brissonii' }),
   change('birds', pair.female, { name: 'SAFIRA', sex: 'FÊMEA', scientific: 'Cyanoloxia brissonii' }),
   change('couples', 'mistaken-pair', pair),
   change('couples', 'linked-pair', pair),
   change('seasons', 'season', { name: 'TEMPORADA TESTE', couple: 'LINKED-PAIR', start: taskDay }),
   change('attempts', 'attempt', { season: 'season', start: taskDay }),
   change('nests', 'nest', { name: 'NINHADA TESTE', attempt: 'attempt', date: taskDay }),
   change('eggs', 'egg', { name: 'OVO TESTE', nest: 'nest', date: taskDay }),
   change('chicks', 'chick', { name: 'FILHOTE TESTE', egg: 'egg', date: taskDay }),
   change('events', 'pair-event', { title: 'AGENDA REPRODUTIVA', sourceNest: 'nest', date: taskDay })
  ];
  assert.equal((await write('PATCH', { revision: snapshot.revision, operationId: 'pairs-seed', changes: seed })).status, 200);
  await page.reload();
  await appReady(page);

  for (const viewport of [360, 390, 1280]) {
   await page.setViewportSize({ width: viewport, height: 820 });
   await page.locator('#speciesHeroImage').evaluate(image => image.decode());
   const layout = await page.evaluate(() => {
    const hero = document.querySelector('.hero'), image = document.querySelector('#speciesHeroImage');
    const rect = image.getBoundingClientRect(), banner = hero.getBoundingClientRect();
    const fill = selector => getComputedStyle(document.querySelector(selector)).backgroundColor;
    return {
     fits: document.documentElement.scrollWidth === innerWidth,
     fillsWidth: Math.abs(rect.width - banner.width) < 1,
     preservesAspect: Math.abs(rect.height - rect.width * image.naturalHeight / image.naturalWidth) < 1,
     photo: image.getAttribute('src'), fit: getComputedStyle(image).objectFit,
     photoBackground: fill('#speciesHeroImage'), hero: fill('.hero'), button: fill('.hero .btn'),
     top: fill('.topbar'), bottom: fill('.mobile-nav'),
     meta: document.querySelector('meta[name="theme-color"]').content,
     mobileNavVisible: !!document.querySelector('.mobile-nav').getClientRects().length
    };
   });
   assert.equal(layout.fits, true, `largura ${viewport}`);
   assert.equal(layout.photo, './images/azulao.png');
   assert.equal(layout.hero, 'rgb(224, 233, 220)');
   assert.equal(layout.hero, layout.photoBackground);
   assert.equal(layout.button, 'rgb(38, 72, 56)');
   assert.equal(layout.meta, '#264838');
   assert.equal(layout.mobileNavVisible, viewport !== 1280);
   if (viewport !== 1280) {
    assert.ok(layout.fillsWidth && layout.preservesAspect);
    assert.equal(layout.fit, 'cover');
    assert.equal(layout.top, layout.bottom);
   } else {
    assert.equal(layout.fillsWidth, false);
    assert.equal(layout.fit, 'contain');
   }
  }
  const manifest = await (await context.request.get(origin + '/manifest.webmanifest')).json();
  assert.equal(manifest.theme_color, manifest.background_color);

  snapshot = await readPilot();
  for (const changes of [
   [change('couples', 'linked-pair', null)],
   [change('couples', 'linked-pair', null), ...seed.slice(7).map(row => change(row.collection, row.id, null))]
  ]) {
   const rejected = await write('PATCH', { revision: snapshot.revision, operationId: 'pairs-blocked', changes });
   assert.equal(rejected.status, 422);
   assert.match(rejected.data.error, /temporadas.*TEMPORADA TESTE.*tentativas.*ninhadas.*ovos.*filhotes/);
   assert.match(rejected.data.error, /eventos da Agenda/);
  }
  const restored = { ...snapshot.data, couples: snapshot.data.couples.filter(row => row.id !== 'linked-pair') };
  assert.equal((await write('PUT', { mode: 'restore', revision: snapshot.revision, data: restored })).status, 422);
  for (const [collection,id] of [['seasons','season'],['attempts','attempt'],['nests','nest'],['eggs','egg']]) {
   const rejected=await write('PATCH',{revision:snapshot.revision,operationId:'remove-'+collection,
    changes:[change(collection,id,null)]});
   assert.equal(rejected.status,422);
   assert.equal(rejected.data.reason,'reproduction-link');
  }
  assert.deepEqual(await readPilot(), snapshot);

  await page.setViewportSize({ width: 390, height: 820 });
  await page.locator('#mobileNav [data-page="reproduction"]').click();
  const openPair = id => page.locator(`button.repro-toggle[data-repro-select="${id}"]`).click();
  const detail = page.locator('#reproPairDetails');
  const dialogue = page.getByRole('dialog', { name: 'Excluir casal' });
  await openPair('mistaken-pair');
  await detail.getByRole('button', { name: 'Excluir casal' }).click();
  await dialogue.getByText('AZUL × SAFIRA', { exact: true }).waitFor();
  await dialogue.getByRole('button', { name: 'Cancelar' }).click();
  assert.deepEqual(await readPilot(), snapshot);
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await context.setOffline(true);
  await detail.getByRole('button', { name: 'Excluir casal' }).click();
  await dialogue.getByRole('button', { name: 'Excluir casal' }).click();
  await page.locator('[data-repro-select="mistaken-pair"]').waitFor({ state: 'detached' });
  await page.reload();
  await page.locator('.app').waitFor({ state: 'visible' });
  await page.locator('#mobileNav [data-page="reproduction"]').click();
  await page.locator('button.repro-toggle[data-repro-select="linked-pair"]').waitFor();
  assert.equal(await page.locator('[data-repro-select="mistaken-pair"]').count(), 0);
  await context.setOffline(false);
  await appReady(page);
  const deleted = await readPilot();
  assert.deepEqual(deleted.data.birds, snapshot.data.birds);
  assert.deepEqual(deleted.data.events, snapshot.data.events);
  assert.deepEqual(deleted.data.couples.map(row => row.id), ['linked-pair']);
  assert.deepEqual(deleted.data.audit.slice(snapshot.data.audit.length).map(row => row.action), ['EXCLUIR']);

  await page.reload();
  await appReady(page);
  await page.locator('#mobileNav [data-page="home"]').click();
  assert.equal(await page.locator('.stat').filter({ hasText: 'Casais ativos' }).locator('.number').textContent(), '1');
  await page.locator('#mobileNav [data-page="reproduction"]').click();
  await openPair('linked-pair');
  await detail.getByRole('button', { name: 'Excluir casal' }).click();
  for (const label of ['TEMPORADA TESTE','NINHADA TESTE','OVO TESTE','FILHOTE TESTE','AGENDA REPRODUTIVA']) {
   assert.match(await dialogue.getByRole('alert').textContent(), new RegExp(label));
  }
  assert.equal(await dialogue.getByRole('button', { name: 'Excluir casal' }).count(), 0);
  await dialogue.getByRole('button', { name: 'Voltar' }).click();
  await detail.getByRole('button', { name: 'Encerrar casal' }).click();
  const close = page.getByRole('dialog', { name: 'Encerrar casal' });
  await close.getByRole('button', { name: 'Encerrar casal' }).click();
  await appReady(page);
  const closed = await readPilot();
  assert.equal(closed.data.couples[0].end, taskDay);
  assert.deepEqual(closed.data.eggs, snapshot.data.eggs);
  assert.deepEqual(closed.data.chicks, snapshot.data.chicks);
  assert.equal(closed.data.audit.at(-1).action, 'ENCERRAR');

  const dangling = await write('PATCH', {
   revision: closed.revision, operationId: 'stale-pair-link',
   changes: [change('seasons', 'stale-season', { couple: 'mistaken-pair' })]
  });
  assert.equal(dangling.status, 422);
  await page.reload();
  await appReady(page);
  await page.locator('#mobileNav [data-page="reproduction"]').click();
  await openPair('linked-pair');
  assert.equal(await detail.getByRole('button', { name: 'Encerrar casal' }).count(), 0);
  await page.getByRole('button', { name: 'Histórico e detalhes' }).click();
  await page.locator('[data-sub="seasons"]').click();
  await page.locator('[data-action="new:seasons"]').click();
  const options = await page.locator('#recordForm select[name="couple"] option').evaluateAll(rows => rows.map(row => row.value));
  assert.deepEqual(options, ['', 'linked-pair']);
  await page.getByRole('button', { name: 'Cancelar' }).click();
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.locator('#navigation [data-page="reports"]').click();
  const reportRow = page.getByRole('row').filter({ has: page.getByRole('cell', { name: 'Casais', exact: true }) });
  assert.deepEqual(await reportRow.getByRole('cell').allTextContents(), ['Casais', '1']);
  page.setDefaultTimeout(8000);
  const navigate = async name => page.locator('#navigation [data-page="'+name+'"]').click();
  const management = page.locator('#managementForm');
  const fillManagement = async values => {
   for(const [name,value] of Object.entries(values)){
    const field=management.locator('[name="'+name+'"]');
    if(await field.evaluate(el=>el.tagName==='SELECT'))await field.selectOption(value);
    else await field.fill(value);
   }
  };
  const saveManaged=async()=>{
   await management.locator('[type=submit]').click();
   try{await management.waitFor({state:'detached',timeout:5000});}catch(error){throw new Error(await management.innerText(),{cause:error});}
   await appReady(page);
  };
  await navigate('pairing');
  await page.getByRole('button',{name:'Formar casal'}).click();
  const nextDay=date=>new Date(Date.parse(date)+86400000).toISOString().slice(0,10);
  const closeDay=nextDay(taskDay);
  await fillManagement({male:pair.male,female:pair.female,start:taskDay,end:closeDay,objective:'Acompanhamento'});
  await saveManaged();
  let managed=await readPilot();
  const active=managed.data.couples.find(row=>row.periods?.length);
  assert.equal(active.periods[0].end,closeDay);
  await navigate('events');
  await page.getByText('Início do pareamento',{exact:false}).first().waitFor();
  await navigate('pairing');
  await page.locator('[data-management="pairDetails"][data-id="'+active.id+'"]').click();
  await page.getByRole('button',{name:'Renovar pareamento'}).click();
  const renewal=nextDay(closeDay);
  await fillManagement({start:renewal,end:nextDay(renewal),objective:'Acompanhamento',notes:'Novo período confirmado'});
  await saveManaged();
  managed=await readPilot();
  assert.equal(managed.data.couples.find(row=>row.id===active.id).periods.length,2);

  await navigate('rings');
  await page.locator('[data-action=manageRings]').click();
  const ringMeta={species:'Cyanoloxia brissonii',year:taskDay.slice(0,4),diameter:'3,0',lot:'LOTE TESTE',order:'PEDIDO TESTE',received:taskDay,reference:'Documento fictício'};
  await fillManagement({...ringMeta,codes:'IBAMA ZZ 020001'});
  await saveManaged();
  await page.locator('[data-action=manageRings]').click();
  await fillManagement({...ringMeta,codes:'IBAMA ZZ020001'});
  await management.locator('[type=submit]').click();
  await management.getByRole('alert').filter({hasText:/duplicado/}).waitFor();
  await management.getByRole('button',{name:'Cancelar'}).click();

  await page.getByRole('button',{name:'Anexar PDF de anilhas'}).click();
  const {jsPDF}=require('../public/vendor/jspdf.umd.min.js');
  const documentPDF=new jsPDF();
  documentPDF.text(['Especie: Cyanoloxia brissonii','Lote: LOTE PDF','Ano: '+taskDay.slice(0,4),'Anilha: IBAMA ZZ 020002'],15,20);
  await management.locator('#ringLotPDF').setInputFiles({name:'anilhas-ficticias.pdf',mimeType:'application/pdf',buffer:Buffer.from(documentPDF.output('arraybuffer'))});
  await management.locator('#ringReadPDF').click();
  await management.locator('[data-pdf-ring]').first().waitFor({timeout:12000});
  assert.equal(await management.locator('[data-pdf-ring]').first().isChecked(),false);
  await management.locator('[data-pdf-ring]').first().check();
  await saveManaged();
  managed=await readPilot();
  assert.equal(managed.data.rings.length,2);
  assert.ok(managed.data.ringLots.find(row=>row.attachment?.name==='anilhas-ficticias.pdf').attachment.encoded);
  const stockedRing=managed.data.rings.find(row=>row.code==='IBAMA ZZ 020001');

  await navigate('reproduction');
  await page.locator('[data-sub=reproCards]').click();
  await openPair(active.id);
  await detail.locator('[data-repro-action=eggs]').click();
  const posture=page.locator('#quickReproForm');
  await posture.locator('[name=amount]').fill('2');
  await posture.locator('[type=submit]').click();
  await posture.waitFor({state:'detached'});
  await appReady(page);
  const laid=await readPilot();
  const newNest=laid.data.nests.find(row=>row.id!=='nest');
  assert.ok(newNest);
  const newEggs=laid.data.eggs.filter(row=>row.nest===newNest.id);
  assert.equal(newEggs.length,2);
  await detail.locator('[data-management=ovoscopy][data-id="'+newNest.id+'"]').click();
  await fillManagement({date:taskDay,egg0:'FÉRTIL',egg1:'INFÉRTIL',notes:'Exame fictício'});
  await saveManaged();
  assert.equal((await readPilot()).data.nests.find(row=>row.id===newNest.id).ovoscopy.fertile,1);
  await detail.locator('[data-nest-timing][data-nest-timing="'+newNest.id+'"]').click();
  const timing=page.locator('#nestTimingForm');
  await timing.locator('[name=incubationStart]').fill(taskDay);
  await timing.locator('[name=hatch]').fill('12');
  await timing.getByRole('button',{name:'Salvar datas'}).click();
  await timing.waitFor({state:'detached'});
  await appReady(page);
  assert.equal((await readPilot()).data.nests.find(row=>row.id===newNest.id).incubationStart,taskDay);
  await detail.locator('[data-hatch-egg="'+newEggs[0].id+'"]').click();
  const hatch=page.locator('#eggHatchForm');
  await hatch.locator('[type=submit]').click();
  await hatch.waitFor({state:'detached'});
  await appReady(page);
  const born=(await readPilot()).data.chicks.find(row=>row.egg===newEggs[0].id);
  assert.equal(born.nest,newNest.id);
  assert.equal(born.couple,active.id);

  await navigate('reproduction');
  await page.getByRole('button',{name:'Histórico e detalhes'}).click();
  await page.locator('[data-sub=chicks]').click();
  await page.locator('[data-action="new:chicks"]').click();
  const recordForm=page.locator('#recordForm');
  await recordForm.locator('[name=name]').fill('FILHOTE COM ESTOQUE');
  await recordForm.locator('[name=date]').fill(taskDay);
  await recordForm.locator('[name=nest]').selectOption('nest');
  await recordForm.locator('[name=stockRingId]').selectOption(stockedRing.id);
  await recordForm.locator('[type=submit]').click();
  await recordForm.waitFor({state:'detached',timeout:5000});
  await appReady(page);
  managed=await readPilot();
  const newChick=managed.data.chicks.find(row=>row.name==='FILHOTE COM ESTOQUE');
  assert.ok(newChick);
  assert.equal(managed.data.rings.find(row=>row.id===stockedRing.id).chick,newChick.id);
  assert.equal(managed.data.rings.find(row=>row.id===stockedRing.id).status,'Utilizada');
  await page.locator('[data-action="new:chicks"]').click();
  await recordForm.locator('[name=nest]').selectOption('nest');
  assert.equal(await recordForm.locator('[name=stockRingId] option[value="'+stockedRing.id+'"]').count(),0);
  await recordForm.getByRole('button',{name:'Cancelar'}).click();
  await navigate('tree');
  await page.locator('#treeSelect').selectOption(pair.male);
  await page.locator('.tree-card').filter({hasText:'FILHOTE COM ESTOQUE'}).waitFor();

  await navigate('stock');
  const createProduct=async(quantity,cost='',unit='G')=>{
   await page.getByRole('button',{name:'Cadastrar produto',exact:true}).click();
   await recordForm.locator('[name=category]').selectOption('GRÃOS SECOS E GERMINADOS');
   await recordForm.locator('[name=name]').selectOption('NÍGER');
   await recordForm.locator('[name=unit]').selectOption(unit);
   await recordForm.locator('[name=acquisitionQuantity]').fill(quantity);
   if(cost)await recordForm.locator('[name=cost]').fill(cost);
  };
  const saveProduct=async()=>{
   await recordForm.locator('[type=submit]').click();
   await recordForm.waitFor({state:'detached',timeout:5000});
   await appReady(page);
  };
  const getNiger=async()=>(await readPilot()).data.stock.filter(row=>row.name==='NÍGER');
  await createProduct('0');await saveProduct();
  assert.equal((await getNiger())[0].quantity,0);
  await createProduct('200','800');
  assert.equal(await recordForm.locator('[name=quantity]').inputValue(),'200');
  assert.equal(await recordForm.locator('[name=unitCost]').inputValue(),'4');
  await saveProduct();
  assert.equal((await getNiger())[0].quantity,200);
  await createProduct('0,3','600','KG');await saveProduct();
  const products=await getNiger();
  assert.equal(products.length,1);
  assert.equal(products[0].quantity,500);
  await page.locator('[data-management=product][data-id="'+products[0].id+'"]').click();
  const stockDialog=page.getByRole('dialog',{name:/Estoque · NÍGER/});
  assert.match(await stockDialog.textContent(),/2,80/);
  await stockDialog.getByRole('button',{name:'Registrar consumo'}).click();
  await fillManagement({amount:'100',purpose:'ALIMENTAÇÃO'});
  await saveManaged();
  assert.equal((await getNiger())[0].quantity,400);
  await page.locator('[data-management=product][data-id="'+products[0].id+'"]').click();
  assert.match(await stockDialog.textContent(),/Consumo · ALIMENTAÇÃO/);
  await stockDialog.getByRole('button',{name:'Registrar consumo'}).click();
  await fillManagement({amount:'401',purpose:'ALIMENTAÇÃO'});
  await management.locator('[type=submit]').click();
  await management.getByRole('alert').filter({hasText:/supera o saldo/}).waitFor();
  await management.getByRole('button',{name:'Cancelar'}).click();
  await page.reload();
  await appReady(page);
  assert.equal((await getNiger())[0].quantity,400);
  console.log('PASS: pareamento e renovação, lembretes, cadastro manual, PDF original, vínculo da anilha, árvore e estoque cumulativo.');

  const unlinked=await readPilot();
  assert.equal((await write('PATCH',{revision:unlinked.revision,operationId:'race-seed',
   changes:[change('couples','race-pair',pair)]})).status,200);
  const common=await readPilot();
  const removal=[change('couples','race-pair',null)];
  const addition=[change('seasons','race-season',{couple:'RACE-PAIR',name:'TEMPORADA CONCORRENTE',start:taskDay})];
  const [addResult,deleteResult]=await Promise.all([
   write('PATCH',{revision:common.revision,operationId:'race-add',changes:addition}),
   write('PATCH',{revision:common.revision,operationId:'race-remove',changes:removal})
  ]);
  assert.deepEqual([addResult.status,deleteResult.status].sort(),[200,409]);
  const winner=await readPilot();
  const retry=await write('PATCH',{revision:winner.revision,operationId:'race-retry',
   changes:addResult.status===200?removal:addition});
  assert.equal(retry.status,422);
  assert.equal(retry.data.reason,'couple-link');
  assert.deepEqual(await readPilot(),winner);

  await page.reload();
  await appReady(page);
  const exported=page.waitForEvent('download');
  await page.locator('#backupTop').click();
  const bytes=readFileSync(await (await exported).path());
  const backup=JSON.parse(bytes);
  for(const collection of ['couples','seasons','attempts','nests','eggs','chicks','events']){
   assert.deepEqual(backup[collection],winner.data[collection]);
  }
  const file=(name,buffer)=>({name,mimeType:'application/json',buffer});
  const bad={...backup,seasons:backup.seasons.filter(row=>row.id!=='season')};
  const rejectedFile=page.waitForEvent('dialog',{predicate:dialog=>dialog.type()==='alert'&&dialog.message().includes('temporada ausente')});
  await page.locator('#backupImportGlobal').setInputFiles(file('invalido.json',Buffer.from(JSON.stringify(bad))));
  await rejectedFile;
  assert.equal(await page.locator('#backupApplyLocal').count(),0);
  assert.deepEqual(await readPilot(),winner);

  await page.locator('#backupImportGlobal').setInputFiles(file('valido.json',bytes));
  await page.locator('#backupApplyCloud').click();
  await page.locator('#backupApplyCloud').waitFor({state:'detached'});
  await appReady(page);
  const recovered=await readPilot();
  assert.equal(recovered.revision,winner.revision+1);
  assert.deepEqual(recovered.data.couples,backup.couples);
  assert.deepEqual(recovered.data.nests,backup.nests);
  assert.deepEqual(recovered.data.chicks,backup.chicks);

  await page.locator('#backupImportGlobal').setInputFiles(file('valido-local.json',bytes));
  await page.locator('#backupApplyLocal').click();
  await page.locator('#backupApplyLocal').waitFor({state:'detached'});
  await page.reload();
  await page.getByRole('button',{name:/Backup restaurado/}).waitFor();
  await page.locator('#navigation [data-page="reproduction"]').click();
  await openPair('linked-pair');
  await detail.getByText('NINHADA TESTE',{exact:false}).first().waitFor();
  assert.deepEqual(await readPilot(),recovered);
  console.log('PASS: exclusão, cancelamento, encerramento, concorrência, exportação e restauração local e na nuvem de teste.');
  console.log('PASS: banner em 360/390/1280 px, cancelamento, exclusão, proteção de vínculos e encerramento sincronizados.');
  assert.deepEqual(pageErrors, []);
  console.log('PASS: migração aditiva, convites, sincronização, troca de conta e notificações simuladas.');
 } finally {
  globalThis.fetch = actualFetch;
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
  sqlite.close();
 }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
