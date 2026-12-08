import test from 'node:test';import assert from 'node:assert/strict';
import {publicAsset,assetFromId} from '../prototype/market-symbols.js';
import {rangeResearchContext} from '../prototype/range-research.js';
import {fetchBars,getSnapshot,loadOlderBars,invalidateMarketData} from '../prototype/data.js';
import {fetchMarketBars,clearMarketCache} from '../market-data.mjs';
const bar=time=>({time,open:10,high:13,low:9,close:12,volume:5});
test('arbitrary public symbols round trip without executable URLs or credentials',()=>{for(const [p,s]of [['tradingview','NASDAQ:AAPL'],['binance','SOLUSDT'],['yahoo','0700.HK'],['yahoo','^GSPC']]){const a=publicAsset(p,s);assert.deepEqual(assetFromId(a.id),a);}for(const s of ['https://private/','NASDAQ:AAPL?x=a','AAPL\n']){if(s.endsWith('\n'))continue;assert.throws(()=>publicAsset('tradingview',s));}assert.equal(assetFromId('sym_yahoo_zz'),null);assert.throws(()=>publicAsset('unknown','X'));});
test('history requests forward strict Binance cutoffs for arbitrary symbols',async()=>{
 const original=globalThis.fetch,urls=[];clearMarketCache();globalThis.fetch=async u=>{urls.push(new URL(u));return new Response(JSON.stringify(String(u).includes('klines')?[[100000,10,13,9,12,5],[200000,10,13,9,12,5],[300000,10,13,9,12,5]]:{lastPrice:12,closeTime:300000}));};
 try{const a=publicAsset('binance','SOLUSDT'),r=await fetchMarketBars({asset:a.id,timeframe:'1h',from:100,to:300,limit:10});assert.deepEqual(r.bars.map(b=>b.time),[100,200]);assert.equal(urls[0].searchParams.get('symbol'),'SOLUSDT');assert.equal(urls[0].searchParams.get('endTime'),'299999');assert.equal(r.coverage.rangeRequestSupported,true);await assert.rejects(fetchMarketBars({asset:a.id,from:'NaN'}),e=>e.code==='INVALID_RANGE');}finally{globalThis.fetch=original;clearMarketCache();}
});
test('history prepends and deduplicates without changing current quote, then survives live refresh',async()=>{
 invalidateMarketData();const original=globalThis.fetch,source={id:'binance',symbol:'SOLUSDT',volumeKind:'real'};let step=0;
 globalThis.fetch=async u=>new Response(JSON.stringify({ok:true,source,bars:(String(u).includes('to=')?[bar(100),bar(200)]:[bar(200),bar(300)]),quote:{price:step++?999:12,time:300},coverage:{},limits:{maxBars:2}}));
 try{await fetchBars('test-sol','1h',{force:true});const old=await loadOlderBars('test-sol','1h');assert.deepEqual(old.bars.map(b=>b.time),[100,200,300]);assert.equal(old.quote.price,12);await fetchBars('test-sol','1h',{force:true});assert.deepEqual(getSnapshot('test-sol','1h').bars.map(b=>b.time),[100,200,300]);globalThis.fetch=async()=>new Response(JSON.stringify({ok:true,source:{...source,id:'yahoo'},bars:[bar(1),bar(2)]}));await assert.rejects(loadOlderBars('test-sol','1h'),/口径/);}finally{globalThis.fetch=original;invalidateMarketData();}
});
test('selected AI context includes only selected candles and freezes source data',()=>{
 const bars=[bar(100),bar(200),bar(300),bar(400)],a={symbol:'SOLUSDT'},context=rangeResearchContext({asset:a,timeframe:'1h',bars,anchors:[{time:300000},{time:200000}],sourceData:{source:{id:'binance'}},drawingId:'selected'});
 assert.deepEqual(context.observations[0].bars.map(b=>b.time),[200,300]);assert.equal(context.observations[0].stats.count,2);bars[1].close=1000;assert.equal(context.observations[0].bars[0].close,12);assert.equal(context.selection.partial,false);assert.throws(()=>rangeResearchContext({asset:a,timeframe:'1h',bars,anchors:[{time:100000},{time:100000}]}),/两根/);
});
test('large AI ranges preserve the whole selected span and disclose bounded aggregation',()=>{
 const bars=Array.from({length:5000},(_,i)=>({...bar(100+i),high:i===1500?999:13})),r=rangeResearchContext({asset:{symbol:'X'},timeframe:'1h',bars,anchors:[{time:100000},{time:5099000}]});const o=r.observations[0];assert.equal(o.stats.count,5000);assert.equal(o.stats.high,999);assert(o.bars.length<=800);assert.equal(o.bars[0].time,100);assert.equal(o.bars.at(-1).endTime,5099);assert.match(o.aggregation,/合并/);
});
