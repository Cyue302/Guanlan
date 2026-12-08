import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBars, aggregateFourHours } from '../market-data/common.mjs';
import { encodeTVMessage, decodeTVFrames, tvDelay } from '../market-data/tradingview.mjs';
import { normalizeXPostURL, fetchXPost } from '../market-data/x-embed.mjs';
import { fetchMarketBars, clearMarketCache, catalog } from '../market-data.mjs';
import { eastmoneyBarTime, parseEastmoneyRows, aggregateChinaTradingDay } from '../market-data/eastmoney.mjs';

test('OHLC validation rejects missing/malformed rows, sorts and preserves missing volume',()=>{
  const b=(time,volume=null)=>({time,open:10,high:13,low:9,close:12,volume});
  const {bars,rejected}=validateBars([b(14400),b(3600,0),{...b(7200),open:null},{...b(10800),high:8},b(14400,8)]);
  assert.deepEqual(bars.map(x=>x.time),[3600,14400]);assert.equal(bars[0].volume,0);assert.equal(bars[1].volume,8);assert.equal(rejected,2);
  assert.equal(validateBars([b(18000)]).bars[0].volume,null);
});
test('4h aggregation uses observed values only, never fills empty buckets or unknown volume',()=>{
  const bars=[{time:3600,open:10,high:15,low:8,close:14,volume:20},{time:10800,open:14,high:16,low:13,close:15,volume:null},{time:43200,open:20,high:21,low:19,close:20,volume:5}];
  const r=aggregateFourHours(bars);assert.equal(r.length,2);assert.deepEqual(r[0],{time:3600,open:10,high:16,low:8,close:15,volume:null});assert.equal(r[1].time,43200);
});
test('TradingView frames tolerate a split payload and explicit delay is required',()=>{
  const first=encodeTVMessage('test',['a']),second=encodeTVMessage('next',[2]);
  const a=decodeTVFrames(first+second.slice(0,10));assert.equal(a.payloads.length,1);const b=decodeTVFrames(a.remaining+second.slice(10));assert.equal(JSON.parse(b.payloads[0]).m,'next');
  assert.equal(tvDelay('streaming').status,'realtime');assert.equal(tvDelay('delayed_streaming_600').seconds,600);assert.equal(tvDelay('end_of_day').status,'unknown');
});
test('X URL validation excludes arbitrary hosts, credentials, non-post routes and malformed IDs',()=>{
  assert.equal(normalizeXPostURL('https://x.com/jack/status/20?s=20'),'https://twitter.com/jack/status/20');
  assert.equal(normalizeXPostURL('https://twitter.com/i/web/status/20'),'https://twitter.com/i/web/status/20');
  for(const u of ['http://x.com/jack/status/20','https://x.com.evil.test/jack/status/20','https://x.com@evil.test/jack/status/20','https://a:x@x.com/jack/status/20','https://x.com:4430/jack/status/20','https://x.com/jack','https://x.com/jack/status/foo','https://127.0.0.1/jack/status/20'])assert.throws(()=>normalizeXPostURL(u));
});
test('official oEmbed keeps quoted p text but omits scripts and limits outbound host',async()=>{
  const original=globalThis.fetch;let called;
  globalThis.fetch=async(u,o)=>{called={url:new URL(u),options:o};return new Response(JSON.stringify({html:'<blockquote><p>Quoted source</p></blockquote><script src="evil"></script>',author_name:'Author',author_url:'https://x.com/author'}));};
  try{const r=await fetchXPost('https://x.com/jack/status/20');assert.equal(called.url.hostname,'publish.twitter.com');assert.equal(called.url.searchParams.get('omit_script'),'1');assert.equal(called.options.redirect,'manual');assert.match(r.html,/<p>Quoted source<\/p>/);assert.doesNotMatch(r.html,/<script/);assert.equal(Number.isInteger(r.fetchedAt),true);}finally{globalThis.fetch=original;}
});
test('oEmbed allows only the official X redirect, rejects SSRF redirect',async()=>{
  const original=globalThis.fetch;let calls=0;
  globalThis.fetch=async u=>{calls++;return calls===1?new Response('',{status:301,headers:{location:'https://publish.x.com/oembed'}}):new Response(JSON.stringify({html:'<blockquote><p>source</p></blockquote>'}));};
  try{assert.equal((await fetchXPost('https://x.com/jack/status/20')).ok,true);assert.equal(calls,2);globalThis.fetch=async()=>new Response('',{status:302,headers:{location:'http://127.0.0.1:8888/private'}});await assert.rejects(fetchXPost('https://x.com/jack/status/20'),e=>e.code==='POST_REDIRECT');}finally{globalThis.fetch=original;}
});
test('catalog exposes exact symbols and proxies require explicit consent',async()=>{
  assert.equal(catalog().assets.length,8);
  await assert.rejects(fetchMarketBars({asset:'gold',source:'yahoo'}),e=>e.code==='PROXY_CONFIRMATION_REQUIRED');
  await assert.rejects(fetchMarketBars({asset:'spx',source:'binance'}),e=>e.code==='SOURCE_UNSUPPORTED');
  await assert.rejects(fetchMarketBars({asset:'btc',timeframe:'2m'}),e=>e.code==='INVALID_TIMEFRAME');
});
test('public provider emits real payload metadata; network failure never falls back to generated bars',async()=>{
  const original=globalThis.fetch;clearMarketCache();const t=1700000000000;
  globalThis.fetch=async u=>new Response(JSON.stringify(String(u).includes('/klines?')?[[t,'10','12','9','11',null],[t+3600000,'11','13','10','12','9']]:{lastPrice:'12',priceChange:'1',priceChangePercent:'9.09',closeTime:t+3600000}));
  try{const r=await fetchMarketBars({asset:'btc',source:'binance',timeframe:'1h',limit:2,from:100});assert.equal(r.bars[0].volume,null);assert.equal(r.source.symbol,'BTCUSDT');assert.equal(r.source.volumeKind,'real');assert.equal(r.coverage.count,2);assert.equal(r.coverage.rangeRequestSupported,true);assert.ok(!r.warnings.some(s=>s.includes('from/to')));assert.equal(r.quote.time,(t+3600000)/1000);clearMarketCache();globalThis.fetch=async()=>{throw Error('offline')};await assert.rejects(fetchMarketBars({asset:'btc',source:'binance',limit:2}),e=>e.code==='ALL_SOURCES_FAILED'&&e.attempts.length===1);}finally{clearMarketCache();globalThis.fetch=original;}
});
test('Eastmoney timestamps convert period end in Shanghai, preserving lunch break and weekly keys',()=>{
  const sec=s=>Date.parse(s)/1000;
  assert.equal(eastmoneyBarTime('2026-12-04 09:45','15m'),sec('2026-12-04T09:30:00+08:00'));
  assert.equal(eastmoneyBarTime('2026-12-04 14:00','1h'),sec('2026-12-04T13:00:00+08:00'));
  assert.equal(eastmoneyBarTime('2026-12-04','1d'),sec('2026-12-04T09:30:00+08:00'));
  assert.equal(eastmoneyBarTime('2026-12-04','1w'),sec('2026-11-30T09:30:00+08:00'));
  assert.equal(eastmoneyBarTime('2026-02-30','1d'),null);
  assert.equal(eastmoneyBarTime('2026-12-04','1h'),null);
  assert.equal(eastmoneyBarTime('2026-12-04 13:00','1h'),null);
  assert.equal(eastmoneyBarTime('2026-12-04 11:45','15m'),null);
  const b=parseEastmoneyRows(['2026-12-04 10:30,10,11,12,9,-'], '1h')[0];
  assert.equal(b.open,10);assert.equal(b.close,11);assert.equal(b.high,12);assert.equal(b.volume,null);
});
test('Eastmoney 4h uses each actual trading day and marks incomplete observations',()=>{
  const rows=['2026-12-03 15:00,9,10,11,8,5','2026-12-04 10:30,10,11,12,9,3','2026-12-04 11:30,11,13,14,10,4','2026-12-04 14:00,13,12,14,11,-','2026-12-04 15:00,12,15,16,12,6'];
  const r=aggregateChinaTradingDay(parseEastmoneyRows(rows,'1h'));assert.equal(r.bars.length,2);assert.equal(r.partialBuckets,1);assert.equal(r.bars[1].open,10);assert.equal(r.bars[1].close,15);assert.equal(r.bars[1].high,16);assert.equal(r.bars[1].low,9);assert.equal(r.bars[1].volume,null);assert.equal(r.bars[1].time,Date.parse('2026-12-04T09:30:00+08:00')/1000);
});
test('Eastmoney is first for CSI300, reports unknown volume and unsupported assets without substitution',async()=>{
  assert.equal(catalog().assets.find(a=>a.id==='sh').sources[0].id,'eastmoney');
  await assert.rejects(fetchMarketBars({asset:'spx',source:'eastmoney'}),e=>e.code==='SOURCE_UNSUPPORTED');
  const original=globalThis.fetch;clearMarketCache();const urls=[];
  globalThis.fetch=async u=>{urls.push(String(u));return new Response(JSON.stringify(String(u).includes('/kline/get')?{rc:0,data:{code:'000300',market:1,klines:['2026-12-03 15:00,4000,4010,4020,3990,3','2026-12-04 15:00,4010,4020,4030,4000,5']}}:{rc:0,data:{f43:4020,f57:'000300',f86:1796367600,f169:10,f170:0.25}}));};
  try{const r=await fetchMarketBars({asset:'sh',source:'auto',timeframe:'1h',limit:2,from:1});assert.equal(r.source.id,'eastmoney');assert.equal(r.source.volumeKind,null);assert.equal(r.source.volumeUnit,'unknown');assert.equal(r.source.sessionDays,'1,2,3,4,5');assert.equal(r.delay.status,'unknown');assert.equal(r.quote.timeMeaning,'source_update');assert.equal(r.quote.price,4020);assert.equal(r.bars[1].volume,5);assert.equal(r.coverage.rangeRequestSupported,true);assert.ok(urls.every(u=>new URL(u).hostname.endsWith('.eastmoney.com')));}finally{globalThis.fetch=original;clearMarketCache();}
});
test('Eastmoney official delayed quote redirect is labelled and arbitrary redirects are never followed',async()=>{
  const original=globalThis.fetch;clearMarketCache();let bad=false;const visited=[];
  globalThis.fetch=async input=>{const u=new URL(input);visited.push(u.hostname);if(u.pathname.includes('/kline/'))return new Response(JSON.stringify({rc:0,data:{code:'000300',market:1,klines:['2026-12-04 14:00,10,11,12,9,3','2026-12-04 15:00,11,12,13,10,5']}}));if(u.hostname==='push2.eastmoney.com')return new Response('',{status:302,headers:{location:bad?'http://127.0.0.1/private':'//push2delay.eastmoney.com/api/qt/stock/get'}});return new Response(JSON.stringify({data:{f57:'000300',f43:12,f86:1796367600,f169:1,f170:9.1}}));};
  try{const r=await fetchMarketBars({asset:'sh',source:'eastmoney',timeframe:'1h',limit:2});assert.equal(r.delay.status,'delayed');assert.equal(r.delay.seconds,null);assert.equal(r.quote.timeMeaning,'source_update');assert.ok(visited.includes('push2delay.eastmoney.com'));bad=true;visited.length=0;clearMarketCache();const fallback=await fetchMarketBars({asset:'sh',source:'eastmoney',timeframe:'1h',limit:2});assert.equal(fallback.quote.timeMeaning,'bar_open');assert.ok(!visited.includes('127.0.0.1'));assert.ok(fallback.warnings.some(w=>w.includes('报价接口没有可验证')));}finally{globalThis.fetch=original;clearMarketCache();}
});
test('cache invalidation separates in-flight generations and late old responses cannot replace new data',async()=>{
  const original=globalThis.fetch;clearMarketCache();let count=0;const gates=[];
  const rows=price=>[[1700000000000,price,price+2,price-1,price+1,5],[1700003600000,price+1,price+3,price,price+2,6]];
  globalThis.fetch=async u=>{if(!String(u).includes('/klines?'))return new Response(JSON.stringify({lastPrice:100,closeTime:1700003600000}));count++;return new Promise(resolve=>gates.push(price=>resolve(new Response(JSON.stringify(rows(price))))));};
  try{
    const request={asset:'btc',source:'binance',timeframe:'1h',limit:2};
    const old=fetchMarketBars(request);await Promise.resolve();assert.equal(count,1);
    clearMarketCache();const fresh=fetchMarketBars(request);await Promise.resolve();assert.equal(count,2);
    gates[0](10);const oldValue=await old;assert.equal(oldValue.bars[0].open,10);
    const joined=fetchMarketBars(request);await Promise.resolve();assert.equal(count,2,'old completion must not remove the new in-flight request');
    gates[1](20);assert.equal((await fresh).bars[0].open,20);assert.equal((await joined).bars[0].open,20);
    assert.equal((await fetchMarketBars(request)).bars[0].open,20);assert.equal(count,2);
  }finally{globalThis.fetch=original;clearMarketCache();}
});
