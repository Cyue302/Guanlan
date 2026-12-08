import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import {toChartPrice,toActualPrice,alertBasisId,alertSourceContext} from '../prototype/price-basis.js';

const appSource=readFileSync(new URL('../prototype/app.js',import.meta.url),'utf8');
const alertSource=appSource.slice(appSource.indexOf('let alertRecords='),appSource.indexOf('let lastTVIdentity='));
const copy=value=>JSON.parse(JSON.stringify(value));
class AlertElement extends EventTarget { constructor(){super();this.isConnected=true;this.disabled=false;this.value='';this.textContent='';this.dataset={};} }
function uiHarness(initial=[]){
  const elements=new Map([['#alert-count',new AlertElement()],['#utility-dialog',new AlertElement()]]),calls=[],toasts=[],timers=new Map();
  let nextTimer=0,html='',opens=0,records=copy(initial),failure=false;
  const context={toChartPrice,toActualPrice,alertBasisId,alertSourceContext,fetchBars:async()=>({source:{id:'binance',symbol:'BTCUSDT',priceBasis:{id:'not_applicable-none',mode:'not_applicable',verified:true}}}),workspaceStopping:false,personalSync:null,document:{body:{dataset:{}}},Event,Date,Map,Set,Promise,queueMicrotask,chartInstances:[],
    setTimeout(fn){const id=++nextTimer;timers.set(id,fn);return id;},clearTimeout(id){timers.delete(id);},
    $:selector=>elements.get(selector),$$:()=>[],assetById:id=>({id,name:id}),formatPrice:(_id,price)=>String(price),formatTime:value=>String(value),escapeHTML:value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;'),toast:message=>toasts.push(message),
    openUtility(_title,_subtitle,value){html=value;opens++;for(const [key,element]of elements)if(!['#alert-count','#utility-dialog'].includes(key)){element.isConnected=false;elements.delete(key);}for(const match of value.matchAll(/<(?:input|select|button|p)\b[^>]*\bid="([^"]+)"[^>]*>/g)){const node=new AlertElement();node.value=/\bvalue="([^"]*)"/.exec(match[0])?.[1]||(/condition/.test(match[1])?'cross':'');elements.set('#'+match[1],node);}},
    closeDialog(){elements.get('#utility-dialog').dispatchEvent(new Event('close'));},
    fetch:async(url,options={})=>{calls.push({url,method:options.method||'GET',body:options.body?JSON.parse(options.body):undefined});if(failure)throw Error('本机服务未连接');let value;
      if(options.method==='PATCH'){const id=url.split('/').at(-1),r=records.find(r=>r.id===id);Object.assign(r,JSON.parse(options.body));value={ok:true,record:copy(r)};}
      else if(options.method==='POST'){const r={id:'new-rule',...JSON.parse(options.body),status:'active'};records.push(r);value={ok:true,record:copy(r)};}
      else value={ok:true,records:copy(records),events:[],monitor:{running:true}};
      return {ok:true,json:async()=>value};},
  };
  vm.runInNewContext(alertSource+`;globalThis.api={alertRuleStatus,alertDrawingRule,installChartAlerts,syncAlertDrawings,pollAlerts,configurePriceAlert,editAlertRule,openAlerts,setRecords(records){alertRecords=records;alertServiceAvailable=true;alertMonitorRunning=true;}}`,context);
  context.api.setRecords(copy(initial));
  return {context,api:context.api,elements,calls,toasts,get html(){return html;},get opens(){return opens;},fail(){failure=true;},async flushTimers(){const tasks=[...timers.values()];timers.clear();await Promise.all(tasks.map(fn=>fn()));},get timers(){return timers;}};
}
function uiChart(h,drawings){
  let docs=copy(drawings),tool=null;const callbacks=new Map();
  const emit=(name,data)=>{for(const callback of callbacks.get(name)||[])callback(data);};
  const instance={options:{sourceData:{source:{id:'binance',symbol:'BTCUSDT',priceBasis:{id:'not_applicable-none',mode:'not_applicable',verified:true}}}},container:new EventTarget(),unsubs:[],destroyed:false,getDrawingList:()=>copy(docs),chart:{on(name,callback){const entries=callbacks.get(name)||new Set();entries.add(callback);callbacks.set(name,entries);return()=>entries.delete(callback);},drawings:{getTool:()=>tool,update(id,patch){docs=docs.map(d=>d.id===id?{...d,...copy(patch)}:d);emit('drawing:edited',{id});}}}};
  h.context.chartInstances.push(instance);h.api.installChartAlerts(instance,{assetId:'btc',source:'binance'});
  return {instance,emit,get docs(){return docs;},setTool(value){tool=value;},create(d){docs.push(copy(d));emit('drawing:created',{id:d.id});},remove(id){docs=docs.filter(d=>d.id!==id);emit('drawing:removed',{id});},dispose(){instance.destroyed=true;instance.unsubs.forEach(fn=>fn());}};
}
const uiRule={id:'rule-1',asset:'btc',source:'binance',price:100,condition:'above',status:'active'};
const uiDrawing={id:'drawing-1',type:'pricealert',anchors:[{time:1,price:100}],props:{alertId:'rule-1',status:'监测中',condition:'above'}};

test('back-adjusted alert drawing converts to an actual target and does not adopt an outdated event revision',async()=>{
  const h=uiHarness([{...uiRule,priceBasisId:'raw-new'}]),chart=uiChart(h,[uiDrawing]);
  chart.instance.options={sourceData:{source:{id:'binance',symbol:'BTCUSDT',priceBasis:{mode:'back',verified:true,revision:'new',quoteScale:3}}}};
  h.api.syncAlertDrawings();assert.equal(chart.docs[0].anchors[0].price,300);
  chart.instance.chart.drawings.update('drawing-1',{anchors:[{time:1,price:360}]});await h.flushTimers();
  assert.deepEqual(h.calls.find(c=>c.method==='PATCH').body,{price:120,source:'binance',sourceSymbol:'BTCUSDT',priceBasisId:'raw-new'});
  h.api.setRecords([{...uiRule,price:50,priceBasisId:'raw-old'}]);h.api.syncAlertDrawings();assert.equal(chart.docs[0].anchors[0].price,360);
  chart.dispose();
});

test('alert status prioritizes paused/triggered over stale quote errors and waiting labels',()=>{
  const {api}=uiHarness();
  assert.equal(api.alertRuleStatus({...uiRule,status:'paused',error:'failed',waiting:'等待新报价'}),'已暂停');
  assert.equal(api.alertRuleStatus({...uiRule,status:'triggered',waiting:'等待新报价'}),'已触发');
  assert.equal(api.alertRuleStatus({...uiRule,error:'failed'}),'行情错误');
  assert.equal(api.alertRuleStatus(uiRule,{available:false,running:true}),'连接中断 · 状态未确认');
  assert.equal(api.alertRuleStatus(uiRule,{available:true,running:false}),'服务未监测');
});

test('native clone is unbound and moving/deleting it cannot patch or pause the original rule',async()=>{
  const h=uiHarness([uiRule]),chart=uiChart(h,[uiDrawing]);
  assert.equal(chart.docs[0].props.alertDrawingId,'drawing-1');
  chart.create({...copy(chart.docs[0]),id:'clone'});await Promise.resolve();
  assert.equal(h.opens,0);assert.equal(chart.docs.find(d=>d.id==='clone').props.alertId,null);
  chart.instance.chart.drawings.update('clone',{anchors:[{time:1,price:200}]});chart.remove('clone');await h.flushTimers();
  assert.equal(h.calls.length,0);assert.equal(chart.docs[0].props.alertId,'rule-1');
  chart.remove('drawing-1');await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.calls.filter(call=>call.method==='PATCH').length,1);assert.deepEqual(h.calls[0].body,{status:'paused'});
  chart.dispose();
});

test('only recent interactive placement opens configuration; cancelling leaves original rules untouched',async()=>{
  const h=uiHarness([uiRule]),chart=uiChart(h,[uiDrawing]);
  chart.emit('drawing:replaced',{cause:'load'});assert.equal(h.opens,0);
  chart.setTool('pricealert');chart.instance.container.dispatchEvent(new Event('pointerdown'));
  chart.create({id:'new-drawing',type:'pricealert',anchors:[{time:1,price:90}],props:{}});await Promise.resolve();
  assert.equal(h.opens,1);assert(h.elements.get('#activate-price-rule'));
  h.context.closeDialog();assert.equal(h.calls.length,0);assert.equal(chart.docs[0].props.alertId,'rule-1');
  assert.equal(chart.docs.find(d=>d.id==='new-drawing').props.alertId,null);chart.dispose();
});

test('a failed service refresh marks chart and list unknown instead of claiming cached monitoring',async()=>{
  const h=uiHarness([uiRule]),chart=uiChart(h,[uiDrawing]);h.fail();
  assert.equal(await h.api.pollAlerts(),false);
  assert.equal(chart.docs[0].props.status,'连接中断 · 状态未确认');
  await h.api.openAlerts();assert.match(h.html,/无法连接告警服务/);assert.match(h.html,/状态未确认/);assert.match(h.html,/disabled/);assert.doesNotMatch(h.html,/ · 监测中<\/b>/);
  assert.equal(h.calls.filter(call=>call.method==='PATCH').length,0);chart.dispose();
});

test('editing price and condition updates the server and line without unpausing the rule or feeding back another PATCH',async()=>{
  const record={...uiRule,status:'paused'},h=uiHarness([record]),chart=uiChart(h,[uiDrawing]);
  h.api.editAlertRule(record);h.elements.get('#edit-alert-price').value='125';h.elements.get('#edit-alert-condition').value='below';
  await h.elements.get('#save-alert-rule').onclick();
  const patches=h.calls.filter(call=>call.method==='PATCH');assert.equal(patches.length,1);assert.deepEqual(patches[0].body,{price:125,condition:'below',source:'binance',sourceSymbol:'BTCUSDT',priceBasisId:'not_applicable-none'});
  assert.equal(chart.docs[0].anchors[0].price,125);assert.equal(chart.docs[0].props.condition,'below');assert.equal(chart.docs[0].props.status,'已暂停');chart.dispose();
});

test('independent alert edits do not cancel one another and returning to the original price cancels a pending edit',async()=>{
  const secondRule={...uiRule,id:'rule-2',price:200},secondDrawing={...copy(uiDrawing),id:'drawing-2',anchors:[{time:1,price:200}],props:{...uiDrawing.props,alertId:'rule-2'}};
  const h=uiHarness([uiRule,secondRule]),chart=uiChart(h,[uiDrawing,secondDrawing]);
  chart.instance.chart.drawings.update('drawing-1',{anchors:[{time:1,price:150}]});
  chart.instance.chart.drawings.update('drawing-2',{anchors:[{time:1,price:250}]});assert.equal(h.timers.size,2);
  chart.instance.chart.drawings.update('drawing-1',{anchors:[{time:1,price:100}]});assert.equal(h.timers.size,1);
  await h.flushTimers();const patches=h.calls.filter(call=>call.method==='PATCH');assert.equal(patches.length,1);assert.equal(patches[0].url,'/api/alerts/rule-2');assert.deepEqual(patches[0].body,{price:250,source:'binance',sourceSymbol:'BTCUSDT',priceBasisId:'not_applicable-none'});chart.dispose();
});
