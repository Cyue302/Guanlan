import test from 'node:test';import assert from 'node:assert/strict';import {alertReached,createAlertService} from '../server-alerts.mjs';import {mkdtemp,rm} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {Readable} from 'node:stream';
const testSource={id:'binance',symbol:'BTCUSDT',name:'Test feed',priceBasis:{id:'test-basis',verified:true,mode:'not_applicable',events:[]}};
test('price rules use actual crossings and do not invent previous observations',()=>{assert.equal(alertReached({condition:'cross',price:100},101,undefined),false);assert.equal(alertReached({condition:'cross',price:100},101,99),true);assert.equal(alertReached({condition:'above',price:100},101),true);assert.equal(alertReached({condition:'below',price:100},101),false);assert.equal(alertReached({condition:'above',price:100},NaN),false);});
test('alerts persist and only trigger from a new actual quote after arming',async()=>{
const dir=await mkdtemp(path.join(os.tmpdir(),'market-alert-test-'));let quote={price:101,time:1};const storagePath=path.join(dir,'alerts.json');const service=createAlertService({storagePath,fetchMarketBars:async()=>({quote,source:testSource,delay:{label:'test'}})});
const request=async(method,url,b)=>{let result;const req=Readable.from(b?[JSON.stringify(b)]:[]);req.method=method;req.headers={host:'localhost:4173','content-type':'application/json'};const res={writeHead(status){this.status=status},end(body){result={status:this.status,...JSON.parse(body)}}};await service.handle(req,res,new URL(url,'http://localhost:4173'));return result;};
try{await request('POST','/api/alerts',{asset:'btc',source:'binance',price:100,condition:'above'});await service.poll();let state=await request('GET','/api/alerts');assert.equal(state.events.length,0);quote={price:101,time:Math.ceil(Date.now()/1000)+1};await service.poll();state=await request('GET','/api/alerts');assert.equal(state.events.length,1);await service.poll();assert.equal((await request('GET','/api/alerts')).events.length,1);const restored=createAlertService({storagePath,fetchMarketBars:async()=>({quote})});await restored.ready;await restored.stop();}finally{await service.stop();await rm(dir,{recursive:true,force:true});}
});

const alertDeferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
const alertQuote=(price=101,time=Math.ceil(Date.now()/1000)+1)=>({quote:{price,time},source:testSource,delay:{label:'test'}});
async function alertHarness(options={}){
  const dir=await mkdtemp(path.join(os.tmpdir(),'alert-state-test-'));let fetcher=async()=>alertQuote(1,1);
  const service=createAlertService({storagePath:path.join(dir,'alerts.json'),fetchMarketBars:async args=>{const data=await fetcher(args);return {...data,source:data?{...(data.source||testSource),id:args.source==='auto'?'binance':args.source,symbol:args.asset==='sh'?'1.000300':'BTCUSDT'}:undefined};},...options});await service.ready;
  async function request(method,url='/api/alerts',body,headers={}){const req=Readable.from(body?[JSON.stringify(body)]:[]);req.method=method;req.headers={host:'localhost:4173','content-type':'application/json',...headers};let result;const res={writeHead(status){this.status=status;},end(value){result={httpStatus:this.status,...JSON.parse(value)};}};await service.handle(req,res,new URL(url,'http://localhost:4173'));return result;}
  return {service,request,setFetcher(fn){fetcher=fn;},async create(extra={}){const reply=await request('POST','/api/alerts',{asset:'btc',source:'binance',price:100,condition:'above',...extra});assert.equal(reply.httpStatus,201);await service.poll();return reply.record;},async close(){await service.stop();await rm(dir,{recursive:true,force:true});}};
}

test('invalid PATCH cannot mutate a live alert or arm it at an invalid threshold',async()=>{
  const h=await alertHarness();try{const r=await h.create();const before=(await h.request('GET')).records[0];
    assert.equal((await h.request('PATCH',`/api/alerts/${r.id}`,{price:-1,condition:'below'})).httpStatus,400);
    assert.deepEqual((await h.request('GET')).records[0],before);
    assert.equal((await h.request('PATCH',`/api/alerts/${r.id}`,{price:200,status:'not-a-state'})).httpStatus,400);
    assert.deepEqual((await h.request('GET')).records[0],before);
  }finally{await h.close();}
});

for(const action of ['pause','delete','rearm'])test(`${action} while a quote is pending prevents that old poll from triggering`,async()=>{
  const h=await alertHarness();try{const r=await h.create();const entered=alertDeferred(),quote=alertDeferred();h.setFetcher(async()=>{entered.resolve();return quote.promise;});
    const pending=h.service.poll();await entered.promise;
    if(action==='delete')await h.request('DELETE',`/api/alerts/${r.id}`);
    else await h.request('PATCH',`/api/alerts/${r.id}`,{status:action==='pause'?'paused':'active'});
    quote.resolve(alertQuote());await pending;
    const state=await h.request('GET');assert.equal(state.events.length,0);
    if(action==='delete')assert.equal(state.records.length,0);else assert.equal(state.records[0].status,action==='pause'?'paused':'active');
  }finally{await h.close();}
});

test('stop aborts a hung feed and late data cannot trigger or write new alerts',async()=>{
  const h=await alertHarness();try{await h.create();const entered=alertDeferred(),quote=alertDeferred();let signal;
    h.setFetcher(async options=>{signal=options.signal;entered.resolve();return quote.promise;});const pending=h.service.poll();await entered.promise;
    await h.service.stop();assert(signal.aborted);quote.resolve(alertQuote());await pending;await new Promise(r=>setImmediate(r));
    const state=await h.request('GET');assert.equal(state.events.length,0);assert.equal(state.records[0].status,'active');
  }finally{await h.close();}
});

test('quote timeout is visible and does not permanently block later polling',async()=>{
  const h=await alertHarness({fetchTimeoutMs:15});try{await h.create();h.setFetcher(()=>new Promise(()=>{}));await h.service.poll();
    let state=await h.request('GET');assert.equal(state.records[0].error,'行情请求超时');assert.equal(state.events.length,0);
    h.setFetcher(async()=>alertQuote());await h.service.poll();state=await h.request('GET');assert.equal(state.events.length,1);assert.equal(state.records[0].error,null);
  }finally{await h.close();}
});

test('malformed quote data cannot abort valid alerts from another source',async()=>{
  const h=await alertHarness();try{await h.create();await h.create({asset:'sh',source:'eastmoney'});
    h.setFetcher(async({asset})=>asset==='btc'?undefined:alertQuote());await h.service.poll();const state=await h.request('GET');
    assert.equal(state.events.length,1);assert.equal(state.events[0].asset,'sh');assert.equal(state.records.find(r=>r.asset==='btc').error,'数据源没有可验证时间的报价');
  }finally{await h.close();}
});

test('custom source alerts select a supported timeframe and reject unmapped pairs',async()=>{
  const catalog={assets:[{id:'btc',sources:[{id:'custom_test',timeframes:['1h']}]}],sources:[{id:'auto'},{id:'custom_test'},{id:'other'}]};
  const h=await alertHarness({getMarketCatalog:async()=>catalog});let observed;
  h.setFetcher(async args=>{observed=args;return {quote:{price:90,time:Math.ceil(Date.now()/1000)+1}};});
  try{
    const record=await h.create({source:'custom_test'});assert.equal(observed.timeframe,'1h');
    const bad=await h.request('POST','/api/alerts',{asset:'btc',source:'other',price:100,condition:'above'});assert.equal(bad.httpStatus,400);
    catalog.sources=[];catalog.assets=[];
    const paused=await h.request('PATCH',`/api/alerts/${record.id}`,{status:'paused'});assert.equal(paused.httpStatus,200);assert.equal(paused.record.status,'paused');
    assert.equal((await h.request('PATCH',`/api/alerts/${record.id}`,{status:'active'})).httpStatus,400);
  }finally{await h.close();}
});

test('alert creation rejects cross-origin and form-style CSRF requests',async()=>{
  const h=await alertHarness();try{const body={asset:'btc',price:100};
    assert.equal((await h.request('POST','/api/alerts',body,{origin:'https://evil.test'})).httpStatus,403);
    assert.equal((await h.request('POST','/api/alerts',body,{'content-type':'text/plain'})).httpStatus,415);
    assert.equal((await h.request('GET')).records.length,0);
  }finally{await h.close();}
});
