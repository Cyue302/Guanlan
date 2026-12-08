import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {normalizeCustomConfig} from '../market-data/custom-provider.mjs';
import {fetchCustomSearch} from '../market-data/custom-search.mjs';
import {createCustomSourceService,customSources} from '../market-data/custom-sources.mjs';
import {createSymbolSearchService} from '../market-data/search.mjs';
import {fetchMarketBars,getMarketCatalog,clearMarketCache} from '../market-data.mjs';
import {customSearchAsset,assetFromId} from '../prototype/market-symbols.js';
import {rememberSearchAsset,applyMarketCatalog,ASSETS,MARKET_SOURCES} from '../prototype/data.js';
const id='custom_1234567890abcdef';
const search={enabled:true,path:'/search',resultsPath:'data.items',fields:{symbol:'instrument.code',name:'instrument.name',exchange:'venue.name',type:'kind',currency:'currency'},testQuery:'Solana',defaults:{type:'crypto',decimals:6}};
const config=extra=>({name:'Example feed',baseURL:'https://feed.example',path:'/bars',mappings:[{assetId:'btc',symbol:'BTC-USD'}],search,...extra});
const body={data:{items:[{instrument:{code:'Sol/USD',name:'<em>Solana</em>'},venue:{name:'Example'},kind:'crypto',currency:'USD'},{instrument:{code:'ETH-USD',name:'Ethereum'},kind:'crypto',currency:'USD'}]}};
const json=(v,status=200)=>new Response(JSON.stringify(v),{status});
const bars=url=>({symbol:url.searchParams.get('symbol'),timeframe:url.searchParams.get('timeframe'),bars:[{time:1700000000,open:10,high:12,low:9,close:11},{time:1700003600,open:11,high:13,low:10,close:12}]});
const fetcher=async u=>{const url=new URL(u);return json(url.pathname==='/search'?body:bars(url));};
async function fixture(fn,request=fetcher){const dir=await mkdtemp(path.join(os.tmpdir(),'custom-search-')),paths={storagePath:path.join(dir,'sources.json'),keyPath:path.join(dir,'key')};try{await fn(createCustomSourceService({...paths,fetcher:request}),paths);}finally{await rm(dir,{recursive:true,force:true});}}

test('search configuration rejects ambiguous parameters, unsafe paths and cross-origin inherited keys',()=>{
  for(const override of [{path:'//other.test'},{baseURL:'https://other.test',auth:'inherit'},{baseURL:'http://feed.example'},{resultsPath:'data.__proto__.items'},{fields:{symbol:''}},{queryParam:'q',limitParam:'q'},{params:{q:'override'}},{filters:{status:'TRADING'}},{defaults:{type:'__proto__'}},{testQuery:''}])assert.throws(()=>normalizeCustomConfig(config({search:{...search,...override}}),id));
  const valid=normalizeCustomConfig(config({search:{...search,baseURL:'https://public.example',auth:'none'}}),id);assert.equal(valid.search.baseURL,'https://public.example');
});
test('query mode maps nested results, encodes the actual keyword and keeps symbols exact',async()=>{
  const c=normalizeCustomConfig(config({search:{...search,queryParam:'keyword',limitParam:'count',params:{market:'spot'}}}),id);let seen;
  const result=await fetchCustomSearch(c,{query:'Sol & ETH/币',fetcher:async(u,o)=>{seen={u:new URL(u),o};return json(body);}});
  assert.equal(seen.u.searchParams.get('keyword'),'Sol & ETH/币');assert.equal(seen.u.searchParams.get('count'),'100');assert.equal(seen.u.searchParams.get('market'),'spot');assert.equal(seen.o.redirect,'manual');
  const a=result.results[0].asset;assert.equal(a.symbol,'Sol/USD');assert.equal(a.name,'Solana');assert.equal(a.decimals,6);assert.equal(a.exchange,'Example');assert.equal(a.sources[0].id,id);assert.equal(assetFromId(a.id).symbol,a.symbol);
});
test('array columns and Unicode portable identities survive restore without a mapping registry',async()=>{
  const c=normalizeCustomConfig(config({search:{...search,resultsPath:'',fields:{symbol:'0',name:'1',exchange:'',type:'',currency:''}}}),id);
  const r=await fetchCustomSearch(c,{query:'香港',fetcher:async()=>json([['香港/腾讯','腾讯']])});const a=r.results[0].asset;
  assert.equal(assetFromId(a.id).symbol,'香港/腾讯');assert(a.id.length<=128);assert.equal(assetFromId(a.id+'='),null);assert.throws(()=>customSearchAsset(id,'A'.repeat(66)));
  assert.equal(assetFromId(customSearchAsset(id,'a'.repeat(65)).id).symbol,'a'.repeat(65));
});
test('search authentication is opt-in, never follows redirects, and does not echo secrets',async()=>{
  const c=normalizeCustomConfig(config({auth:{type:'bearer',secret:'private-fixture-key'}}),id);
  await fetchCustomSearch(c,{query:'Sol',secret:'private-fixture-key',fetcher:async(u,o)=>{assert.equal(o.headers.Authorization,undefined);return json(body);}});
  c.search.auth='inherit';let calls=0;
  await assert.rejects(fetchCustomSearch(c,{query:'Sol',secret:'private-fixture-key',fetcher:async(u,o)=>{calls++;assert.equal(o.headers.Authorization,'Bearer private-fixture-key');return new Response('',{status:302,headers:{location:'https://other.example'}});}}),e=>e.code==='CUSTOM_REDIRECT');assert.equal(calls,1);
  await assert.rejects(fetchCustomSearch(c,{query:'Sol',secret:'private-fixture-key',fetcher:async()=>json({data:{items:[{instrument:{code:'private-fixture-key'}}]}})}),e=>!e.message.includes('private-fixture-key'));
});
test('schema mistakes are explicit errors while an empty result array is a valid no-match',async()=>{
  const c=normalizeCustomConfig(config(),id);
  await assert.rejects(fetchCustomSearch(c,{query:'Sol',fetcher:async()=>json({wrong:[]})}),e=>e.code==='CUSTOM_SEARCH_SCHEMA');
  await assert.rejects(fetchCustomSearch(c,{query:'Sol',fetcher:async()=>json({data:{items:[{wrong:'SOL'}]}})}),e=>e.code==='CUSTOM_SEARCH_FIELDS');
  assert.deepEqual((await fetchCustomSearch(c,{query:'Sol',fetcher:async()=>json({data:{items:[]}})})).results,[]);
});
test('catalog search filters rows, caches the remote catalog across keywords and does not use configured symbols',async()=>{
  let calls=0;
  await fixture(async service=>{
    const saved=await service.save(config({search:{...search,mode:'catalog',filters:{kind:['crypto']}}}));await service.test(saved.id);calls=0;
    const searcher=createSymbolSearchService({custom:service,request:async()=>{throw Error('unexpected builtin');}});
    const a=await searcher.search({query:'Solana',source:saved.id}),b=await searcher.search({query:'ETH',source:saved.id});
    assert.equal(calls,1);assert.equal(a.results[0].asset.symbol,'Sol/USD');assert.equal(b.results[0].asset.symbol,'ETH-USD');assert(!saved.mappings.some(m=>m.symbol==='Sol/USD'));
    assert.equal((await searcher.search({query:'Solana',source:saved.id,category:'stock'})).results.length,0);
  },async(u,o)=>{if(new URL(u).pathname==='/search')calls++;return fetcher(u,o);});
});
test('unmapped remote result opens through the real market gateway and remains addressable after service restart',async()=>{
  await fixture(async(service,paths)=>{
    const saved=await service.save(config());await service.test(saved.id);const a=(await service.search(saved.id,{query:'Solana'})).results[0].asset;
    const reloaded=createCustomSourceService({...paths,fetcher}),original={enabled:customSources.enabled,fetchBars:customSources.fetchBars};
    try{
      customSources.enabled=()=>reloaded.enabled();customSources.fetchBars=(...args)=>reloaded.fetchBars(...args);clearMarketCache();
      const catalog=await getMarketCatalog();assert(catalog.sources.find(s=>s.id===saved.id).searchable);assert(!catalog.assets.some(x=>x.id===a.id));
      const r=await fetchMarketBars({asset:a.id,source:'auto',timeframe:'1h',limit:2});assert.equal(r.source.symbol,'Sol/USD');assert.equal(r.source.id,saved.id);assert.equal(r.bars.length,2);assert.equal(r.source.customRevision,1);
      await reloaded.save({...saved,enabled:false},saved.id);clearMarketCache();await assert.rejects(fetchMarketBars({asset:a.id,source:saved.id}),e=>e.code==='CUSTOM_SEARCH_DISABLED');
    }finally{Object.assign(customSources,original);clearMarketCache();}
  });
});
test('search validation failure preserves working bars but excludes the source from remote search',async()=>{
  await fixture(async service=>{const saved=await service.save(config());const tested=await service.test(saved.id);assert(tested.ok);assert.equal(tested.result.search.ok,false);assert.equal(tested.result.search.error.code,'CUSTOM_SEARCH_SCHEMA');await assert.rejects(service.search(saved.id,{query:'Sol'}),e=>e.code==='CUSTOM_SEARCH_DISABLED');},async(u)=>new URL(u).pathname==='/search'?json({wrong:[]}):fetcher(u));
});
test('a search finishing after source deletion cannot return or cache stale results',async()=>{
  let hang=false,finish,began;const started=new Promise(r=>began=r);
  await fixture(async service=>{const saved=await service.save(config());await service.test(saved.id);hang=true;const pending=service.search(saved.id,{query:'new'});await started;await service.remove(saved.id);finish();await assert.rejects(pending,e=>e.code==='CUSTOM_CHANGED');},async(u,o)=>{if(hang&&new URL(u).pathname==='/search'){began();return new Promise(r=>finish=()=>r(json(body)));}return fetcher(u,o);});
});
test('frontend restores custom identity and metadata, and hides it when its search source is unavailable',()=>{
  const original=structuredClone(MARKET_SOURCES),asset={...customSearchAsset(id,'Sol/USD'),name:'Solana',decimals:6,type:'crypto',baseAsset:'SOL'};
  try{applyMarketCatalog({assets:[],sources:[{id,name:'My feed',custom:true,searchable:true}]});const saved=rememberSearchAsset({...asset,symbol:'wrong',sources:[{id:'yahoo'}]});assert.equal(saved.symbol,'Sol/USD');assert.equal(saved.sources[0].name,'My feed');assert.equal(saved.decimals,6);applyMarketCatalog({assets:[],sources:[]});assert.equal(saved.unavailable,true);applyMarketCatalog({assets:[],sources:[{id,name:'My feed',custom:true,searchable:true}]});assert.equal(saved.unavailable,false);}
  finally{const i=ASSETS.findIndex(x=>x.id===asset.id);if(i>=0)ASSETS.splice(i,1);MARKET_SOURCES.splice(0,MARKET_SOURCES.length,...original);}
});
