import assert from 'node:assert/strict';
import {writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {unlockTestPage} from './browser-test-account.mjs';
// Actual public TradingView candles; disposable account/profile only.
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const remote=process.env.GUANLAN_TEST_CDP;
const browser=remote?await chromium.connectOverCDP(remote):await chromium.launch({channel:'chrome',headless:true});
const page=remote?browser.contexts()[0].pages().find(p=>p.url().startsWith('guanlan:')):await browser.newPage({viewport:{width:1600,height:1000}});
page.setDefaultTimeout(60000);
const directory=process.env.GUANLAN_TEST_OUTPUT||'data/overlay-validation';await mkdir(directory,{recursive:true});
if(remote)await page.reload();else await page.goto(process.env.GUANLAN_TEST_URL||'http://127.0.0.1:4173');
await page.waitForSelector('#account-username');await unlockTestPage(page);
const errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.evaluate(async()=>{
 const {createCalendarComparisonLayer}=await import('./vela-adapter.js');window.overlayReview={layers:[],errors:[]};
 Vela.registerRendererLayer({id:'host-calendar-compare',placement:'above-data',create:()=>{
  const layer=createCalendarComparisonLayer(),record={renders:0,lines:0,dots:0,points:[]};overlayReview.layers.push(record);
  const mount=layer.mount,render=layer.render;
  layer.mount=function(canvas){mount.call(this,canvas);const ctx=this.ctx,line=ctx.lineTo.bind(ctx),arc=ctx.arc.bind(ctx);ctx.lineTo=(...args)=>{record.lines++;return line(...args);};ctx.arc=(...args)=>{record.dots++;return arc(...args);};};
  layer.render=function(input){record.renders++;record.lines=0;record.dots=0;record.points=input.data?.points||[];return render.call(this,input);};return layer;
 }});
});
const reports=[];
async function check(data,timeframe){
 await page.evaluate(async({data,timeframe})=>{
  const {ChartSurface}=await import('./vela-adapter.js'),{ASSETS}=await import('./data.js');const assetFromId=id=>ASSETS.find(a=>a.id===id);
  overlayReview.surface?.destroy();document.querySelector('#overlay-test')?.remove();overlayReview.layers=[];
  const host=document.createElement('div');host.id='overlay-test';Object.assign(host.style,{position:'fixed',inset:'20px',background:'#101820',zIndex:9999});document.body.append(host);
  const primary=data[0],comparisons=data.slice(1).map(d=>({asset:assetFromId(d.asset),bars:d.bars,sourceData:d}));
  const surface=new ChartSurface(host,{asset:assetFromId(primary.asset),bars:primary.bars,sourceData:primary,timeframe,comparisons,showMA:true,nativeToolbar:false});overlayReview.surface=surface;await surface.ready();surface.maHandle.setInputs({length:3,source:'High'});surface.frameComparisons();
 },{data,timeframe});
 await page.waitForFunction(()=>overlayReview.layers.filter(l=>l.points.length>1).length===overlayReview.surface.options.comparisons.length);await page.waitForTimeout(250);
 const result=await page.evaluate(()=>{
  const surface=overlayReview.surface,status=surface.getComparisonStatus();
  const validation=surface.options.comparisons.map((item,i)=>{
   const bars=surface.sources.get(item.asset.id.toLowerCase()).bars,base=status.bases.find(x=>x.assetId===item.asset.id),record=overlayReview.layers.filter(l=>l.points.length)[i];
   return {symbol:item.asset.symbol,bars:bars.length,points:record.points.length,lines:record.lines,dots:record.dots,correct:record.points.every(point=>{const index=bars.findIndex(b=>b.time===point.time);const expected=bars.slice(index-2,index+1).reduce((sum,b)=>sum+b.high,0)/3*100/base.price;return index>=2&&Math.abs(point.value-expected)<1e-8;}),times:record.points.map(p=>p.time)};
  });
  return {timeframe:surface.options.timeframe,ma:surface.maHandle.inputValues(),candleStyle:surface.chart.renderer.get('priceStyle'),validation};
 });
 for(const v of result.validation){assert(v.correct,`${v.symbol} must equal native SMA on its own High history`);assert.equal(v.dots,v.points);assert.equal(v.lines,v.points-1,`${timeframe} ${v.symbol} should be continuous for adjacent real calendar observations`);}
 assert.equal(result.candleStyle,'candles');
 await page.screenshot({path:path.join(directory,`overlay-${timeframe}.png`)});
 // Restore the edited existing study and ensure no extra MA was added.
 const restored=await page.evaluate(async()=>{const s=overlayReview.surface,saved=s.getNativeState();s.maHandle.setInputs({length:5,source:'Low'});s.setNativeState(saved);await s.ready();return {enabled:s.options.showMA,count:s.chart.indicators().filter(h=>h.nativeType==='sma').length,inputs:s.maHandle.inputValues()};});assert.equal(restored.enabled,true);assert.equal(restored.count,1);assert.equal(restored.inputs.length,3);assert.equal(restored.inputs.source,'High');
 const independent=await page.evaluate(()=>{const s=overlayReview.surface;s.update({showMA:false});s.chart.addNativeIndicator('sma',{inputs:{length:9,color:'#d7b275'}});s.setNativeState(s.getNativeState());return {managed:!!s.maHandle,enabled:s.options.showMA,lengths:s.chart.indicators().filter(h=>h.nativeType==='sma').map(h=>h.inputValues().length)};});assert.deepEqual(independent,{managed:false,enabled:false,lengths:[9]});
 reports.push(result);console.log(JSON.stringify({timeframe,validation:result.validation.map(({times,...v})=>v)}));
}
try{
 for(const timeframe of ['3mo','1mo','6mo','1y']){
  const data=[];for(const asset of (timeframe==='3mo'?['spx','gold','btc','dxy']:['spx','btc'])){const result=await page.evaluate(async({asset,timeframe})=>await(await fetch('/api/market/bars?'+new URLSearchParams({asset,timeframe,source:'tradingview',limit:'200'}))).json(),{asset,timeframe});assert(result.ok,result.error?.message);data.push({asset,...result});}
  await check(data,timeframe);
 }
 const lifecycle=await page.evaluate(()=>{const s=overlayReview.surface;s.destroy();document.querySelector('#overlay-test').remove();return {subscriptions:s.comparisonListeners.size,sources:s.sources.size};});assert.deepEqual(lifecycle,{subscriptions:0,sources:0});assert.deepEqual(errors,[]);
 await writeFile(path.join(directory,'overlay-results.json'),JSON.stringify({reports,errors,lifecycle},null,2));
}finally{await page.evaluate(()=>{window.overlayReview?.surface?.destroy();document.querySelector('#overlay-test')?.remove();}).catch(()=>{});if(!remote)await page.close();await browser.close();}
