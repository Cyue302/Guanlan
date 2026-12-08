import test from 'node:test';
import assert from 'node:assert/strict';
import {createSymbolSearchService as createSearchService,parseTradingViewSearch,parseYahooSearch} from '../market-data/search.mjs';
import {assetFromId} from '../prototype/market-symbols.js';
import {symbolMatchScore} from '../prototype/symbol-matching.js';
import {createSearchController} from '../prototype/symbol-search.js';
import {rememberSearchAsset,ASSETS} from '../prototype/data.js';
const createSymbolSearchService=options=>createSearchService({custom:{enabled:async()=>[]},...options});
const pause=()=>new Promise(resolve=>setTimeout(resolve,8));
test('TradingView search preserves exchange identity and only exposes returned futures contracts',()=>{
  const r=parseTradingViewSearch({symbols_remaining:4,symbols:[{symbol:'<em>AAPL</em>',prefix:'NASDAQ',exchange:'Nasdaq',description:'<em>Apple</em> Inc.',type:'stock',currency_code:'USD'}, {symbol:'ES',exchange:'CME_MINI',description:'S&P 500',type:'futures',contracts:[{symbol:'ES1!'},{symbol:'ESZ2026',description:'Dec 2026'}]},{symbol:'https://bad',exchange:'NASDAQ'}]});
  assert.deepEqual(r.results.map(x=>x.asset.symbol),['NASDAQ:AAPL','CME_MINI:ES1!','CME_MINI:ESZ2026']);
  assert.equal(r.results[0].asset.name,'Apple Inc.');assert.equal(r.results[0].asset.currency,'USD');assert.equal(r.results[2].asset.name,'S&P 500 · Dec 2026');assert(r.upstreamMore);for(const x of r.results)assert.equal(assetFromId(x.asset.id).symbol,x.asset.symbol);
  assert.throws(()=>parseTradingViewSearch({}),/格式/);
});
test('Yahoo search ignores non-financial results and preserves provider suffixes',()=>{
  const r=parseYahooSearch({quotes:[{isYahooFinance:false,symbol:'news'},{isYahooFinance:true,symbol:'0700.HK',longname:'Tencent Holdings Limited',exchDisp:'HKSE',quoteType:'EQUITY'},{isYahooFinance:true,symbol:'^GSPC',shortname:'S&P 500',quoteType:'INDEX'}]});
  assert.equal(r.results.length,2);assert.equal(r.results[0].asset.type,'stock');assert.equal(r.results[1].asset.type,'index');assert.equal(r.results[0].asset.symbol,'0700.HK');
});
test('source search aggregates partial failures and does not turn an outage into no matches',async()=>{
  const request=async u=>{const url=new URL(u);if(url.hostname.startsWith('symbol-search'))return {symbols:[{symbol:'AAPL',exchange:'NASDAQ',description:'Apple',type:'stock'}]};if(url.hostname.startsWith('query1'))throw Error('upstream unavailable');return {symbols:[]};};
  const result=await createSymbolSearchService({request}).search({query:'Apple'});assert.equal(result.results.length,1);assert.equal(result.partial,true);assert.equal(result.sources.find(x=>x.id==='yahoo').state,'error');assert.match(result.sources.find(x=>x.id==='yahoo').error.message,/unavailable/);
  const failed=await createSymbolSearchService({request}).search({query:'Apple',source:'yahoo'});assert.deepEqual(failed.results,[]);assert.equal(failed.sources[0].state,'error');
});
test('Binance searches a cached active spot catalog using exact, partial and typo matches',async()=>{
  let requests=0,time=1000000;const service=createSymbolSearchService({now:()=>time,request:async()=>{requests++;return {symbols:[{symbol:'BTCUSDT',baseAsset:'BTC',quoteAsset:'USDT',status:'TRADING',isSpotTradingAllowed:true},{symbol:'BTCUSDC',baseAsset:'BTC',quoteAsset:'USDC',status:'TRADING',isSpotTradingAllowed:true},{symbol:'BTCPERP',baseAsset:'BTC',quoteAsset:'USDT',status:'TRADING',isSpotTradingAllowed:false},{symbol:'BTCEUR',baseAsset:'BTC',quoteAsset:'EUR',status:'BREAK',isSpotTradingAllowed:true}]};}});
  const exact=await service.search({query:'BTC/USDT',source:'binance'});assert.equal(exact.results[0].asset.symbol,'BTCUSDT');assert.equal(exact.results[0].asset.currency,'USDT');
  const partial=await service.search({query:'BTC',source:'binance'});assert.deepEqual(partial.results.map(x=>x.asset.symbol),['BTCUSDT','BTCUSDC']);
  assert.equal((await service.search({query:'BCT',source:'binance'})).results.length,2);assert.equal(requests,1);
  time+=900001;await service.search({query:'BTC',source:'binance'});assert.equal(requests,2);
  assert.equal((await service.search({query:'BTC',source:'binance',category:'stock'})).results.length,0);
});
test('search isolates native exchange filter, caches identical concurrent queries and bounds input',async()=>{
  let calls=0,seen;const service=createSymbolSearchService({request:async url=>{calls++;seen=new URL(url);await pause();return {symbols:[{symbol:'AAPL',exchange:'NASDAQ',type:'stock'}]};}});
  const [a,b]=await Promise.all([service.search({query:'NASDAQ:AAPL',source:'tradingview'}),service.search({query:'NASDAQ:AAPL',source:'tradingview'})]);assert.equal(calls,1);assert.deepEqual(a,b);assert.equal(seen.searchParams.get('text'),'AAPL');assert.equal(seen.searchParams.get('exchange'),'NASDAQ');
  for(const args of [{query:''},{query:'x'.repeat(81)},{query:'a\n'},{query:'a',source:'https://private'},{query:'a',category:'__proto__'},{query:'a',limit:10000}])await assert.rejects(service.search(args),e=>e.status===400);
});
test('name matching supports Unicode, partial names, codes and bounded typos without inventing results',()=>{
  assert(Number.isFinite(symbolMatchScore({symbol:'SSE:600519',name:'贵州茅台'},'茅台')));assert.equal(symbolMatchScore({symbol:'AAPL',name:'Apple Inc.'},'AAPL'),0);assert(Number.isFinite(symbolMatchScore({symbol:'AAPL',name:'Apple Inc.'},'Appl')));assert.equal(symbolMatchScore({symbol:'ETHBTC',name:'ETH / BTC',baseAsset:'ETH'},'zzzz'),Infinity);
});
test('picker discards stale responses, debounces input and cancels on close',async()=>{
  const waits=[],states=[];const controller=createSearchController({delay:0,onState:s=>states.push(s),search:args=>new Promise(resolve=>waits.push({args,resolve}))});
  controller.update({query:'A',source:'all',category:'all'});controller.update({query:'Apple',source:'all',category:'all'});await pause();assert.equal(waits.length,1);
  controller.update({query:'BTC',source:'binance',category:'crypto'});await pause();assert.equal(waits.length,2);waits[1].resolve({results:['BTC']});await pause();waits[0].resolve({results:['Apple']});await pause();assert.equal(states.at(-1).query,'BTC');assert.deepEqual(states.at(-1).remote.results,['BTC']);
  controller.update({query:'MSFT',source:'yahoo',category:'stock'});await pause();controller.destroy();const count=states.length;waits[2].resolve({results:['MSFT']});await pause();assert.equal(states.length,count);
});
test('selected search identity preserves display metadata and cannot replace source or symbol',()=>{
  const asset=parseYahooSearch({quotes:[{isYahooFinance:true,symbol:'MSFT',shortname:'Microsoft Corporation',quoteType:'EQUITY',exchDisp:'NASDAQ'}]}).results[0].asset;
  try{const saved=rememberSearchAsset({...asset,symbol:'BAD',sources:[{id:'bad'}]});assert.equal(saved.symbol,'MSFT');assert.equal(saved.sources[0].id,'yahoo');assert.equal(saved.name,'Microsoft Corporation');assert.equal(saved.exchange,'NASDAQ');assert.throws(()=>rememberSearchAsset({id:'bad'}));}
  finally{const i=ASSETS.findIndex(x=>x.id===asset.id);if(i>=0)ASSETS.splice(i,1);}
});

test('Eastmoney successful null rows means no matches; malformed or failed replies remain errors',async()=>{
  const {parseEastmoneySearch}=await import('../market-data/search-core.mjs');
  assert.deepEqual(parseEastmoneySearch({QuotationCodeTable:{Data:null,Status:0,Message:'成功',TotalCount:0}}).results,[]);
  assert.equal(parseEastmoneySearch({QuotationCodeTable:{Status:0,TotalCount:1,Data:[{QuoteID:'1.600519',Name:'贵州茅台',MktNum:'1',SecurityTypeName:'沪A'}]}}).results[0].asset.symbol,'1.600519');
  for(const body of [{},{QuotationCodeTable:{Data:null,Status:0,TotalCount:1}},{QuotationCodeTable:{Data:null,Status:1,TotalCount:0}},{QuotationCodeTable:{Data:null,Status:0}}])assert.throws(()=>parseEastmoneySearch(body));
});

test('CSI search uses a source-recognized name and preserves the returned market-2 index identity',async()=>{
 let calls=0;
 const service=createSymbolSearchService({request:async url=>{calls++;assert.equal(new URL(url).searchParams.get('input'),'中证2000');return {QuotationCodeTable:{Status:0,TotalCount:30,Data:[{QuoteID:'2.932000',Name:'中证2000',MktNum:'2',SecurityTypeName:'指数'}]}};}});
 try{const result=await service.search({query:'csi2000',source:'eastmoney',category:'index'});assert.equal(calls,1);assert.equal(result.partial,false);assert.equal(result.results.length,1);const asset=result.results[0].asset;assert.equal(asset.symbol,'2.932000');assert.equal(asset.exchange,'CSI');assert.equal(assetFromId(asset.id).symbol,'2.932000');}finally{service.dispose();}
});
