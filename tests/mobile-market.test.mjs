import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash as nodeHash} from 'node:crypto';
import {createMobileMarket} from '../prototype/mobile-market.js';
import {createHash as mobileHash} from '../prototype/mobile-market-crypto.js';
import {publicAsset} from '../prototype/market-symbols.js';
const response=value=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
const params=value=>new URLSearchParams(value);
const stamps=[1609459200,1609545600,1609632000];
const rows=stamps.map((time,i)=>[time*1000,10+i,12+i,9+i,11+i,100]);
const ticker={symbol:'BTCUSDT',lastPrice:'13',priceChange:'2',priceChangePercent:'18.18',closeTime:stamps.at(-1)*1000,volume:'100'};

test('mobile SHA revision is identical to desktop and independent across chained updates',()=>{
  for(const input of ['','复权事件',[['America/New_York',[['2020-08-31',4,1]]]].toString()])assert.equal(mobileHash('sha256').update(input).digest('hex'),nodeHash('sha256').update(input).digest('hex'));
  const a=mobileHash('sha256').update('first'),b=mobileHash('sha256').update('second');assert.equal(a.digest('hex'),nodeHash('sha256').update('first').digest('hex'));assert.equal(b.digest('hex'),nodeHash('sha256').update('second').digest('hex'));
});

test('local Binance validates OHLC, carries basis, deduplicates concurrent requests and honors historical cutoff',async()=>{
  const urls=[];const market=createMobileMarket({fetcher:async url=>{urls.push(url);return response(url.includes('klines')?rows:ticker);}});
  const query=params({asset:'btc',source:'binance',timeframe:'1d',limit:'2',to:String(stamps[2])});
  const [a,b]=await Promise.all([market.request('/api/market/bars',query),market.request('/api/market/bars',query)]);
  assert.deepEqual(a,b);assert.equal(urls.length,2);assert.equal(a.bars.length,2);assert.equal(a.bars.at(-1).time,stamps[1]);assert.equal(a.source.priceBasis.mode,'not_applicable');assert.equal(a.source.access,'public');
  assert.equal(new URL(urls.find(u=>u.includes('klines'))).searchParams.get('endTime'),String(stamps[2]*1000-1));
  a.bars[0].close=0;assert.notEqual((await market.request('/api/market/bars',query)).bars[0].close,0);market.dispose();
  await assert.rejects(()=>market.request('/api/market/catalog'),{code:'MARKET_CLOSED'});
});

test('local Yahoo applies the same real-event adjustment pipeline and maps quote basis',async()=>{
  const symbol='MOBILETEST',asset=publicAsset('yahoo',symbol).id;
  const market=createMobileMarket({fetcher:async url=>response({chart:{result:[url.includes('events=splits')?{meta:{symbol,instrumentType:'EQUITY',exchangeTimezoneName:'UTC',firstTradeDate:stamps[0]},timestamp:[stamps[0]],events:{splits:{event:{date:stamps[2],numerator:2,denominator:1}}}}:{meta:{symbol,instrumentType:'EQUITY',exchangeTimezoneName:'UTC',regularMarketPrice:13,regularMarketTime:stamps[2]},timestamp:stamps,indicators:{quote:[{open:[10,11,12],high:[12,13,14],low:[9,10,11],close:[11,12,13],volume:[100,100,100]}]}}]}})});
  const base={asset,source:'yahoo',timeframe:'1d',limit:'3'};
  const front=await market.request('/api/market/bars',params({...base,adjustment:'split'}));
  const raw=await market.request('/api/market/bars',params({...base,adjustment:'raw'}));
  const back=await market.request('/api/market/bars',params({...base,adjustment:'back',adjustmentBaseDate:'2021-01-01'}));
  assert.equal(front.bars[0].close,11);assert.equal(raw.bars[0].close,22);assert.equal(raw.bars[0].volume,50);assert.equal(back.bars.at(-1).close,26);
  assert.equal(back.quote.price,13);assert.equal(back.source.priceBasis.quoteScale,2);assert.equal(front.source.priceBasis.events.length,1);assert.equal(front.quote.priceBasisId,front.source.priceBasis.id);assert.notEqual(raw.source.priceBasis.id,front.source.priceBasis.id);
  market.dispose();
});

test('exact identity, unsupported interval and invalid range fail before accessing upstream',async()=>{
  const market=createMobileMarket({fetcher:async()=>{throw Error('must not fetch');}});
  for(const [query,code] of [[{asset:'gold',source:'yahoo'},'PROXY_CONFIRMATION_REQUIRED'],[{asset:'btc',source:'binance',timeframe:'6mo'},'SOURCE_TIMEFRAME'],[{asset:'btc',from:'20',to:'10'},'INVALID_RANGE'],[{asset:'btc',source:'eastmoney'},'SOURCE_UNSUPPORTED'],[{asset:'btc',adjustment:'wrong'},'INVALID_ADJUSTMENT']])await assert.rejects(()=>market.request('/api/market/bars',params(query)),{code});
  await assert.rejects(()=>market.request('/api/not-real'),{code:'MOBILE_API_UNSUPPORTED'});market.dispose();
});

test('provider search returns remotely discovered portable IDs and batch quote shape',async()=>{
  const market=createMobileMarket({fetcher:async url=>response(url.includes('exchangeInfo')?{symbols:[{symbol:'SOLUSDT',baseAsset:'SOL',quoteAsset:'USDT',status:'TRADING',isSpotTradingAllowed:true}]}:url.includes('ticker')?[ticker]:{quotes:[{symbol:'AAPL',longname:'Apple Inc.',quoteType:'EQUITY',isYahooFinance:true}]})});
  const result=await market.request('/api/market/search',params({q:'SOL',source:'binance'}));assert.equal(result.results[0].asset.id,publicAsset('binance','SOLUSDT').id);assert.equal(result.results[0].asset.type,'crypto');
  const yahoo=await market.request('/api/market/search',params({q:'AAPL',source:'yahoo',category:'stock'}));assert.equal(yahoo.results[0].asset.symbol,'AAPL');
  const quotes=await market.request('/api/market/quotes',params({binance:'BTCUSDT'}));assert.equal(quotes.quotes.BTCUSDT.price,13);market.dispose();
});

test('dispose aborts an in-flight provider request rather than retaining network work',async()=>{
  let started;const ready=new Promise(resolve=>started=resolve);
  const market=createMobileMarket({fetcher:async(url,{signal})=>{started();return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true}));}});
  const work=market.request('/api/market/quotes',params({binance:'BTCUSDT'}));await ready;market.dispose();await assert.rejects(()=>work);
});

test('real public Binance/Yahoo data, historical pagination, search and corporate events',{skip:process.env.MOBILE_REAL_TESTS!=='1'},async()=>{
  const market=createMobileMarket();
  try {
    for(const [asset,source] of [['btc','binance'],['spx','yahoo'],[publicAsset('yahoo','AAPL').id,'yahoo'],[publicAsset('yahoo','SIRI').id,'yahoo']]){
      const latest=await market.request('/api/market/bars',params({asset,source,timeframe:'1d',limit:'20',adjustment:'split'}));assert.ok(latest.bars.length>2);assert.ok(latest.source.priceBasis.verified);
      const history=await market.request('/api/market/bars',params({asset,source,timeframe:'1d',limit:'20',adjustment:'split',to:String(latest.bars[0].time)}));assert.ok(history.bars.at(-1).time<latest.bars[0].time);assert.equal(history.source.priceBasis.id,latest.source.priceBasis.id);
      console.log(JSON.stringify({source,symbol:latest.source.symbol,bars:latest.bars.length,history:history.bars.length,events:latest.source.priceBasis.events?.length,priceBasis:latest.source.priceBasis.mode}));
    }
    const search=await market.request('/api/market/search',params({q:'Apple',source:'yahoo'}));assert.ok(search.results.some(r=>r.asset.symbol==='AAPL'));
  }finally{market.dispose();}
});

test('cancelled chart cannot receive stale results or cancel another chart sharing the request',async()=>{
  let release,started;const ready=new Promise(resolve=>started=resolve),gate=new Promise(resolve=>release=resolve);let calls=0;
  const market=createMobileMarket({fetcher:async()=>{calls++;started();await gate;return response([ticker]);}});
  const controller=new AbortController(),query=params({binance:'BTCUSDT'});
  const abandoned=market.request('/api/market/quotes',query,{signal:controller.signal});
  const current=market.request('/api/market/quotes',query);
  await ready;controller.abort();await assert.rejects(()=>abandoned,{name:'AbortError'});release();
  const quote=await current;assert.equal(quote.quotes.BTCUSDT.price,13);assert.equal(calls,1);market.dispose();
});

test('public host rate-limit cooldown prevents subsequent chart refreshes hitting upstream',async()=>{
  let calls=0;const market=createMobileMarket({fetcher:async()=>{calls++;return new Response('{}',{status:429,headers:{'retry-after':'60'}});}});
  for(let i=0;i<2;i++)await assert.rejects(()=>market.request('/api/market/quotes',params({binance:'BTCUSDT'})),{code:'RATE_LIMIT'});
  assert.equal(calls,1);market.dispose();
});

test('browser WebSocket adapter releases every listener on shared TV cleanup',async()=>{
  const {default:Socket}=await import('../prototype/mobile-market-websocket.js');const original=globalThis.WebSocket;
  class FakeSocket extends EventTarget {constructor(){super();this.closed=false;}send(value){this.sent=value;}close(){this.closed=true;}}
  globalThis.WebSocket=FakeSocket;
  try{const socket=new Socket('wss://example.invalid');let messages=0;socket.on('message',()=>messages++);socket.socket.dispatchEvent(new MessageEvent('message',{data:'frame'}));assert.equal(messages,1);socket.removeAllListeners();socket.on('error',()=>{});socket.terminate();assert.equal(socket.listeners.length,0);assert.equal(socket.socket.closed,true);socket.socket.dispatchEvent(new MessageEvent('message',{data:'late'}));assert.equal(messages,1);}finally{globalThis.WebSocket=original;}
});

test('CSI300 refresh remembers successful exact provider rather than retrying failed HTTP history first',async()=>{
 const {EventEmitter}=await import('node:events');const {encodeTVMessage}=await import('../market-data/tradingview.mjs');let http=0,sockets=0;
 const socketFactory=()=>{sockets++;const s=new EventEmitter();s.terminate=()=>{};s.send=raw=>{const m=JSON.parse(raw.slice(raw.indexOf('~m~',3)+3));if(m.m==='create_series'){const chart=m.p[0];setImmediate(()=>{s.emit('message',encodeTVMessage('timescale_update',[chart,{sds_1:{s:stamps.map((t,i)=>({v:[t,10+i,12+i,9+i,11+i,100]}))}}]));s.emit('message',encodeTVMessage('series_completed',[chart,'sds_1','streaming']));});}};setImmediate(()=>s.emit('open'));return s;};
 const m=createMobileMarket({socketFactory,getTVSession:async()=>null,fetcher:async()=>{http++;return response({chart:{result:[{meta:{firstTradeDate:stamps[0]-86400*365},timestamp:[stamps[2]],indicators:{quote:[{open:[12],high:[14],low:[11],close:[13]}]}}]}});}});
 try{const first=await m.request('/api/market/bars',params({asset:'sh',timeframe:'1d',limit:2}));const before=http;assert.equal(first.source.id,'tradingview');const next=await m.request('/api/market/bars',params({asset:'sh',timeframe:'1d',limit:3}));assert.equal(next.source.id,'tradingview');assert.equal(http,before);assert.equal(sockets,2);assert.equal(next.bars.length,3);m.invalidate();await m.request('/api/market/bars',params({asset:'sh',timeframe:'1d',limit:3,preferredSource:'tradingview'}));assert.equal(http,before,'restored chart keeps its proven exact provider');}finally{m.dispose();}
});

test('TradingView search selection uses authenticated TV bars; Yahoo only supplies adjustment events',async()=>{
 const {EventEmitter}=await import('node:events');
 const {encodeTVMessage}=await import('../market-data/tradingview.mjs');
 for(const limited of [false,true]){
  const symbol=limited?'TVLIMITTEST':'TVROUTETEST',requests=[],messages=[];
  const socketFactory=()=>{const s=new EventEmitter();s.terminate=()=>{};s.send=raw=>{const m=JSON.parse(raw.slice(raw.indexOf('~m~',3)+3));messages.push(m);if(['create_series','modify_series','request_more_data'].includes(m.m)){const chart=m.p[0];setImmediate(()=>{
   s.emit('message',encodeTVMessage('symbol_resolved',[chart,'symbol_1',{type:'stock',timezone:'America/New_York'}]));
   s.emit('message',encodeTVMessage('timescale_update',[chart,{sds_1:{s:stamps.map((t,i)=>({v:[t,10+i,12+i,9+i,11+i,100]}))}}]));
   s.emit('message',encodeTVMessage('series_completed',[chart,'sds_1','streaming']));
  });}};setImmediate(()=>s.emit('open'));return s;};
  const market=createMobileMarket({socketFactory,getTVSession:async()=>({authToken:'test-tv-token',profileVerifiedAt:Date.now()}),fetcher:async(url,options)=>{
   requests.push(url);assert.equal(options.headers['User-Agent'],'Mozilla/5.0');
   if(url.includes('symbol-search'))return response({symbols:[{symbol,prefix:'NASDAQ',description:symbol,type:'stock'}]});
   assert.equal(new URL(url).searchParams.get('events'),'splits','must never request Yahoo price history instead of TV');
   if(limited)return new Response('{}',{status:429,headers:{'retry-after':'60'}});
   return response({chart:{result:[{meta:{symbol,instrumentType:'EQUITY',exchangeName:'NMS',exchangeTimezoneName:'America/New_York',firstTradeDate:stamps[0]},timestamp:[stamps[0]],events:{splits:{event:{date:stamps[2],numerator:2,denominator:1}}}}]}});
  }});
  try{
   const search=await market.request('/api/market/search',params({q:symbol,source:'tradingview'}));const item=search.results[0];assert.equal(item.provider,'tradingview');
   const q=params({asset:item.asset.id,source:item.provider,timeframe:'1d',limit:'3',adjustment:'split'});
   if(limited){
    await assert.rejects(()=>market.request('/api/market/bars',q),e=>e.code==='RATE_LIMIT'&&/TradingView 行情已返回.*复权事件.*Yahoo Finance/.test(e.message));
    const before=requests.length;
    await assert.rejects(()=>market.request('/api/market/bars',q),{code:'RATE_LIMIT'});assert.equal(requests.length,before,'honor cooldown without more HTTP calls');
    q.set('adjustment','source');const native=await market.request('/api/market/bars',q);assert.equal(native.source.id,'tradingview');assert.equal(native.source.priceBasis.mode,'raw');assert.equal(native.source.priceBasis.verified,false);
   }else{
    const result=await market.request('/api/market/bars',q);
    assert.equal(result.source.id,'tradingview');assert.equal(result.source.access,'account');
    assert.equal(result.bars[0].close,5.5);assert.equal(result.bars[0].volume,200);
    assert.equal(result.bars.at(-1).close,13);assert.equal(result.source.priceBasis.verified,true);
    // Once added, main/overlay charts restore the portable asset ID with auto source.
    q.set('source','auto');const restored=await market.request('/api/market/bars',q);
    assert.equal(restored.source.id,'tradingview');assert.deepEqual(restored.bars,result.bars);
    q.set('to',String(stamps[2]));const history=await market.request('/api/market/bars',q);
    assert.equal(history.source.id,'tradingview');assert.equal(history.source.priceBasis.id,result.source.priceBasis.id);
    assert.deepEqual(history.bars,result.bars.slice(0,2));q.delete('to');
    q.set('adjustment','raw');const raw=await market.request('/api/market/bars',q);
    assert.equal(raw.source.id,'tradingview');assert.equal(raw.bars[0].close,11);assert.equal(raw.bars[0].volume,100);
    q.set('adjustment','back');q.set('adjustmentBaseDate','2021-01-01');
    const back=await market.request('/api/market/bars',q);
    assert.equal(back.source.id,'tradingview');assert.equal(back.bars[0].close,11);assert.equal(back.bars.at(-1).close,26);
    assert.equal(back.source.priceBasis.quoteScale,2);assert.notEqual(back.source.priceBasis.id,result.source.priceBasis.id);
   }
   assert.ok(messages.some(m=>m.m==='set_auth_token'&&m.p[0]==='test-tv-token'));
   assert.ok(messages.some(m=>m.m==='resolve_symbol'&&m.p.some(p=>typeof p==='string'&&p.includes('NASDAQ:'+symbol))));
  }finally{market.dispose();}
 }
});
