// Disposable-profile integration test. Never run it in a personal browser profile.
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const browser=process.env.GUANLAN_TEST_CDP?await chromium.connectOverCDP(process.env.GUANLAN_TEST_CDP):await chromium.launch({executablePath:process.env.GUANLAN_TEST_CHROMIUM,headless:true});
const context=process.env.GUANLAN_TEST_CDP?browser.contexts()[0]:await browser.newContext({locale:'zh-CN',viewport:{width:1500,height:950}}),page=process.env.GUANLAN_TEST_CDP?context.pages().find(p=>p.url().startsWith('guanlan:')):await context.newPage();
const suffix=Date.now().toString(36),a=`browser-a-${suffix}`,b=`browser-b-${suffix}`,password='disposable-browser-test-password',marker=`PRIVATE-NOTE-${suffix}`,errors=[],report={platform:process.env.GUANLAN_TEST_PLATFORM||'web'};
let recoveryFile;
page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(30000);
try{
 if(!process.env.GUANLAN_TEST_CDP)await page.goto(process.env.GUANLAN_TEST_URL||'http://127.0.0.1:4201');
 await page.waitForSelector('#account-username');
 await page.evaluate(async marker=>{
  localStorage.setItem('research.terminal.theme.v1',JSON.stringify({mode:'light'}));
  const request=indexedDB.open('guanlan-personal-v1',1);request.onupgradeneeded=()=>{for(const name of ['entities','outbox','conflicts','meta','market'])request.result.createObjectStore(name);};
  const db=await new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
  await new Promise((resolve,reject)=>{const tx=db.transaction('entities','readwrite');tx.objectStore('entities').put({id:'note:legacy',kind:'note',scope:'notes',value:{id:'legacy',title:marker,body:marker},deleted:false,rev:0},'note:legacy');tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});db.close();
 },marker);
 async function auth(name,mode='login'){
  await page.selectOption('#account-mode',mode);await page.fill('#account-username',name);await page.fill('#account-password',password);if(mode==='register')await page.fill('#account-confirmation',password);await page.click('#account-gate button[type=submit]');
  if(mode==='register'){await page.waitForSelector('#recovery-confirm');if(!process.env.GUANLAN_TEST_CDP&&name===a){const downloading=page.waitForEvent('download');await page.click('#download-recovery');const download=await downloading,stream=await download.createReadStream(),chunks=[];for await(const chunk of stream)chunks.push(chunk);recoveryFile=Buffer.concat(chunks);}await page.check('#recovery-confirm');await page.click('#continue-account');}
  await page.waitForSelector('#web-logout:not([hidden])');
 }
 await auth(a,'register');await page.locator('[data-bottom="notes"]').click();assert.equal(await page.getByText(marker,{exact:true}).count(),0);
 report.oldDataNotImported=true;assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
 await page.locator('#new-note').click();await page.fill('#note-title','Created '+marker);await page.fill('#note-body',marker+' saved in the UI');await page.click('#note-save');await page.locator('#utility-dialog').waitFor({state:'hidden'});
 await page.locator('#settings').click();await page.locator('[data-settings-tab=appearance]').click();await page.selectOption('#ui-language','en');await page.waitForSelector('#account-username');await auth(a);assert.equal(await page.title(),'Guanlan');report.englishSaved=true;
 await page.locator('#web-logout').click();await page.waitForSelector('#account-username');await auth(b,'register');assert.equal(await page.title(),'观澜 / Guanlan');await page.locator('[data-bottom="notes"]').click();assert.equal(await page.getByText(marker,{exact:true}).count(),0);assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');report.usersIsolated=true;
 await page.locator('#web-logout').click();await page.waitForSelector('#account-username');await auth(a);await page.locator('[data-bottom="notes"]').click();await page.getByText('Created '+marker,{exact:true}).waitFor();report.persistedAfterSwitch=true;
 const data=await page.evaluate(async marker=>{const r=indexedDB.open('guanlan-accounts-1.0');const db=await new Promise(resolve=>{r.onsuccess=()=>resolve(r.result);});const profiles=await new Promise(resolve=>{const q=db.transaction('accounts').objectStore('accounts').getAll();q.onsuccess=()=>resolve(q.result);});db.close();const {vaultSession}=await import('./vault-session.js');const id=vaultSession().descriptor.id,request=indexedDB.open('guanlan-personal-1.0-'+id),store=await new Promise(resolve=>{request.onsuccess=()=>resolve(request.result);});let text='';for(const name of store.objectStoreNames){text+=JSON.stringify(await new Promise(resolve=>{const q=store.transaction(name).objectStore(name).getAll();q.onsuccess=()=>resolve(q.result);}));}store.close();return {encrypted:!text.includes(marker),profiles:profiles.filter(x=>x.username).length};},marker);assert(data.encrypted);assert.equal(data.profiles,2);Object.assign(report,data);
 if(!process.env.GUANLAN_TEST_CDP){
  await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));await context.setOffline(true);await page.reload();await page.waitForSelector('#account-username');await auth(a);await page.locator('[data-bottom="notes"]').click();await page.getByText('Created '+marker,{exact:true}).waitFor();report.offlineUnlock=true;
  await page.locator('#new-note').click();await page.fill('#note-title','Offline '+marker);await page.fill('#note-body',marker+' saved offline');await page.click('#note-save');await page.locator('#utility-dialog').waitFor({state:'hidden'});await context.setOffline(false);
  await page.waitForFunction(async marker=>{try{const status=await(await fetch('/api/sync/status')).json();const r=await(await fetch('/api/sync/exchange',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({version:1,serverId:status.serverId,deviceId:'browser-verify-upload',cursor:0,operations:[]})})).json();return r.changes?.some(x=>x.value?.title==='Offline '+marker);}catch{return false;}},marker,{timeout:40000,polling:1500});report.offlineUpload=true;
  await page.locator('#web-logout').click();await page.waitForSelector('#account-username');await page.selectOption('#account-mode','recover');await page.fill('#account-username',a);await page.locator('#account-recovery').setInputFiles({name:'recovery.json',mimeType:'application/json',buffer:recoveryFile});await page.locator('#account-gate button[type=submit]').click();await page.waitForSelector('#web-logout:not([hidden])');await page.locator('[data-bottom="notes"]').click();await page.getByText('Offline '+marker,{exact:true}).waitFor();report.recoveryFileUnlock=true;
 }
 report.errors=errors;assert.deepEqual(errors,[]);console.log(JSON.stringify(report,null,2));if(process.env.GUANLAN_TEST_REPORT)await writeFile(process.env.GUANLAN_TEST_REPORT,JSON.stringify(report,null,2));
}finally{if(!process.env.GUANLAN_TEST_CDP)await context.close();await browser.close();}
