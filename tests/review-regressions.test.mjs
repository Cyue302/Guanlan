import test from 'node:test';import assert from 'node:assert/strict';
import {normalizeInteraction,zoomCoefficient,applyChartInteraction} from '../prototype/interaction-settings.js';
import {TIMEFRAME_OPTIONS} from '../prototype/timeframes.js';
import {parseTVExtended} from '../market-data/tradingview.mjs';
import {deriveLiveCandleFromQuote} from '../prototype/live-candle.js';
import {fetchCoinbase} from '../market-data/coinbase.mjs';
import {fetchAlpaca} from '../market-data/alpaca.mjs';
import {setGlobalRefreshSeconds,effectiveRefreshSeconds} from '../prototype/refresh-policy.js';
test('interaction bounds and runtime renderer configuration honor selected zoom behavior',()=>{
 for(const invalid of[null,NaN,Infinity,-1,100])assert.equal(normalizeInteraction({zoomStep:invalid}).zoomStep,11.6);
 const input={},calls=[];applyChartInteraction({renderer:{renderer:{input},get:key=>key==='animZoom'?70:undefined,set:(...args)=>calls.push(args)}},{zoomStep:25,zoomAnchor:'right',smoothZoom:false});
 assert(Math.abs(Math.exp(input.guanlanWheelZoomK*100)-1.25)<1e-10);assert.deepEqual(calls,[['zoomAnchor','right'],['animZoom',false]]);assert(Math.exp(zoomCoefficient(5)*100)<1.051);
});

test('extended quotes reject missing/stale times and do not invent venue or trading session',()=>{
 assert.equal(parseTVExtended({current_session:'night',ntc:100},100),null);
 assert.equal(parseTVExtended({current_session:'pre_market',rtc:100,rtc_time:90},100),null);
 const q=parseTVExtended({current_session:'out_of_session',rtc:110,rtc_time:120},100);assert.equal(q.session,'extended');assert.equal(q.time,120);
 assert.equal(parseTVExtended({current_session:'night',ntc:100,ntc_time:120},100).venue,'');
});
test('3D and DST rollovers request real bars without synthesizing OHLCV',()=>{
 const bar={time:Date.parse('2026-03-06T14:30:00Z')/1000,open:90,high:110,low:80,close:100,volume:50};
 const next=deriveLiveCandleFromQuote(bar,{price:120,time:Date.parse('2026-03-09T13:30:00Z')/1000},'1d','America/New_York');assert(next.isNewBucket);assert.equal(next.bar,bar);
 assert.equal(deriveLiveCandleFromQuote(bar,{price:120,time:bar.time+86400},'3d').isNewBucket,false);
 const day3=deriveLiveCandleFromQuote(bar,{price:120,time:bar.time+3*86400},'3d');assert(day3.isNewBucket);assert.equal(day3.bar,bar);
});
test('global refresh preserves Yahoo, Eastmoney and third-party source minimums',()=>{
 try{setGlobalRefreshSeconds(1);assert.equal(effectiveRefreshSeconds('yahoo'),60);assert.equal(effectiveRefreshSeconds('eastmoney'),30);assert.equal(effectiveRefreshSeconds('custom_x',120),120);setGlobalRefreshSeconds(0);assert.equal(effectiveRefreshSeconds('yahoo'),Infinity);}finally{setGlobalRefreshSeconds(null);}
});
test('Coinbase to-only history sends a bounded earlier range and weeks start Monday',async()=>{
 const previous=globalThis.fetch;let request;const day=Date.parse('2026-11-30T00:00:00Z')/1000;globalThis.fetch=async url=>{const u=new URL(url);if(u.pathname.endsWith('/candles')){request=u;return new Response(JSON.stringify([[day,1,3,2,2,5],[day+86400,1,4,2,3,6]]));}return new Response('{}');};
 try{const r=await fetchCoinbase({mapping:{symbol:'BTC-USD'},timeframe:'1w',limit:20,to:day+7*86400});assert.equal(Date.parse(request.searchParams.get('end'))/1000,day+7*86400-1);assert(Date.parse(request.searchParams.get('start'))<day*1000);assert.equal(r.bars[0].time,day);assert.equal(r.bars[0].volume,11);}finally{globalThis.fetch=previous;}
});
test('Alpaca history requests most recent page relative to cutoff, not today',async()=>{
 const previous=globalThis.fetch;let request;globalThis.fetch=async url=>{request=new URL(url);return new Response(JSON.stringify({bars:[]}));};
 try{const to=Date.parse('2010-01-01')/1000;await fetchAlpaca({mapping:{symbol:'AAPL'},timeframe:'1d',limit:20,to,env:{APCA_API_KEY_ID:'fixture',APCA_API_SECRET_KEY:'fixture'}});assert.equal(request.searchParams.get('sort'),'desc');assert(Date.parse(request.searchParams.get('start'))<to*1000);assert.equal(Date.parse(request.searchParams.get('end'))/1000,to-1);}finally{globalThis.fetch=previous;}
});

test('display projection cannot splice another provider quote into its candle',async()=>{
 const{projectDisplayBars}=await import('../prototype/live-candle.js');const bars=[{time:1700000000,open:10,high:12,low:9,close:11}];
 assert.equal(projectDisplayBars(bars,{source:{id:'alpaca'},quote:{provider:'finnhub',price:99,time:1700000001}},'1h'),bars);
});
