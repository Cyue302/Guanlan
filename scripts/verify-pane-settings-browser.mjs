// Disposable profile regression with real market data; works on Web and Electron CDP.
import assert from 'node:assert/strict';
import {unlockTestPage} from './browser-test-account.mjs';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const remote=process.env.GUANLAN_TEST_CDP;
const browser=remote?await chromium.connectOverCDP(remote):await chromium.launch({channel:'chrome',headless:true});
const page=remote?browser.contexts()[0].pages().find(p=>p.url().startsWith('guanlan:')):await browser.newPage({viewport:{width:1600,height:1100},serviceWorkers:'block'});
const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(60000);
async function start(){
 await page.waitForSelector('#account-username');
 await page.evaluate(async()=>{const {ChartSurface}=await import('/vela-adapter.js');window.paneCharts=new Set();const refresh=ChartSurface.prototype.refreshSources;ChartSurface.prototype.refreshSources=function(...args){for(const c of paneCharts)if(c.destroyed)paneCharts.delete(c);paneCharts.add(this);return refresh.apply(this,args);};});
 await unlockTestPage(page);await page.waitForSelector('#settings');
}
async function waitChart(){await page.waitForFunction(()=>[...paneCharts].some(c=>!c.destroyed&&c.initialReady&&c.bars.length>100));}
const sizes=()=>page.evaluate(()=>[...paneCharts].find(c=>!c.destroyed&&c.container.id==='chart-surface-0').getNativeState().workspace.charts[0].indicators.paneSizes);
try{
 if(!remote)await page.goto(process.env.GUANLAN_TEST_URL||'http://127.0.0.1:4173');else await page.reload();await start();
 await page.click('#layout-button');await page.click('[data-layout="1"]');await page.click('[data-watch-id="btc"]');await page.selectOption('#active-source','binance');await page.click('#timeframe-button');await page.click('[data-timeframe="1h"]');await waitChart();
 await page.evaluate(()=>{const c=[...paneCharts].find(c=>!c.destroyed&&c.container.id==='chart-surface-0');for(const h of c.chart.indicators())if(h.nativeType!=='host-calendar-compare')h.remove();c.chart.addNativeIndicator('rsi',{inputs:{length:9}});c.chart.addNativeIndicator('rsi',{inputs:{length:21}});c.chart.panes.setHeightWeight('price',3);});
 await page.waitForFunction(()=>[...paneCharts].find(c=>!c.destroyed&&c.container.id==='chart-surface-0').chart.panes.list().length===3);
 const before=await sizes();
 const boundary=await page.evaluate(()=>{const c=[...paneCharts].find(c=>!c.destroyed&&c.container.id==='chart-surface-0'),r=c.chart.renderer.renderer,box=r.plot.getBoundingClientRect();return {x:box.x+box.width*.6,y:box.y+r.scene.orderedPanes()[1].bounds.top};});
 await page.mouse.move(boundary.x,boundary.y);await page.mouse.down();await page.mouse.move(boundary.x,boundary.y-45,{steps:12});await page.mouse.up();await page.waitForTimeout(500);
 const resized=await sizes();assert.notDeepEqual(resized,before,'actual pointer drag must resize RSI');
 await page.click('#save-workspace');await page.waitForFunction(()=>document.querySelector('#save-status').textContent==='已保存到此设备');
 await page.click('#timeframe-button');await page.click('[data-timeframe="4h"]');await waitChart();await page.waitForTimeout(700);assert.deepEqual(await sizes(),resized,'timeframe switch preserves pane sizes');
 await page.click('#settings');await page.click('[data-settings-tab="interaction"]');await page.selectOption('#quote-change-basis','day');await page.click('#utility-dialog [data-close]');
 await page.waitForFunction(()=>document.querySelector('.chart-quote>span')?.title.includes('前一交易日')&&document.querySelector('[data-watch-id="btc"] .watch-change')?.title.includes('前一交易日'));
 await page.waitForFunction(async()=>{const {getSnapshot}=await import('/data.js');return getSnapshot('btc','4h','binance')?.quote&&getSnapshot('btc','1d','binance')?.bars.length>=2;});
 const daily=await page.evaluate(async()=>{const {getSnapshot}=await import('/data.js');const s=getSnapshot('btc','4h','binance'),d=getSnapshot('btc','1d','binance')||getSnapshot('btc','1d','auto');return {delta:document.querySelector('[data-detail-delta]').textContent,expectedDelta:s.quote.price-d.bars.at(-2).close,actual:document.querySelector('.chart-quote>span').textContent,expected:(s.quote.price-d.bars.at(-2).close)/d.bars.at(-2).close*100,detail:document.querySelector('[data-detail-percent]').textContent,watch:document.querySelector('[data-watch-id="btc"] .watch-change').textContent};});
 assert(Math.abs(parseFloat(daily.actual)-daily.expected)<.03,JSON.stringify(daily));assert.equal(daily.actual,daily.detail);assert(Math.abs(Number(daily.delta.replaceAll(',',''))-daily.expectedDelta)<.03);
 await page.click('#settings');await page.click('[data-settings-tab="interaction"]');await page.selectOption('#quote-change-basis','source');await page.click('#utility-dialog [data-close]');
 const supplied=await page.evaluate(async()=>{const {getSnapshot}=await import('/data.js');return {actual:document.querySelector('.chart-quote>span').textContent,expected:getSnapshot('btc','4h','binance').quote.changePercent};});
 assert(Math.abs(parseFloat(supplied.actual)-supplied.expected)<.03,JSON.stringify(supplied));
 await page.click('#settings');await page.click('[data-settings-tab="interaction"]');await page.selectOption('#quote-change-basis','day');await page.click('#utility-dialog [data-close]');await page.click('#save-workspace');await page.waitForFunction(()=>document.querySelector('#save-status').textContent==='已保存到此设备');
 // Changing the display basis during replay must not inject today's quote.
 await page.click('#replay-toggle');await page.waitForSelector('.replay-pick-overlay');
 const plot=await page.locator('.replay-pick-overlay').boundingBox();await page.mouse.click(plot.x+plot.width*.55,plot.y+plot.height*.5);await page.waitForSelector('.replay-bar:not([hidden])');
 const replayQuote=await page.locator('.chart-quote').innerText();
 for(const mode of ['source','day']){await page.click('#settings');await page.click('[data-settings-tab="interaction"]');await page.selectOption('#quote-change-basis',mode);await page.click('#utility-dialog [data-close]');assert.equal(await page.locator('.chart-quote').innerText(),replayQuote);}
 await page.click('[data-r-act="exit"]');await page.waitForSelector('.replay-bar[hidden]',{state:'attached'});await page.waitForTimeout(300);assert.deepEqual(await sizes(),resized,'replay exit preserves pane sizes');
 await page.click('#save-workspace');await page.waitForFunction(()=>document.querySelector('#save-status').textContent==='已保存到此设备');
 // Lock waits for encrypted persistence; reload must restore into fresh chart IDs.
 await page.click('#web-logout');await page.waitForSelector('#account-username');process.env.GUANLAN_TEST_CREATE='0';await page.reload();await start();await waitChart();await page.waitForTimeout(1000);
 assert.deepEqual(await sizes(),resized,'page reload restores RSI sizes');
 await page.click('#settings');await page.click('[data-settings-tab="interaction"]');assert.equal(await page.inputValue('#quote-change-basis'),'day');await page.click('#utility-dialog [data-close]');
 assert.deepEqual(errors,[]);console.log(JSON.stringify({platform:process.env.GUANLAN_TEST_PLATFORM||'web',before,resized,restored:await sizes(),daily,supplied,errors},null,2));
 await page.click('#web-logout');await page.waitForSelector('#account-username');
}finally{if(!remote)await page.close();await browser.close();}
