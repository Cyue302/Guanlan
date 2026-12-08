// Local integration test; use an isolated account and browser profile.
import assert from 'node:assert/strict';
import {unlockTestPage} from './browser-test-account.mjs';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const browser=await chromium.launch({channel:'chrome',headless:true}),page=await browser.newPage({viewport:{width:1600,height:1000}}),errors=[];
page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(30000);
try{
 await page.goto(process.env.GUANLAN_TEST_URL||'http://127.0.0.1:4173');await page.waitForSelector('#account-username');await unlockTestPage(page);
 const count=n=>page.waitForFunction(n=>document.querySelectorAll('.chart-card').length===n,n);
 const save=async()=>{await page.click('#save-workspace');await page.waitForFunction(()=>document.querySelector('#save-status').textContent==='已保存到此设备');};
 const state=()=>page.evaluate(async()=>{const {openLocalStore}=await import('/local-store.js');const store=await openLocalStore();try{return await store.read('meta','deviceWorkspace');}finally{store.close();}});
 await count(4);await save();const initial=await state();await page.locator('[data-tv-remove-chart="1"]').first().click();await count(3);await save();assert.equal((await state()).layout,3);
 await page.click('#layout-button');await page.locator('#layout-menu [data-add-chart]').click();await page.keyboard.press('Escape');await count(4);
 await page.click('#add-workspace-tab');await page.fill('#new-workspace-name','Local PR compatibility');await page.locator('#new-workspace-form button').click();await count(0);
 await page.locator('#chart-grid [data-add-chart]').click();await page.keyboard.press('Escape');await page.locator('[data-watch-id="btc"]').click();await page.selectOption('#active-source','binance');await count(1);await save();const custom=await state();assert(custom.customWorkspace);assert.equal(custom.global[0].assetId,'btc');
 await page.locator('.workspace-tabs [data-workspace="global"]').click();await count(4);await save();const builtIn=await state();assert.equal(builtIn.customWorkspace,null);assert.equal(builtIn.global[0].assetId,initial.global[0].assetId);
 await page.locator(`.workspace-tabs [data-custom-workspace="${custom.customWorkspace}"]`).click();await count(1);await save();
 await page.locator('[data-watch-sort="symbol"]').click();await page.waitForFunction(()=>document.querySelector('[data-watch-sort="symbol"]').getAttribute('aria-sort')==='ascending');await save();
 process.env.GUANLAN_TEST_CREATE='0';await page.reload();await page.waitForSelector('#account-username');await unlockTestPage(page);await count(1);const restored=await state();assert.equal(restored.customWorkspace,custom.customWorkspace);assert.equal(restored.global[0].assetId,'btc');assert.equal(await page.locator('[data-watch-sort="symbol"]').getAttribute('aria-sort'),'ascending');assert.deepEqual(errors,[]);
 console.log(JSON.stringify({threeChartLayout:true,removeAdd:true,customWorkspaceIsolation:true,workspaceRestored:true,watchSortRestored:true,errors},null,2));
}catch(error){console.error(JSON.stringify({errors,count:await page.locator('.chart-card').count(),layout:await page.locator('#layout-label').textContent()}));throw error;}finally{await browser.close();}
