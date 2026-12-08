// Short architecture/lifecycle regression. Disposable account/profile only.
import assert from 'node:assert/strict';
import {writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {unlockTestPage} from './browser-test-account.mjs';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const remote=process.env.GUANLAN_TEST_CDP;
const browser=remote?await chromium.connectOverCDP(remote):await chromium.launch({channel:'chrome',headless:true});
const context=browser.contexts()[0];
const page=remote?(context.pages().find(p=>p.url().startsWith('guanlan:'))||context.pages()[0]||await context.waitForEvent('page',{timeout:30000})):await browser.newPage({viewport:{width:1600,height:1000}});
if(remote)await page.waitForURL(url=>url.protocol==='guanlan:',{timeout:30000});
const errors=[],report={platform:process.env.GUANLAN_TEST_PLATFORM||'web',samples:[],errors};
const directory=process.env.GUANLAN_TEST_OUTPUT||'data/review-validation';await mkdir(directory,{recursive:true});
page.setDefaultTimeout(60000);page.on('pageerror',e=>errors.push(e.message));
try{
 if(!remote)await page.goto(process.env.GUANLAN_TEST_URL||'http://127.0.0.1:4173');
 await page.waitForSelector('#account-username');await unlockTestPage(page);
 await page.evaluate(async()=>{
   const {ChartSurface}=await import('/vela-adapter.js'),{publicAsset}=await import('/market-symbols.js'),{rememberSearchAsset}=await import('/data.js');
   window.review={active:new Set(),dead:[],seen:new WeakSet(),longTasks:[],created:0};
   const refresh=ChartSurface.prototype.refreshSources,destroy=ChartSurface.prototype.destroy;
   ChartSurface.prototype.refreshSources=function(...args){if(!review.seen.has(this)){review.seen.add(this);review.created++;review.active.add(this);}return refresh.apply(this,args);};
   ChartSurface.prototype.destroy=function(...args){if(!this.destroyed){review.active.delete(this);review.dead.push(new WeakRef(this));}return destroy.apply(this,args);};
   new PerformanceObserver(list=>{for(const entry of list.getEntries())review.longTasks.push(entry.duration);}).observe({type:'longtask'});
   review.comparisons=['eth',rememberSearchAsset(publicAsset('binance','SOLUSDT')).id,rememberSearchAsset(publicAsset('binance','BNBUSDT')).id];
 });
 await page.click('#layout-button');await page.click('[data-layout="4"]');
 const selectChart=async i=>{await page.click(`[data-card-compare="${i}"]`);await page.keyboard.press('Escape');};
 for(let i=0;i<4;i++){
   await selectChart(i);await page.click('[data-watch-id="btc"]');await page.selectOption('#active-source','binance');
   await page.click(`[data-card-compare="${i}"]`);
   for(const id of await page.evaluate(()=>review.comparisons))await page.locator('#compare-options input').filter({visible:true}).evaluateAll((inputs,id)=>{const input=inputs.find(e=>e.value===id);if(!input)throw Error('missing comparison '+id);input.checked=true;input.dispatchEvent(new Event('change',{bubbles:true}));},id);
   await page.click('#apply-comparison');
   if(process.env.GUANLAN_TEST_MA==='1'&&!await page.locator('#indicator-toggle').evaluate(button=>button.classList.contains('active')))await page.click('#indicator-toggle');
 }
 await page.waitForFunction(()=>review.active.size===4&&[...review.active].every(c=>c.initialReady&&c.bars.length>100&&c.options.comparisons.length===3&&c.options.comparisons.every(x=>x.bars.length>100)));
 const cdp=await page.context().newCDPSession(page);await cdp.send('HeapProfiler.enable');
 async function sample(label,snapshot=false){
   await cdp.send('HeapProfiler.collectGarbage');await page.waitForTimeout(250);await cdp.send('HeapProfiler.collectGarbage');
   const heap=await cdp.send('Runtime.getHeapUsage'),dom=await cdp.send('Memory.getDOMCounters');
   const state=await page.evaluate(()=>({active:review.active.size,created:review.created,retainedDestroyed:review.dead.filter(r=>r.deref()).length,animations:document.getAnimations().filter(a=>a.playState==='running').length,comparisons:[...review.active].map(c=>c.options.comparisons.length),bars:[...review.active].map(c=>c.bars.length)}));
   report.samples.push({label,heapUsed:heap.usedSize,dom,...state});
   if(snapshot){const chunks=[],listener=({chunk})=>chunks.push(chunk);cdp.on('HeapProfiler.addHeapSnapshotChunk',listener);try{await cdp.send('HeapProfiler.takeHeapSnapshot',{reportProgress:false});await writeFile(path.join(directory,`${report.platform}-${label}.heapsnapshot`),chunks.join(''));}finally{cdp.off('HeapProfiler.addHeapSnapshotChunk',listener);}}
 }
 await page.waitForTimeout(3000);await sample('warm',true);
 for(let round=0;round<3;round++){
   for(let i=0;i<4;i++){
     await selectChart(i);await page.click(`[data-watch-id="${round%2?'btc':'eth'}"]`);
     await page.click('#timeframe-button');await page.click(`[data-timeframe="${round%2?'1h':'4h'}"]`);
     const box=await page.locator(`#chart-surface-${i}`).boundingBox();await page.mouse.move(box.x+box.width*.55,box.y+box.height*.45);await page.mouse.wheel(0,-100);await page.mouse.wheel(0,100);
     await page.mouse.down();await page.mouse.move(box.x+box.width*.65,box.y+box.height*.45,{steps:6});await page.mouse.up();
     await page.click('#settings');for(const tab of ['ai','data','sync','appearance','interaction']){await page.click(`[data-settings-tab="${tab}"]`);await page.waitForTimeout(80);}await page.click('#utility-dialog [data-close]');
     await page.waitForTimeout(500);
   }
   await page.waitForFunction(()=>[...review.active].every(c=>!c.loadingData&&c.initialReady));await page.waitForTimeout(1500);await sample('round-'+(round+1),round===2);
 }
 report.favoriteNodesStable=await page.evaluate(()=>{const c=[...review.active][0];const node=c.container.querySelector('.vela-fav-manage-btn');for(let i=0;i<100;i++)c.renderTopbarFavorites();return node===c.container.querySelector('.vela-fav-manage-btn');});
 await page.click('#save-workspace');await page.waitForFunction(()=>document.querySelector('#save-status').textContent==='已保存到此设备');
 report.longTasks=await page.evaluate(()=>({count:review.longTasks.length,max:Math.max(0,...review.longTasks),over500ms:review.longTasks.filter(x=>x>500).length}));
 assert(report.favoriteNodesStable);assert.equal(report.samples.at(-1).active,4);assert.equal(report.samples.at(-1).retainedDestroyed,0);assert.deepEqual(errors,[]);
 await page.click('#web-logout');await page.waitForSelector('#account-username');report.lockSaved=true;
 console.log(JSON.stringify(report,null,2));
}catch(error){report.failure=error.message;console.error(JSON.stringify(report,null,2));throw error;}
finally{await writeFile(path.join(directory,`${report.platform}-review.json`),JSON.stringify(report,null,2));if(!remote)await page.close();await browser.close();}
