import test from 'node:test';
import assert from 'node:assert/strict';

let moduleId=0;
const epoch=1700000000;
// All values below are isolated test fixtures, never production fallback data.
function payload({offset=0,count=4,base=100,provider='tradingview',symbol='TEST:SPX',volumeKind='real',volumeUnit='shares',quoteTime,quotePrice}={}){
  const bars=Array.from({length:count},(_,i)=>({time:epoch+(offset+i)*3600,open:base+i,high:base+i+2,low:base+i-1,close:base+i+1,volume:100+i}));
  return {ok:true,bars,timeframe:'1h',source:{id:provider,name:`测试 ${provider}`,symbol,volumeKind,volumeUnit},quote:{time:quoteTime??bars.at(-1)?.time,price:quotePrice??bars.at(-1)?.close,changePercent:1.25},asOf:bars.at(-1)?.time,fetchedAt:epoch+100000,delay:{label:'测试时间'},limits:{maxBars:1000,refreshSeconds:30},coverage:{from:bars[0]?.time,to:bars.at(-1)?.time,count:bars.length,rangeRequestSupported:false},warnings:[]};
}

async function harness(t){
  const client=await import(`../prototype/data.js?data-client-test=${++moduleId}`);
  const previousLocation=Object.getOwnPropertyDescriptor(globalThis,'location');
  Object.defineProperty(globalThis,'location',{configurable:true,writable:true,value:{protocol:'http:'}});
  t.after(()=>{if(previousLocation)Object.defineProperty(globalThis,'location',previousLocation);else delete globalThis.location;});
  const requests=[];
  t.mock.method(globalThis,'fetch',(url,options)=>new Promise((resolve,reject)=>requests.push({url:new URL(url,'http://test.invalid'),options,resolve:result=>resolve({ok:true,status:200,json:async()=>result}),reject})));
  const begin=async(options={})=>{const promise=client.fetchBars('spx','1h',options);await Promise.resolve();return {promise,request:requests.at(-1)};};
  const load=async(result=payload(),options={})=>{const {promise,request}=await begin(options);request.resolve(result);return promise;};
  return {client,requests,begin,load,asset:()=>client.ASSETS.find(asset=>asset.id==='spx')};
}

test('source/account configuration invalidation rejects an old in-flight quote and allows a fresh request',async t=>{
  const {client,begin}=await harness(t);
  const old=await begin();client.invalidateMarketData();const fresh=await begin();
  fresh.request.resolve(payload({base:200}));await fresh.promise;
  old.request.resolve(payload({base:100}));await assert.rejects(old.promise,/配置已改变/);
  assert.equal(client.getSnapshot('spx','1h').quote.price,204);
});

test('editing a custom endpoint revision never splices its old history into the replacement feed',async t=>{
  const {load}=await harness(t);const old=payload({provider:'custom_test',count:10});old.source.customRevision='before';await load(old);
  const replacement=payload({provider:'custom_test',count:4,base:500});replacement.source.customRevision='after';
  const result=await load(replacement,{force:true});assert.equal(result.bars.length,4);assert.equal(result.bars[0].open,500);
});

test('adjustment versions cannot merge old cache, quote basis or backfilled history',async t=>{
  const {client,load,requests}=await harness(t);
  const before=payload({count:10});before.source.priceBasis={id:'split-before',verified:true};await load(before);
  const after=payload({count:4,offset:6,base:20});after.source.priceBasis={id:'split-after',verified:true};
  const fresh=await load(after,{force:true});assert.equal(fresh.bars.length,4);assert.equal(fresh.bars[0].open,20);
  const olderTask=client.loadOlderBars('spx','1h',{source:'auto'});await new Promise(r=>setImmediate(r));
  const historical=payload({count:4,offset:-4});historical.source.priceBasis=before.source.priceBasis;
  requests.at(-1).resolve(historical);await assert.rejects(olderTask,/口径已改变/);
  assert.equal(client.getSnapshot('spx','1h').bars.length,4);
  assert.notEqual(client.marketKey('spx','1h','auto','raw'),client.marketKey('spx','1h','auto','split'));
});

test('custom identities join the chart catalog; removing a source keeps an explicit unavailable identity without substituting another asset',async t=>{
  const {client}=await harness(t);
  const assets=[{id:'custom_abc_sol',name:'SOL',symbol:'SOLUSDT',decimals:4,color:'#ff00aa'}];
  client.applyMarketCatalog({assets,sources:[{id:'auto',name:'自动'},{id:'custom_abc',name:'我的源'}]});
  assert.equal(client.ASSETS.find(a=>a.id===assets[0].id).decimals,4);
  assert.ok(client.MARKET_SOURCES.some(s=>s.id==='custom_abc'));
  client.applyMarketCatalog({assets:[],sources:[{id:'auto',name:'自动'}]});
  assert.equal(client.ASSETS.find(a=>a.id===assets[0].id).unavailable,true);
  assert.ok(!client.MARKET_SOURCES.some(s=>s.id==='custom_abc'));
});

test('fresh cache honours source limits and force refresh; identical in-flight requests are coalesced',async t=>{
  const {client,requests,begin}=await harness(t);
  const first=await begin({limit:1000}), second=client.fetchBars('spx','1h',{limit:1000});
  await Promise.resolve();assert.equal(requests.length,1);
  const response=payload();response.limits.maxBars=4;first.request.resolve(response);
  const snapshot=await first.promise;assert.equal(await second,snapshot);
  assert.equal(await client.fetchBars('spx','1h',{limit:1000}),snapshot);assert.equal(requests.length,1);
  const forced=await begin({limit:1000,force:true});assert.equal(requests.length,2);
  forced.request.resolve(payload({offset:1}));assert.notEqual(await forced.promise,snapshot);
});

test('a late older success cannot replace a newer snapshot or current quote',async t=>{
  const {client,begin,asset}=await harness(t);
  const old=await begin({limit:1000}), newer=await begin({limit:500});
  newer.request.resolve(payload({offset:10,base:200}));const current=await newer.promise;
  old.request.resolve(payload({base:10}));assert.equal(await old.promise,current);
  assert.equal(client.getSnapshot('spx','1h'),current);assert.equal(asset().price,203+1);
  assert.equal(client.getBars('spx').length,4,'late larger request must not replace the chosen revision');
});

test('late failure cannot mark a newer successful snapshot stale',async t=>{
  const {client,begin}=await harness(t);
  const old=await begin({limit:1000}), newer=await begin({limit:500});
  newer.request.resolve(payload({offset:10}));const current=await newer.promise;
  const rejected=assert.rejects(old.promise,/older request failed/);old.request.reject(Error('older request failed'));await rejected;
  assert.equal(client.getSnapshot('spx','1h'),current);assert.equal(current.error,null);assert.equal(current.stale,false);
});

test('a newer failure retains the real success that arrived after the failing request started',async t=>{
  const {client,begin}=await harness(t);
  const first=await begin({limit:1000}), second=await begin({limit:500});
  first.request.resolve(payload({offset:2}));const real=await first.promise;
  const rejected=assert.rejects(second.promise,/offline/);second.request.reject(Error('offline'));await rejected;
  const cached=client.getSnapshot('spx','1h');
  assert.equal(cached.bars,real.bars);assert.equal(cached.source,real.source);assert.equal(cached.receivedAt,real.receivedAt);
  assert.equal(cached.error,'offline');assert.equal(cached.stale,true);
});

test('an older success arriving after a newer failure cannot erase that failure or replace its cache',async t=>{
  const {client,load,begin}=await harness(t);
  const seed=await load(payload());
  const old=await begin({limit:1000,force:true}), newer=await begin({limit:500,force:true});
  const rejected=assert.rejects(newer.promise,/new failure/);newer.request.reject(Error('new failure'));await rejected;
  const failed=client.getSnapshot('spx','1h');assert.equal(failed.bars,seed.bars);
  old.request.resolve(payload({base:999}));assert.equal(await old.promise,failed);
  assert.equal(client.getSnapshot('spx','1h'),failed);assert.equal(failed.error,'new failure');
});

test('same identified series retains a longer real history and accepts revised overlap without mutation',async t=>{
  const {client,load}=await harness(t);
  const original=await load(payload({count:8}));const before=JSON.stringify(original);
  const changed=payload({offset:6,count:2,base:300});
  const updated=await load(changed,{force:true});
  assert.equal(updated.bars.length,8);assert.deepEqual(updated.bars.slice(0,6),original.bars.slice(0,6));
  assert.deepEqual(updated.bars.slice(6),changed.bars);
  assert.equal(updated.coverage.count,8);assert.equal(updated.coverage.from,original.bars[0].time);
  assert.equal(updated.coverage.to,changed.bars.at(-1).time);assert.equal(updated.coverage.rangeRequestSupported,false);
  assert.equal(JSON.stringify(original),before);assert.equal(client.getSnapshot('spx','1h'),updated);
});

test('automatic source, symbol or volume-unit changes never splice histories together',async t=>{
  const {load}=await harness(t);
  for(const change of [{provider:'yahoo'},{symbol:'OTHER:SPX'},{volumeKind:'tick',volumeUnit:'ticks'},{volumeUnit:'contracts'}]){
    await load(payload({count:8}),{force:true});
    const incoming=payload({count:2,offset:6,...change});const updated=await load(incoming,{force:true});
    assert.deepEqual(updated.bars,incoming.bars,JSON.stringify(change));assert.deepEqual(updated.source,incoming.source);
  }
});

test('missing source identity is insufficient evidence to merge historical bars',async t=>{
  const {load}=await harness(t);
  const first=payload({count:8}),second=payload({count:2,offset:6});delete first.source;delete second.source;
  await load(first);const updated=await load(second,{force:true});assert.deepEqual(updated.bars,second.bars);
});

test('history ranges return their own data and warnings without replacing latest cache or quote',async t=>{
  const {client,load,begin,asset}=await harness(t);
  const current=await load(payload({offset:20})),quoteBefore={...asset()};
  const history=await begin({from:0,to:epoch+7200,limit:2});
  assert.equal(history.request.url.searchParams.get('from'),'0');
  assert.equal(history.request.url.searchParams.get('to'),String(epoch+7200));
  const response=payload({count:2,base:10,quoteTime:epoch+1000000,quotePrice:999});response.warnings=['历史覆盖不完整'];
  history.request.resolve(response);const result=await history.promise;
  assert.deepEqual(result.bars,response.bars);assert.deepEqual(result.warnings,response.warnings);
  assert.equal(client.getSnapshot('spx','1h'),current);assert.deepEqual(asset(),quoteBefore);
  const failed=await begin({from:epoch,to:epoch+3600});const rejection=assert.rejects(failed.promise,/history unavailable/);
  failed.request.reject(Error('history unavailable'));await rejection;
  assert.equal(client.getSnapshot('spx','1h'),current);assert.equal(current.error,null);
});

test('history requests neither seed the latest cache nor supersede an in-flight latest request',async t=>{
  const {client,begin,asset}=await harness(t);
  const latest=await begin(),history=await begin({from:epoch,to:epoch+3600});
  history.request.resolve(payload({count:2}));await history.promise;
  assert.equal(client.getSnapshot('spx','1h'),undefined);assert.equal(asset().price,undefined);
  latest.request.resolve(payload({offset:10}));const current=await latest.promise;
  assert.equal(client.getSnapshot('spx','1h'),current);assert.equal(current.bars[0].time,epoch+36000);
});

test('separate source keys remain isolated and old source responses cannot replace a newer global quote',async t=>{
  const {client,begin,asset}=await harness(t);
  const old=await begin({source:'tradingview'}),newer=await begin({source:'yahoo'});
  newer.request.resolve(payload({provider:'yahoo',base:200,quoteTime:epoch+10000}));const current=await newer.promise;
  old.request.resolve(payload({quotePrice:999,quoteTime:epoch+20000}));const previous=await old.promise;
  assert.equal(client.getSnapshot('spx','1h','yahoo'),current);assert.equal(client.getSnapshot('spx','1h','tradingview'),previous);
  assert.equal(asset().price,current.quote.price);assert.equal(asset().quoteSource,'测试 yahoo');
  client.setPreferredSource('yahoo');assert.equal(client.getSnapshot('spx','1h'),current);
});

test('invalid quote timestamps cannot overwrite a known current price',async t=>{
  const {load,asset}=await harness(t);
  await load();const before={...asset()};const invalid=payload({offset:2,quotePrice:999});delete invalid.quote.time;
  await load(invalid,{force:true});assert.deepEqual(asset(),before);
});

test('an invalid data response marks retained real bars stale and a successful retry clears the error',async t=>{
  const {client,load,begin}=await harness(t);
  const seed=await load();const broken=await begin({force:true});
  broken.request.resolve({...payload(),bars:[{time:epoch,open:null,high:2,low:1,close:1}]});
  await assert.rejects(broken.promise,/未返回有效 K 线/);
  assert.equal(client.getSnapshot('spx','1h').bars,seed.bars);assert.equal(client.getSnapshot('spx','1h').stale,true);
  const refreshed=await load(payload({offset:3}));assert.equal(refreshed.error,null);assert.equal(refreshed.stale,false);
});

test('synchronous file-mode rejection is removed from pending so a later HTTP retry can succeed',async t=>{
  const {client,requests,load}=await harness(t);
  globalThis.location.protocol='file:';
  await assert.rejects(client.fetchBars('spx','1h'),/真实行情需要本机服务/);
  assert.equal(requests.length,0);assert.deepEqual(client.getBars('spx'),[]);assert.equal(client.getSnapshot('spx','1h').stale,false);
  globalThis.location.protocol='http:';
  const result=await load();assert.equal(requests.length,1);assert.equal(result.error,null);assert.equal(result.bars.length,4);
});
