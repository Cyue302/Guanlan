import test from 'node:test';
import assert from 'node:assert/strict';
import {eastmoneyHistoryQuery,fetchEastmoney} from '../market-data/eastmoney.mjs';
import {createEastmoneyRequester,eastmoneyNetworkError} from '../market-data/eastmoney-network.mjs';
import {reportSourceHealth,sourcePenalty} from '../market-data/health.mjs';
const endpoint='https://push2his.eastmoney.com/api/qt/stock/kline/get',sec=s=>Date.parse(s+'T09:30:00+08:00')/1000;

test('Eastmoney daily/month/year history cutoffs are exclusive Shanghai calendar dates',()=>{
 for(const [timeframe,to,end]of [['1d','2024-03-01','20240229'],['1mo','2024-03-01','20240229'],['1y','2024-01-01','20231231'],['1w','2024-03-04','20240303'],['4h','2024-03-01','20240229235959']]){
  const q=eastmoneyHistoryQuery({symbol:'1.600519',timeframe,limit:5,to:sec(to)});
  assert.equal(q.get('end'),end);assert.equal(q.get('secid'),'1.600519');assert.equal(q.get('fqt'),'0');
 }
 const q=eastmoneyHistoryQuery({symbol:'0.000001',timeframe:'1y',limit:5});assert.equal(q.get('klt'),'103');assert.equal(q.get('lmt'),'71');
});

test('network failure labels distinguish timeout from a closed connection',()=>{
 assert.equal(eastmoneyNetworkError({cause:{code:'UND_ERR_SOCKET'}}).code,'EASTMONEY_CONNECTION_CLOSED');
 for(const e of [{name:'TimeoutError'},{cause:{code:'UND_ERR_CONNECT_TIMEOUT'}},{cause:{code:'ETIMEDOUT'}}])assert.equal(eastmoneyNetworkError(e).code,'EASTMONEY_TIMEOUT');
 reportSourceHealth('eastmoney',eastmoneyNetworkError({cause:{code:'ECONNRESET'}}));assert.equal(sourcePenalty('eastmoney'),100);reportSourceHealth('eastmoney');assert.equal(sourcePenalty('eastmoney'),0);
});

test('disconnect cools the provider without retrying, including failures while reading the body',async()=>{
 for(const bodyFailure of [false,true]){
  let calls=0,clock=0;const request=createEastmoneyRequester({now:()=>clock,sleep:async ms=>{clock+=ms;},minInterval:3000,fetcher:async()=>{
   calls++;if(calls>1)return new Response('{"rc":0}');const error=Object.assign(Error('closed'),{cause:{code:'UND_ERR_SOCKET'}});
   if(!bodyFailure)throw error;return new Response(new ReadableStream({start(c){c.error(error);}}));
  }});
  await assert.rejects(request(endpoint),e=>e.code==='EASTMONEY_CONNECTION_CLOSED'&&e.retryAfterSeconds===60);assert.equal(calls,1);
  await assert.rejects(request(endpoint+'?secid=0.000001'),e=>e.code==='EASTMONEY_COOLDOWN');assert.equal(calls,1);
  clock=60001;assert.deepEqual(await(await request(endpoint)).json(),{rc:0});assert.equal(calls,2);
 }
});

test('repeated timeouts increase cooldown and polling never extends it',async()=>{
 let calls=0,clock=0;const request=createEastmoneyRequester({now:()=>clock,minInterval:0,fetcher:async()=>{calls++;throw Object.assign(Error('timeout'),{name:'TimeoutError'});}});
 await assert.rejects(request(endpoint),e=>e.code==='EASTMONEY_TIMEOUT'&&e.retryAfterSeconds===60);clock=30000;
 await assert.rejects(request(endpoint),e=>e.retryAfterSeconds===30);assert.equal(calls,1);clock=60000;
 await assert.rejects(request(endpoint),e=>e.code==='EASTMONEY_TIMEOUT'&&e.retryAfterSeconds===120);assert.equal(calls,2);
});

test('429 honors Retry-After and queued requests stop after rejection',async()=>{
 let calls=0,clock=0;const request=createEastmoneyRequester({now:()=>clock,sleep:async ms=>{clock+=ms;},fetcher:async()=>{calls++;return new Response('{}',{status:429,headers:{'retry-after':'120'}});}});
 const results=await Promise.allSettled([request(endpoint+'?a=1'),request(endpoint+'?a=2'),request(endpoint+'?a=3')]);
 assert.equal(calls,1);assert.equal(results[0].reason.code,'RATE_LIMIT');assert.equal(results[0].reason.retryAfterSeconds,120);assert(results.slice(1).every(x=>x.reason.code==='EASTMONEY_COOLDOWN'));
});

test('requests are serial and paced, duplicate consumers get independent response bodies',async()=>{
 const started=[];let calls=0,active=0,maxActive=0,clock=0;
 const request=createEastmoneyRequester({now:()=>clock,minInterval:3000,sleep:async ms=>{clock+=ms;},fetcher:async(u,o)=>{calls++;active++;maxActive=Math.max(maxActive,active);started.push(clock);assert.equal(o.redirect,'manual');await Promise.resolve();active--;return new Response('{"ok":true}');}});
 const results=await Promise.all([request(endpoint+'?a=1&b=2'),request(endpoint+'?b=2&a=1'),request(endpoint+'?a=3')]);
 assert.equal(calls,2);assert.equal(maxActive,1);assert.deepEqual(started,[0,3000]);for(const r of results)assert.deepEqual(await r.json(),{ok:true});
 await assert.rejects(request('https://other.test/api/qt/stock/kline/get'),e=>e.code==='EASTMONEY_ENDPOINT');
});

test('year bars aggregate actual months, preserve IPO partial year, and do not repeat that year on backfill',async()=>{
 const original=globalThis.fetch,seen=[];
 globalThis.fetch=async input=>{const url=new URL(input);seen.push(url);return new Response(JSON.stringify({rc:0,data:{code:'600519',market:1,name:'test fixture',klines:url.searchParams.get('end')==='20001231'?[]:['2001-08-31,10,12,13,9,5','2001-12-31,12,14,16,11,7','2002-01-31,14,15,17,13,3','2002-12-31,15,18,20,14,8']}}));};
 try{
  const r=await fetchEastmoney({mapping:{symbol:'1.600519'},timeframe:'1y',limit:2,to:sec('2003-01-01')});
  assert.equal(seen.length,1,'historical fetch does not request a current quote');assert.deepEqual(r.bars,[{time:sec('2001-01-01'),open:10,high:16,low:9,close:14,volume:12},{time:sec('2002-01-01'),open:14,high:20,low:13,close:18,volume:11}]);
  await assert.rejects(fetchEastmoney({mapping:{symbol:'1.600519'},timeframe:'1y',limit:2,to:r.bars[0].time}),e=>e.code==='EASTMONEY_HISTORY_END');assert.equal(seen.at(-1).searchParams.get('end'),'20001231');
 }finally{globalThis.fetch=original;}
});

test('historical identity mismatch, HTML, redirect and invalid OHLC never become candles',async()=>{
 const original=globalThis.fetch;
 try{for(const [body,status,code]of [[JSON.stringify({rc:0,data:{code:'000001',market:0,klines:[]}}),200,'EASTMONEY_NO_DATA'],[JSON.stringify({rc:0,data:{code:'600519',market:1,klines:['2026-11-30,10,12,5,20,3']}}),200,'EASTMONEY_INVALID_BARS'],['<html>gateway error</html>',200,'EASTMONEY_FORMAT'],['',302,'EASTMONEY_HISTORY_REDIRECT']]){
  globalThis.fetch=async()=>new Response(body,{status});await assert.rejects(fetchEastmoney({mapping:{symbol:'1.600519'},timeframe:'1d',limit:5,to:sec('2026-12-01')}),e=>e.code===code);
 }}finally{globalThis.fetch=original;}
});

test('CSI market-2 history retains provider identity and never applies share adjustments',async()=>{
 const {isShareInstrument}=await import('../market-data/corporate-actions.mjs');
 const mapping={id:'eastmoney',symbol:'2.932000'};assert.equal(isShareInstrument(mapping,{},'dynamic-csi'),false);
 const seen=[];const result=await fetchEastmoney({mapping,timeframe:'1d',limit:5,to:sec('2024-02-01'),request:async url=>{seen.push(new URL(url).searchParams.get('secid'));return Response.json({rc:0,data:{code:'932000',market:2,name:'中证2000',klines:['2024-01-30,2000,2010,2020,1990,100']}});}});
 assert.deepEqual(seen,['2.932000']);assert.equal(result.bars[0].close,2010);
 await assert.rejects(fetchEastmoney({mapping,timeframe:'1d',limit:5,to:sec('2024-02-01'),request:async()=>Response.json({rc:0,data:{code:'932000',market:1,klines:[]}})}),e=>e.code==='EASTMONEY_NO_DATA');
});
