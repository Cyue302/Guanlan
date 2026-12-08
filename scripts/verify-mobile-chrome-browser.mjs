// Deterministic CSS geometry regression. No device, account or market requests.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {mobileChromeInsets,mobileVisibleCharts} from '../prototype/mobile-policy.js';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const browser=await chromium.launch({headless:true,executablePath:process.env.GUANLAN_TEST_CHROMIUM});
const page=await browser.newPage();
const css=(await Promise.all(['style.css','layout.css'].map(name=>readFile(new URL('../prototype/'+name,import.meta.url),'utf8')))).join('\n');
const devices=[
 {name:'iPhone',platform:'ios',phone:true,width:402,height:874,safeArea:{top:62,bottom:34}},
 {name:'iPad',platform:'ios',tablet:true,width:834,height:1210,safeArea:{top:32,bottom:20}},
 {name:'Duo closed',platform:'ios',foldable:true,expanded:false,width:466,height:678,safeArea:{top:2,bottom:34}},
 {name:'Duo open',platform:'ios',foldable:true,expanded:true,width:951,height:669,safeArea:{top:2,bottom:34}},
 {name:'Android landscape',platform:'android',phone:true,width:915,height:412,safeArea:{top:24,left:42,bottom:24}},
 {name:'Android portrait',platform:'android',phone:true,width:412,height:915,safeArea:{top:24,bottom:24}},
];
try{
 await page.setContent(`<html><head><style>${css}</style></head><body class="tv-mobile" data-mobile-tab="chart"><div class="app-shell wl-managed"><main class="terminal"><div class="chart-toolbar">品种 周期</div><div class="main-workspace"><section class="chart-column"><div class="chart-stage"><div class="chart-area"><div id="chart-grid" class="chart-grid"></div></div></div></section></div></main></div><section id="mobile-menu-view" class="mobile-screen"><header class="m-screen-head">菜单</header><div class="m-screen-body">设置</div></section><nav class="tv-mobile-tabbar">${['自选','图表','警报','研究','菜单'].map(label=>`<button><svg viewBox="0 0 24 24"></svg><span>${label}</span></button>`).join('')}</nav></body></html>`);
 for(const device of devices){
  await page.setViewportSize({width:device.width,height:device.height});
  await page.evaluate(({device,insets,count})=>{
   const root=document.documentElement;
   root.dataset.mobileForm=device.foldable?(device.expanded?'expanded':'folded'):device.tablet?'tablet':'phone';
   for(const edge of ['top','right','bottom','left'])root.style.setProperty('--mobile-safe-'+edge,insets[edge]+'px');
   root.style.setProperty('--mobile-tab-bottom',insets.tabBottom+'px');
   const grid=document.querySelector('#chart-grid');grid.className='chart-grid layout-'+count;
   grid.innerHTML=Array.from({length:count},(_,i)=>`<article class="chart-card" data-test-chart="${i}"></article>`).join('');
  },{device,insets:mobileChromeInsets(device),count:mobileVisibleCharts(device).length});
  for(const tab of ['chart','menu']){
   await page.evaluate(tab=>{document.body.dataset.mobileTab=tab;},tab);
   const box=await page.evaluate(()=>{
    const rect=selector=>{const r=document.querySelector(selector).getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom,right:r.right};};
    return {shell:rect(document.body.dataset.mobileTab==='chart'?'.app-shell':'#mobile-menu-view'),nav:rect('.tv-mobile-tabbar'),grid:rect('#chart-grid'),overflow:document.documentElement.scrollWidth>innerWidth};
   });
   assert.equal(box.shell.x,0,device.name+' '+tab+' left');
   assert.equal(box.shell.width,device.width,device.name+' '+tab+' full width');
   assert.equal(box.nav.width,device.width);assert.equal(box.nav.bottom,device.height);
   assert.equal(box.overflow,false);
   assert.ok(box.nav.height<=80,device.name+' compact navigation');
   if(tab==='chart')assert.ok(Math.abs(box.grid.bottom+ (device.width>device.height?36:42)-box.nav.y)<2,device.name+' no extra bottom gap');
  }
 }
 console.log('PASS 12 mobile chart/menu geometry cases, including live viewport changes');
}finally{await browser.close();}
