import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {fetchTradingView,encodeTVMessage,decodeTVFrames,tradingViewFailure,parseTVExtended} from '../market-data/tradingview.mjs';

const mapping={symbol:'NASDAQ:AAPL',instrument:'Apple Inc.'};
const account=()=>({authToken:'private-account-token',isPro:true,profileVerifiedAt:Date.now(),expiresAt:Date.now()+60000});
function tvSocketHarness(respond){
  let socket,url;const sent=[];
  const factory=(address)=>{url=address;socket=new EventEmitter();socket.send=raw=>{const text=decodeTVFrames(String(raw)).payloads[0];if(text.startsWith('~h~'))return;const message=JSON.parse(text);sent.push(message);if(message.m==='create_series')queueMicrotask(()=>respond?.({socket,sent,chart:message.p[0],quote:sent.find(x=>x.m==='quote_create_session').p[0]}));};socket.terminate=()=>{socket.terminated=true;};queueMicrotask(()=>socket.emit('open'));return socket;};
  return {factory,sent,get socket(){return socket;},get url(){return url;}};
}
function tvSuccess({socket,chart,quote},delay='delayed_streaming_900'){
  const time=Math.floor(Date.now()/1000)-60;
  const messages=[['qsd',[quote,{s:'ok',v:{lp:103,lp_time:time,chp:1}}]],['symbol_resolved',[chart,'sds_sym_1',{description:'Apple',timezone:'America/New_York',session:'0930-1600',volume_type:'base'}]],['timescale_update',[chart,{sds_1:{s:[{v:[time,100,104,99,103,1000]}]}}]],['series_completed',[chart,'sds_1',delay]]];
  socket.emit('message',messages.map(([method,params])=>encodeTVMessage(method,params)).join(''));
}
const tvRequest=(h,session,more={})=>fetchTradingView({mapping,timeframe:'1m',limit:2,session,socketFactory:h.factory,settleMs:0,timeoutMs:100,...more});

test('paid account uses prodata and reports concrete completed-series evidence without revealing its token',async()=>{
  const reports=[],session={...account(),reportMarketResult:r=>reports.push(r)},h=tvSocketHarness(tvSuccess);
  const result=await tvRequest(h,session);
  assert.equal(new URL(h.url).hostname,'prodata.tradingview.com');assert.deepEqual(h.sent.find(m=>m.m==='set_auth_token').p,['private-account-token']);
  assert.equal(result.access,'account');assert.equal(result.metadata.accountEvidence.confirmation,'series_completed');assert.equal(result.metadata.accountEvidence.symbol,'NASDAQ:AAPL');assert.equal(result.delay.seconds,900);assert.equal(result.metadata.accountEvidence.host,'prodata.tradingview.com');
  assert.equal(reports.at(-1).ok,true);assert.equal(reports.at(-1).access,'account');assert(!JSON.stringify(result).includes('private-account-token'));assert(h.socket.terminated);
});

test('free accounts use data with account access; anonymous sessions remain visibly public',async()=>{
  const free=tvSocketHarness(tvSuccess);const result=await tvRequest(free,{...account(),isPro:false});assert.equal(new URL(free.url).hostname,'data.tradingview.com');assert.equal(result.access,'account');
  const anonymous=tvSocketHarness(tvSuccess);const publicResult=await tvRequest(anonymous,null);assert.equal(publicResult.access,'public');assert.equal(publicResult.metadata.accountEvidence.state,'anonymous');assert.deepEqual(anonymous.sent.find(m=>m.m==='set_auth_token').p,['unauthorized_user_token']);
});

test('an unvalidated or expired token cannot open a socket or be labelled account access',async()=>{
  let opened=0;const factory=()=>{opened++;throw Error('must not open');};
  await assert.rejects(fetchTradingView({mapping,timeframe:'1m',limit:2,session:{authToken:'token'},socketFactory:factory}),e=>e.code==='TV_SESSION_UNVERIFIED');
  await assert.rejects(fetchTradingView({mapping,timeframe:'1m',limit:2,session:{...account(),expiresAt:Date.now()-1},socketFactory:factory}),e=>e.code==='TV_SESSION_EXPIRED');assert.equal(opened,0);
});

test('a real entitlement refusal is distinct from a rejected account token and never retries anonymously',async()=>{
  const reports=[],h=tvSocketHarness(({socket,chart})=>socket.emit('message',encodeTVMessage('series_error',[chart,'sds_1','s1','permission denied'])));
  await assert.rejects(tvRequest(h,{...account(),reportMarketResult:r=>reports.push(r)}),e=>e.code==='TV_PERMISSION_DENIED');assert.equal(reports.at(-1).code,'TV_PERMISSION_DENIED');assert.equal(h.sent.filter(m=>m.m==='set_auth_token').length,1);
  const denied=tvSocketHarness(({socket})=>socket.emit('message',encodeTVMessage('protocol_error',['invalid auth_token private-account-token'])));
  await assert.rejects(tvRequest(denied,account()),e=>e.code==='TV_AUTH_REJECTED'&&!e.message.includes('private-account-token'));
});

test('logout cancellation closes the old socket and ignores any later completed series',async()=>{
  let ready;const opened=new Promise(resolve=>{ready=resolve;});let context;const controller=new AbortController(),reports=[];
  const h=tvSocketHarness(value=>{context=value;ready();});const work=tvRequest(h,{...account(),signal:controller.signal,reportMarketResult:r=>reports.push(r)});const rejected=assert.rejects(work,e=>e.code==='TV_CANCELLED');
  await opened;controller.abort();await rejected;tvSuccess(context);assert(h.socket.terminated);assert.equal(reports.length,0);
});

test('series completion without valid OHLC cannot count as verified account market data',async()=>{
  const reports=[],h=tvSocketHarness(({socket,chart})=>socket.emit('message',encodeTVMessage('series_completed',[chart,'sds_1','streaming'])));
  await assert.rejects(tvRequest(h,{...account(),reportMarketResult:r=>reports.push(r)}),e=>e.code==='TV_NO_DATA');assert(!reports.some(r=>r.ok));
});

test('timeout is an availability failure rather than proof of a lost subscription',async()=>{
  const reports=[],h=tvSocketHarness(()=>{});
  await assert.rejects(tvRequest(h,{...account(),reportMarketResult:r=>reports.push(r)},{timeoutMs:10}),e=>e.code==='TV_TIMEOUT');assert.equal(reports.at(-1).code,'TV_TIMEOUT');assert(h.socket.terminated);
});

test('protocol classification recognizes unsupported symbols and periods without exposing upstream text',()=>{
  assert.equal(tradingViewFailure({m:'symbol_error',p:['cs','s','invalid symbol']}).code,'TV_SYMBOL_NOT_FOUND');
  assert.equal(tradingViewFailure({m:'series_error',p:['cs','s','s1','unsupported resolution']}).code,'TV_UNSUPPORTED_TIMEFRAME');
  assert.equal(tradingViewFailure({m:'auth_error',p:['secret']}).code,'TV_AUTH_REJECTED');
});

test('parseTVExtended extracts pre_market, post_market and night BOATS quotes while ignoring regular market session',()=>{
  assert.equal(parseTVExtended({current_session:'market',rtc:110,rtc_time:1700000100},1700000000),null);
  assert.deepEqual(parseTVExtended({current_session:'pre_market',rtc:105.5,rch:2.5,rchp:2.42,rtc_time:1700000200},1700000000),{session:'pre_market',price:105.5,change:2.5,changePercent:2.42,time:1700000200,venue:''});
  assert.deepEqual(parseTVExtended({current_session:'post_market',rtc:99.2,rch:-0.8,rchp:-0.8,rtc_time:1700000300},1700000000),{session:'post_market',price:99.2,change:-0.8,changePercent:-0.8,time:1700000300,venue:''});
  assert.deepEqual(parseTVExtended({current_session:'night',ntc:64.48,nch:0.11,nchp:0.17,ntc_time:1700000400,exchange_traded_night_name:'BOATS'},1700000000),{session:'night',price:64.48,change:0.11,changePercent:0.17,time:1700000400,venue:'BOATS'});
});
