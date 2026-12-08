import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {TIMEFRAMES,TIMEFRAME_OPTIONS,normalizeTimeframe,timeframeLabel,TV_INTERVALS,timeframeFromVela} from '../prototype/timeframes.js';
import {fetchMarketBars,clearMarketCache} from '../market-data.mjs';
import {fetchTradingView,tradingViewFailure,encodeTVMessage,decodeTVFrames} from '../market-data/tradingview.mjs';
import {publicAsset} from '../prototype/market-symbols.js';
import {normalizeCustomConfig,fetchCustomProvider} from '../market-data/custom-provider.mjs';

test('fourteen display intervals keep minutes distinct from months and round-trip Vela',()=>{
  assert.deepEqual(TIMEFRAME_OPTIONS.map(t=>t.label),['1m','3m','5m','15m','30m','1H','4H','1D','3D','1W','1M','3M','6M','12M']);
  assert.equal(normalizeTimeframe('1M'),'1mo');assert.equal(normalizeTimeframe('1m'),'1m');
  for(const t of TIMEFRAME_OPTIONS){assert.equal(normalizeTimeframe(t.label),t.id);assert.equal(timeframeLabel(t.id),t.label);assert.equal(timeframeFromVela(TV_INTERVALS[t.id]),t.id);}
});
test('unsupported explicit/automatic periods reject before any network request, including portable symbols',async()=>{
  const original=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;throw Error('must not fetch');};
  try{for(const [source,tf,symbol] of [['binance','10m','SOLUSDT'],['binance','3mo','BTCUSDT'],['yahoo','3m','AAPL'],['yahoo','3d','AAPL'],['yahoo','6mo','AAPL'],['eastmoney','10m','1.600519'],['eastmoney','3d','1.600519'],['eastmoney','6mo','1.600519']]){
    for(const selected of [source,'auto'])await assert.rejects(fetchMarketBars({asset:publicAsset(source,symbol).id,source:selected,timeframe:tf}),e=>tf==='10m'?e.code==='INVALID_TIMEFRAME':e.code==='SOURCE_TIMEFRAME'&&e.message.includes('没有对应划分的数据'));
  }assert.equal(calls,0);}finally{globalThis.fetch=original;}
});
test('Binance 3m and display 1M request different upstream units',async()=>{
  const original=globalThis.fetch,seen=[];clearMarketCache();
  globalThis.fetch=async input=>{const u=new URL(input);if(u.pathname.endsWith('klines'))seen.push(u.searchParams.get('interval'));return new Response(JSON.stringify(u.pathname.endsWith('klines')?[[1700000000000,1,3,1,2,5],[1700000180000,2,4,2,3,6]]:{lastPrice:3,closeTime:1700000180000}));};
  try{for(const tf of ['3m','1M']){const r=await fetchMarketBars({asset:'btc',source:'binance',timeframe:tf,limit:2});assert.equal(r.timeframe,normalizeTimeframe(tf));}assert.deepEqual(seen,['3m','1M']);}finally{clearMarketCache();globalThis.fetch=original;}
});
test('TradingView sends exact new resolutions for initial and historical series',async()=>{
  for(const tf of ['3m','3d','3mo','6mo','1y']){
    const sent=[];class Socket extends EventEmitter{send(frame){const m=JSON.parse(decodeTVFrames(frame).payloads[0]);sent.push(m);if(m.m==='create_series')this.emit('message',encodeTVMessage('series_completed',[m.p[0],'sds_1','streaming']));if(m.m==='modify_series'){this.emit('message',encodeTVMessage('timescale_update',[m.p[0],{sds_1:{s:[{v:[1700000000,1,3,1,2,5]},{v:[1700000200,2,4,2,3,6]}]}}]));this.emit('message',encodeTVMessage('series_completed',[m.p[0],'sds_1','streaming']));}}terminate(){}}
    await fetchTradingView({mapping:{symbol:'NASDAQ:AAPL'},timeframe:tf,limit:2,from:1600000000,to:1800000000,session:null,settleMs:1,socketFactory:()=>{const socket=new Socket();queueMicrotask(()=>socket.emit('open'));return socket;}});
    assert.deepEqual(sent.filter(m=>['create_series','modify_series'].includes(m.m)).map(m=>m.p[4]),[TV_INTERVALS[tf],TV_INTERVALS[tf]]);
  }
});
const config=(extra={})=>normalizeCustomConfig({name:'Custom',baseURL:'https://feed.example.com',path:'/bars',mappings:[{assetId:'btc',symbol:'BTCUSDT'}],...extra},'custom_1234567890abcdef');
test('custom standard sources configure and return new multi-month periods without relabelling minutes',async()=>{
  const c=config({timeframes:['15m','3mo','6mo'],timeframeMap:{'6mo':'halfyear'}});let interval;
  const result=await fetchCustomProvider(c,{asset:'btc',timeframe:'6mo',limit:2,fetcher:async url=>{interval=new URL(url).searchParams.get('timeframe');return new Response(JSON.stringify({symbol:'BTCUSDT',timeframe:'6M',bars:[{time:1700000000,open:1,high:3,low:1,close:2,volume:null}]}));}});
  assert.equal(interval,'halfyear');assert.equal(result.bars.length,1);
  await assert.rejects(fetchCustomProvider(c,{asset:'btc',timeframe:'3m'}),e=>e.code==='SOURCE_TIMEFRAME');
});
test('native Binance custom monthly bars accept February/leap-year lengths and reject minute substitution',async()=>{
  const c=config({format:'binance-klines-v1',timeframes:TIMEFRAMES});assert(!c.timeframes.includes('10m'));assert(!c.timeframes.includes('1y'));
  for(const year of [2024,2025]){let interval;const start=Date.UTC(year,1,1),end=Date.UTC(year,2,1)-1;
    const r=await fetchCustomProvider(c,{asset:'btc',timeframe:'1mo',limit:2,fetcher:async url=>{interval=new URL(url).searchParams.get('interval');return new Response(JSON.stringify([[start,1,3,1,2,5,end]]));}});
    assert.equal(interval,'1M');assert.equal(r.bars[0].time,start/1000);
    await assert.rejects(fetchCustomProvider(c,{asset:'btc',timeframe:'1mo',limit:2,fetcher:async()=>new Response(JSON.stringify([[start,1,3,1,2,5,start+59999]]))}),e=>e.code==='CUSTOM_SCHEMA');
  }
});

test('TradingView Basic custom_resolution rejection reports unavailable interval',()=>{const e=tradingViewFailure({m:'series_error',p:['cs_test','sds_1','s1','custom_resolution','undefined']});assert.equal(e.code,'TV_UNSUPPORTED_TIMEFRAME');assert.match(e.message,/没有对应划分的数据/);});
