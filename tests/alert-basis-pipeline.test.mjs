import test from 'node:test';
import assert from 'node:assert/strict';
import {applyCorporateActions} from '../market-data/corporate-actions.mjs';
import {alertSourceContext,priceBasisCurrent} from '../prototype/price-basis.js';
import {createAlertEngine} from '../prototype/alert-engine.js';

for(const mode of ['split','back'])test(`${mode}-only custom feed creates and triggers an actual-price alert without requesting unsupported raw bars`,async()=>{
 const now=Date.now()/1000,date=new Date().toISOString().slice(0,10),symbol='EXAMPLE',id='custom_example',events=[{date:'2020-01-02',numerator:3,denominator:1}];
 const raw={bars:[{time:now-3600,open:90,high:95,low:89,close:93,volume:1}],quote:{price:31,time:now},metadata:{customRevision:1,priceBasis:{mode,complete:true,timezone:'UTC',events,checkedDate:date,...(mode==='back'?{quoteScale:3,anchorDate:'2019-01-01'}:{})}}};
 const processed=await applyCorporateActions(raw,{mapping:{id,symbol,custom:true},adjustment:'source',now});const source={id,symbol,...processed.metadata};const fields=alertSourceContext(source);
 assert.match(fields.priceBasisId,/^raw-/);assert.equal(fields.source,id);assert.equal(fields.sourceSymbol,symbol);
 let calls=0;
 const engine=createAlertEngine({load:async()=>({}),persist:async()=>{},getMarketCatalog:async()=>({assets:[{id:'test',sources:[{id,timeframes:['1d']}]}],sources:[{id}]}),fetchMarketBars:async args=>{calls++;assert.equal(args.adjustment,'source');assert.equal(args.source,id);return {source,quote:{...processed.quote,time:Math.ceil(Date.now()/1000)+1}};}});
 try{const created=await engine.request('POST','/api/alerts',{asset:'test',price:30,condition:'above',...fields});assert.equal(created.status,201);await engine.poll();const result=(await engine.request('GET','/api/alerts')).data;assert.equal(result.records[0].status,'triggered');assert.equal(result.records[0].price,30);assert.equal(result.records[0].priceBasis.mode,'raw');assert.equal(result.events[0].price,31);assert.equal(result.events.length,1);assert.ok(calls>0);}finally{await engine.stop();}
});
test('a missing basis is retried and recovers to a real alert; it is not permanently disabled',async()=>{
 const source={id:'binance',symbol:'BTCUSDT',priceBasis:{id:'not_applicable-none',mode:'not_applicable',verified:true,events:[]}},fields=alertSourceContext(source);let ready=false;
 const engine=createAlertEngine({load:async()=>({}),persist:async()=>{},fetchMarketBars:async()=>({source:ready?source:{id:source.id,symbol:source.symbol},quote:{price:101,time:Math.ceil(Date.now()/1000)+1}})});
 try{await engine.request('POST','/api/alerts',{asset:'btc',price:100,condition:'above',...fields});await engine.poll();let result=(await engine.request('GET','/api/alerts')).data;assert.equal(result.records[0].status,'active');assert.match(result.records[0].error,/价格口径/);assert.equal(result.events.length,0);ready=true;await engine.poll();result=(await engine.request('GET','/api/alerts')).data;assert.equal(result.records[0].status,'triggered');assert.equal(result.records[0].error,null);assert.equal(result.events.length,1);}finally{await engine.stop();}
});
test('cache freshness uses exchange dates and unknown contexts cannot be attached to alerts',()=>{
 const basis={checkedDate:'2026-01-01',timezone:'America/New_York'};assert.equal(priceBasisCurrent(basis,Date.parse('2026-01-02T04:59:59Z')/1000),true);assert.equal(priceBasisCurrent(basis,Date.parse('2026-01-02T05:00:00Z')/1000),false);assert.equal(priceBasisCurrent(null),false);assert.throws(()=>alertSourceContext({id:'yahoo',symbol:'TEST',priceBasis:{verified:false}}));
});
