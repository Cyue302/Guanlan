// Runs the shipped chart engine against deterministic fixture candles; no user data.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {checkDrawingTextures} from './drawing-texture-check.mjs';
const root=fileURLToPath(new URL('../prototype/',import.meta.url));
const server=createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<style>body{margin:0}#host{width:430px;height:560px}</style><div id="host"></div><script src="/vendor/vela.global.min.js"></script>');return;}
  const file=path.resolve(root,'.'+url.pathname);if(!file.startsWith(root))throw Error('path');
  res.setHeader('Content-Type','text/javascript; charset=utf-8');res.end(await readFile(file));
 }catch{res.writeHead(404);res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const browser=await chromium.launch({headless:true,executablePath:process.env.GUANLAN_TEST_CHROMIUM}),page=await browser.newPage({viewport:{width:1100,height:800}});
try{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(`http://127.0.0.1:${server.address().port}`);
 const result=await page.evaluate(async()=>{
  const {ChartSurface}=await import('/vela-adapter.js'),host=document.querySelector('#host');
  const bars=Array.from({length:400},(_,i)=>({time:1700000000+i*3600,open:100+i/10,close:100.5+i/10,high:102+i/10,low:99+i/10,volume:100}));
  const options={asset:{id:'btc',symbol:'BTCUSDT'},bars,timeframe:'1h',sourceData:{source:{id:'binance',symbol:'BTCUSDT'}}};
  const frame=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  let c=new ChartSurface(host,options);await c.ready();await frame();
  const engine=c.chart.renderer.renderer;
  engine.applyViewport({barSpacing:13,rightOffset:-80});
  const pane=engine.scene.panes.get('price');engine.setPaneLog('price',true);engine.setManualScale(pane,{min:90,max:180,log:true});
  c.chart.addNativeIndicator('rsi',{inputs:{length:9}});c.chart.addNativeIndicator('rsi',{inputs:{length:21}});await frame();
  for(const [i,p] of c.chart.panes.list().filter(p=>p.kind!=='price').entries()){
   engine.setPaneInvert(p.id,i===1);engine.setManualScale(engine.scene.panes.get(p.id),{min:10+i*10,max:90-i*10});
  }
  await frame();const saved=c.getNativeState();
  const checks=[];
  async function rebuild(width,{hidden=false,empty=false}={}){
   c.destroy();host.style.width=width+'px';host.style.display=hidden?'none':'';
   c=new ChartSurface(host,{...options,bars:empty?[]:bars,nativeState:saved});
   // A provider completion racing initial chart.ready() used to save boot zoom.
   c.update({...options});await c.ready();await frame();
   if(hidden){host.style.display='';c.resize();await frame();}
   const now=c.captureViewport(),price=c.chart.renderer.renderer.scene.panes.get('price');
   checks.push({width,hidden,empty,spacing:now.barSpacing,offset:now.rightOffset,manual:price.manualScale,log:c.chart.renderer.renderer.scene.logScale,scales:now.priceScales,observerReleased:!c.viewportObserver});
  }
  await rebuild(980);await rebuild(430);await rebuild(980,{hidden:true});await rebuild(430,{empty:true});
  c.destroy();return {before:saved.viewport,checks};
 });
 for(const c of result.checks){
  assert.ok(Math.abs(c.spacing-result.before.barSpacing)<.01,JSON.stringify(c));
  assert.ok(Math.abs(c.offset-result.before.rightOffset)<.01,JSON.stringify(c));
  assert.deepEqual(c.manual,result.before.priceScales.find(p=>p.price).manual);assert.equal(c.log,true);assert.deepEqual(c.scales,result.before.priceScales);assert.equal(c.observerReleased,true);
 }
 assert.deepEqual(errors,[]);
 const textureChecks=[];
 for(const android of [false,true]){
  const probe=await browser.newPage({viewport:{width:1100,height:800},deviceScaleFactor:2.625,...(android?{userAgent:'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/133.0.0.0 Mobile Safari/537.36'}:{})});
  try{probe.on('pageerror',e=>errors.push(e.message));await probe.goto(`http://127.0.0.1:${server.address().port}`);textureChecks.push({android,...await probe.evaluate(checkDrawingTextures)});}finally{await probe.close();}
 }
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify({passed:true,...result,textureChecks},null,2));
}finally{await browser.close();await new Promise(r=>server.close(r));}
