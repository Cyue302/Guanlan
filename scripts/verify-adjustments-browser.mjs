import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {unlockTestPage} from './browser-test-account.mjs';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const remote=process.env.GUANLAN_TEST_CDP,browser=remote?await chromium.connectOverCDP(remote):await chromium.launch({channel:'chrome',headless:true});
const context=remote?browser.contexts()[0]:null;
const page=remote?(context.pages().find(p=>p.url().startsWith('guanlan:'))||context.pages()[0]||await context.waitForEvent('page')):await browser.newPage({viewport:{width:1600,height:1000},serviceWorkers:'block'});
if(remote)await page.waitForURL(url=>url.protocol==='guanlan:',{timeout:30000});
const directory=process.env.GUANLAN_TEST_OUTPUT||'release/adjustment-validation';await mkdir(directory,{recursive:true});
const errors=[],report={platform:process.env.GUANLAN_TEST_PLATFORM||'web',errors};page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(90000);
async function initialize(){
 await page.waitForSelector('#account-username');
 await page.evaluate(async()=>{const {ChartSurface}=await import('/vela-adapter.js');window.adjustmentCharts=new Set();const refresh=ChartSurface.prototype.refreshSources,destroy=ChartSurface.prototype.destroy;ChartSurface.prototype.refreshSources=function(...args){adjustmentCharts.add(this);return refresh.apply(this,args);};ChartSurface.prototype.destroy=function(...args){adjustmentCharts.delete(this);return destroy.apply(this,args);};});
 await unlockTestPage(page);
}
async function mode(value,date){
 await page.click('#settings');await page.click('[data-settings-tab="interaction"]');
 if(value==='back'){await page.locator('summary').filter({hasText:'高级复权设置'}).click();if(date!==undefined){await page.fill('#adjustment-base-date',date);await page.locator('#adjustment-base-date').dispatchEvent('change');}await page.check('#back-adjustment');}
 else await page.selectOption('#price-adjustment',value);
 if(['split','back'].includes(value)){report.hints||={};report.hints[value]=await page.locator('#price-adjustment-effects').innerText();assert.match(report.hints[value],value==='split'?/历史数值可能改变/:/实际价格/);if(value==='back'){await page.locator('#back-adjustment').scrollIntoViewIfNeeded();await page.screenshot({path:`${directory}/adjustment-settings-${report.platform}.png`});}}
 await page.click('#utility-dialog [data-close]');
 await page.waitForFunction(value=>[...adjustmentCharts].some(c=>c.container.id==='chart-surface-0'&&!c.destroyed&&c.initialReady&&c.options.sourceData?.source?.priceBasis?.mode===value&&c.bars.length>5),value);
}
try{
 if(remote)await page.reload();else await page.goto(process.env.GUANLAN_TEST_URL||'http://127.0.0.1:4173');await initialize();
 await page.click('#layout-button');await page.click('[data-layout="1"]');
 await page.evaluate(async()=>{const {publicAsset}=await import('/market-symbols.js'),{rememberSearchAsset}=await import('/data.js');const asset=rememberSearchAsset(publicAsset('tradingview','NASDAQ:TSLA'));const button=document.createElement('button');button.dataset.selectAsset=asset.id;document.body.append(button);button.click();button.remove();});
 await page.click('#timeframe-button');await page.click('[data-timeframe="1d"]');await mode('split');
 report.front=await page.evaluate(()=>{const c=[...adjustmentCharts].find(c=>c.container.id==='chart-surface-0');return {bars:c.bars.length,basis:c.options.sourceData.source.priceBasis,marks:c.chart.marks.all()};});
 assert(report.front.marks.some(m=>m.tooltip.includes('2022-08-25')));
 const id=await page.evaluate(()=>{const c=[...adjustmentCharts].find(c=>c.container.id==='chart-surface-0');return c.chart.drawings.add('hline',{anchors:[{time:c.bars.at(-1).time,price:123}],props:{color:'#00aa99'}});});
 await page.click('#save-workspace');await page.waitForFunction(()=>document.querySelector('#save-status').textContent==='已保存到此设备');
 await mode('raw');assert.equal(await page.evaluate(id=>[...adjustmentCharts].find(c=>c.container.id==='chart-surface-0').getDrawingList().some(d=>d.id===(id?.id||id)),id),false);
 await mode('split');await page.waitForFunction(id=>[...adjustmentCharts].find(c=>c.container.id==='chart-surface-0').getDrawingList().some(d=>d.id===(id?.id||id)),id);
 await mode('back','2020-01-01');
 report.back=await page.evaluate(()=>{const c=[...adjustmentCharts].find(c=>c.container.id==='chart-surface-0');return {basis:c.options.sourceData.source.priceBasis,quote:c.options.sourceData.quote,last:c.bars.at(-1)};});
 assert.equal(report.back.basis.anchorDate,'2020-01-01');assert.equal(report.back.basis.quoteScale,15);
 // Exercise the actual price-axis menu, UI form, HTTP rule and native line.
 const pointer=await page.evaluate(()=>{const c=[...adjustmentCharts].find(c=>c.container.id==='chart-surface-0'),r=c.chart.renderer.renderer,p=r.scene.panes.get('price'),box=r.plot.getBoundingClientRect();return {x:box.x+r.coords.width*.7,y:box.y+p.bounds.top+p.bounds.height*.75};});
 await page.mouse.move(pointer.x,pointer.y);await page.locator('#chart-surface-0 .tv-axis-plus-btn').waitFor();
 await page.click('#chart-surface-0 .tv-axis-plus-btn');
 const expected=await page.evaluate(()=>{const c=[...adjustmentCharts].find(c=>c.container.id==='chart-surface-0');return c.hoverPrice/c.options.sourceData.source.priceBasis.quoteScale;});
 await page.click('[data-axis-act="custom"]');
 const prefill=Number(await page.inputValue('#quick-alert-price'));assert(Math.abs(prefill-expected)<=.011,JSON.stringify({prefill,expected}));
 const target=Math.ceil(report.back.quote.price*10);await page.fill('#quick-alert-price',String(target));await page.selectOption('#quick-alert-cond','above');
 const posted=page.waitForResponse(r=>r.url().endsWith('/api/alerts')&&r.request().method()==='POST');await page.click('#quick-alert-submit');const response=await(await posted).json();assert(response.ok);assert.equal(response.record.price,target);assert.equal(response.record.priceBasisId,`raw-${report.back.basis.revision}`);
 await page.waitForFunction(id=>[...adjustmentCharts].find(c=>c.container.id==='chart-surface-0').getDrawingList().some(d=>d.props?.alertId===id),response.record.id);
 const anchor=await page.evaluate(id=>[...adjustmentCharts].find(c=>c.container.id==='chart-surface-0').getDrawingList().find(d=>d.props?.alertId===id).anchors[0].price,response.record.id);assert.equal(anchor,target*15);
 report.alert={axisActualPrice:expected,prefill,actualTarget:target,chartTarget:anchor,priceBasisId:response.record.priceBasisId};
 await page.click('[data-nav="alerts"]');
 const deleted=page.waitForResponse(r=>r.url().endsWith('/api/alerts/'+response.record.id)&&r.request().method()==='DELETE');await page.click(`[data-alert-action="delete"][data-alert-id="${response.record.id}"]`);assert.equal((await deleted).status(),200);await page.waitForFunction(id=>!document.querySelector(`[data-alert-action="delete"][data-alert-id="${id}"]`),response.record.id);await page.click('#utility-dialog [data-close]');
 report.alert.deletedThroughUI=true;
 await page.evaluate(id=>{const c=[...adjustmentCharts].find(c=>c.container.id==='chart-surface-0'),d=c.getDrawingList().find(d=>d.props?.alertId===id);if(d)c.chart.drawings.remove(d.id);},response.record.id);

 await page.click('#save-workspace');await page.waitForFunction(()=>document.querySelector('#save-status').textContent==='已保存到此设备');
 await page.click('#web-logout');await page.waitForSelector('#account-username');process.env.GUANLAN_TEST_CREATE='0';await page.reload();await initialize();
 await page.waitForFunction(()=>[...adjustmentCharts].some(c=>c.initialReady&&c.options.sourceData?.source?.priceBasis?.mode==='back'));
 report.persisted=await page.evaluate(async()=>{const {readInteraction}=await import('/interaction-settings.js');return readInteraction();});assert.equal(report.persisted.adjustmentBaseDate,'2020-01-01');assert.equal(report.persisted.priceAdjustment,'back');
 await mode('split');await page.waitForFunction(id=>[...adjustmentCharts].find(c=>c.container.id==='chart-surface-0').getDrawingList().some(d=>d.id===(id?.id||id)),id);
 await page.click('[data-drawing-versions="0"]');assert.match(await page.locator('#utility-dialog').textContent(),/123/);await page.click('#utility-dialog [data-close]');
 // Actual historical observations from the companion public-data verification.
 const real=JSON.parse(await readFile(process.env.GUANLAN_REAL_DATA||`${directory}/real-adjustments.json`,'utf8'));
 const record=real.records.find(r=>r.symbol==='NASDAQ:TSLA'&&r.adjustment==='split'&&r.timeframe==='1d');
 report.historical=await page.evaluate(async record=>{
  const {ChartSurface}=await import('/vela-adapter.js'),{assetFromId}=await import('/market-symbols.js');const host=document.createElement('div');host.id='adjustment-history-review';Object.assign(host.style,{position:'fixed',inset:'20px',zIndex:9999,background:'#101820'});document.body.append(host);
  const surface=new ChartSurface(host,{asset:assetFromId(record.asset),bars:record.bars,sourceData:record,timeframe:'1d',showMA:true,nativeToolbar:false});window.historyReview=surface;await surface.ready();surface.chart.setVisibleRangePreset('ALL');
  const marks=surface.chart.marks.all(),event=marks.find(m=>m.tooltip.includes('2022-08-25'));surface.chart.marks.set([...marks,{id:'existing-news',time:event.time,glyph:{letter:'N',color:'#00aabb'},title:'existing news'}]);surface.chart.marks.setGroupVisible('corporate-splits',false);surface.updateSplitMarks(true);const visibilityPreserved=!surface.chart.marks.isGroupVisible('corporate-splits');surface.chart.marks.setGroupVisible('corporate-splits',true);
  const preserved=surface.chart.marks.all().some(m=>m.id==='existing-news');surface.maHandle.setInputs({length:3});surface.chart.addNativeIndicator('rsi',{inputs:{length:3}});
  return {event,newsPreserved:preserved,visibilityPreserved,bars:surface.bars.map(b=>({time:b.time,close:b.close})),nativeStudies:surface.chart.indicators().map(h=>h.nativeType)};
 },record);
 assert(report.historical.newsPreserved);assert(report.historical.visibilityPreserved);assert(report.historical.nativeStudies.includes('sma'));assert(report.historical.nativeStudies.includes('rsi'));await page.screenshot({path:`${directory}/adjustment-history-${report.platform}.png`});
 report.lifecycle=await page.evaluate(()=>{const c=historyReview;c.destroy();document.querySelector('#adjustment-history-review').remove();window.historyReview=null;return {subscriptions:c.comparisonListeners.size,sources:c.sources.size};});assert.deepEqual(report.lifecycle,{subscriptions:0,sources:0});assert.deepEqual(errors,[]);
 await writeFile(`${directory}/browser-${report.platform}.json`,JSON.stringify(report,null,2));console.log(JSON.stringify({ok:true,platform:report.platform,drawingsRestored:true,backScale:report.back.basis.quoteScale,newsPreserved:report.historical.newsPreserved,errors}));
}finally{await page.evaluate(()=>window.historyReview?.destroy()).catch(()=>{});if(!remote)await page.close();await browser.close();}
