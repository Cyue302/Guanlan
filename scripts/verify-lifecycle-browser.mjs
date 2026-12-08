// Real Chromium lifecycle regression. Start the local Web server first.
// PLAYWRIGHT_MODULE may point to an existing Playwright installation.
import assert from 'node:assert/strict';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.GUANLAN_TEST_URL||'http://127.0.0.1:4173';
const browser=await chromium.launch({channel:'chrome',headless:true});
try {
 const page=await browser.newPage();
 const errors=[];page.on('console',m=>{if(m.type()==='error')console.error(m.text())});page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/lifecycle-test',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><div id="chart" style="width:800px;height:500px"></div><div id="search"></div><script src="/vendor/vela.global.min.js"></script>'}));
 await page.goto(`${origin}/lifecycle-test`);
 const result=await page.evaluate(async()=>{
  // Empty chart: this test measures resource disposal, not market correctness.
  const workspace=new Vela.VelaWorkspace(document.querySelector('#chart'),{data:[],live:false,persist:false,layout:false});
  await new Promise(resolve=>setTimeout(resolve,50));
  const renderer=workspace.chart.rendererPort;renderer.setLoading(false);
  const animations=[],animate=Element.prototype.animate;
  Element.prototype.animate=function(...args){const animation=animate.apply(this,args);animations.push(animation);return animation;};
  let activeAfterLoads,activeAfterDestroy,activeAfterIndicatorStatus,activeAfterIndicatorRemoval;
  try {
   for(let i=0;i<200;i++){renderer.setLoading(true);renderer.setLoading(false);}
   activeAfterLoads=animations.filter(a=>a.playState!=='idle').length;
   const ui=renderer.inputsUI;ui.upsert('lifecycle-test','Lifecycle',[],{});
   for(let i=0;i<200;i++){ui.setStatus('lifecycle-test','loading');ui.setStatus('lifecycle-test','idle');}
   activeAfterIndicatorStatus=animations.filter(a=>a.playState!=='idle').length;
   ui.setStatus('lifecycle-test','loading');ui.remove('lifecycle-test');
   activeAfterIndicatorRemoval=animations.filter(a=>a.playState!=='idle').length;
   ui.upsert('lifecycle-destroy','Lifecycle',[],{});ui.setStatus('lifecycle-destroy','loading');
   renderer.setLoading(true);workspace.destroy();
   activeAfterDestroy=animations.filter(a=>a.playState!=='idle').length;
  } finally {for(const animation of animations)animation.cancel();Element.prototype.animate=animate;}
  const {mountSymbolSearch}=await import('/symbol-search.js');
  const host=document.querySelector('#search'),listeners=new Set();
  const add=host.addEventListener.bind(host),remove=host.removeEventListener.bind(host);
  host.addEventListener=(type,fn,...rest)=>{if(type==='keydown')listeners.add(fn);return add(type,fn,...rest);};
  host.removeEventListener=(type,fn,...rest)=>{if(type==='keydown')listeners.delete(fn);return remove(type,fn,...rest);};
  let selections=0;
  const options={inputId:'test-search',getAssets:()=>[{id:'btc',symbol:'BTCUSDT',name:'Bitcoin',sources:[{id:'binance'}]}],onSelect:()=>{selections++;}};
  for(let i=0;i<200;i++){const picker=mountSymbolSearch(host,options);picker.destroy();picker.destroy();}
  const listenersAfterDestroy=listeners.size;
  const picker=mountSymbolSearch(host,options),input=host.querySelector('input');
  picker.focus();input.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
  const keyboardFocusWorks=document.activeElement.matches('button.symbol-result');
  document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true}));
  const keyboardReturnWorks=document.activeElement===input;
  input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
  await Promise.resolve();await Promise.resolve();picker.destroy();
  return {activeAfterLoads,activeAfterDestroy,activeAfterIndicatorStatus,activeAfterIndicatorRemoval,listenersAfterDestroy,finalListeners:listeners.size,keyboardFocusWorks,keyboardReturnWorks,selections};
 });
 assert.deepEqual(result,{activeAfterLoads:0,activeAfterDestroy:0,activeAfterIndicatorStatus:0,activeAfterIndicatorRemoval:0,listenersAfterDestroy:0,finalListeners:0,keyboardFocusWorks:true,keyboardReturnWorks:true,selections:1});
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify(result,null,2));
} finally {await browser.close();}
