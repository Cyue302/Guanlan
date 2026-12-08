import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,stat,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {normalizeCustomConfig,fetchCustomProvider} from '../market-data/custom-provider.mjs';
import {createCustomSourceService,customSources} from '../market-data/custom-sources.mjs';
import {fetchMarketBars,getMarketCatalog,clearMarketCache} from '../market-data.mjs';

const id='custom_1234567890abcdef';
const config=(overrides={})=>({name:'Test provider',baseURL:'https://feed.example.com',path:'/bars',format:'standard-v1',auth:{type:'none'},mappings:[{assetId:'btc',symbol:'BTC-USD'}],...overrides});
const payload=(symbol='BTC-USD',timeframe='1h')=>({symbol,timeframe,bars:[{time:1700000000,open:10,high:12,low:9,close:11,volume:null},{time:1700003600,open:11,high:13,low:10,close:12,volume:4}],quote:{price:12,time:1700003650,change:1,changePercent:9},delay:{status:'delayed',seconds:60},metadata:{timezone:'Etc/UTC',volumeKind:'real'}});
const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
async function temporaryService(options={}){const dir=await mkdtemp(path.join(os.tmpdir(),'custom-market-test-'));return {dir,service:createCustomSourceService({storagePath:path.join(dir,'sources.json'),keyPath:path.join(dir,'key'),...options}),paths:{storagePath:path.join(dir,'sources.json'),keyPath:path.join(dir,'key')}};}

test('configuration permits explicit private HTTP, rejects URL credentials and unsafe headers/routes',()=>{
  for(const overrides of [{baseURL:'https://user:key@feed.example.com'},{baseURL:'http://feed.example.com'},{baseURL:'http://127.evil.com',allowInsecureLocal:true},{baseURL:'http://10.evil.com',allowInsecureLocal:true},{baseURL:'http://169.254.169.254',allowInsecureLocal:true},{path:'//evil.test/bars'},{path:'/bars?key=secret'},{auth:{type:'header',headerName:'Cookie',secret:'x'}},{query:{symbol:'x',timeframe:'x'}}])assert.throws(()=>normalizeCustomConfig(config(overrides),id));
  assert.equal(normalizeCustomConfig(config({baseURL:'http://192.168.1.10:8080',allowInsecureLocal:true}),id).baseURL,'http://192.168.1.10:8080');
  const r=normalizeCustomConfig(config({mappings:[{assetId:'new:sol',symbol:'SOLUSDT',asset:{name:'Solana',symbol:'SOLUSDT',decimals:4,currency:'USDT'}}]}),id);
  assert.equal(r.mappings[0].asset.id,`${id}_sol`);assert.equal(r.mappings[0].asset.decimals,4);
});
test('standard format checks symbol/timeframe, real seconds, bounds and never fills missing volume',async()=>{
  const c=normalizeCustomConfig(config({supportsRange:true,timeframeMap:{'1h':'60'}}),id);let request;
  const r=await fetchCustomProvider(c,{asset:'btc',timeframe:'1h',limit:10,from:1700000000,to:1700004000,fetcher:async(url,options)=>{request={url:new URL(url),options};return response(payload());}});
  assert.equal(request.url.searchParams.get('timeframe'),'60');assert.equal(request.url.searchParams.get('from'),'1700000000');assert.equal(request.options.redirect,'manual');assert.equal(r.bars[0].volume,null);assert.equal(r.rangeRequestSupported,true);
  await assert.rejects(fetchCustomProvider(c,{asset:'btc',timeframe:'1h',limit:2,fetcher:async()=>response(payload('ETH-USD'))}),e=>e.code==='CUSTOM_SCHEMA');
  await assert.rejects(fetchCustomProvider(c,{asset:'btc',timeframe:'1h',limit:2,fetcher:async()=>response({...payload(),bars:payload().bars.map(b=>({...b,time:b.time*1000}))})}),e=>e.code==='CUSTOM_EMPTY');
  const range=await fetchCustomProvider(c,{asset:'btc',timeframe:'1h',limit:2,from:1700003600,to:1700007200,fetcher:async()=>response(payload())});assert.equal(range.bars.length,1);assert.equal(range.bars[0].time,1700003600);
});
test('Binance array adapter checks the actual duration rather than relabelling another timeframe',async()=>{
  assert.throws(()=>normalizeCustomConfig(config({format:'binance-klines-v1',timeframeMap:{'1h':'5m'}}),id));
  const c=normalizeCustomConfig(config({format:'binance-klines-v1'}),id),start=1700000000000;
  const good=await fetchCustomProvider(c,{asset:'btc',timeframe:'1h',limit:2,fetcher:async()=>response([[start,10,12,9,11,4,start+3600000-1]])});assert.equal(good.bars[0].time,start/1000);assert.equal(good.metadata.volumeKind,null,'an arbitrary compatible server must not inherit Binance volume claims');
  await assert.rejects(fetchCustomProvider(c,{asset:'btc',timeframe:'1h',limit:2,fetcher:async()=>response([[start,10,12,9,11,4,start+300000-1]])}),e=>e.code==='CUSTOM_SCHEMA');
});
test('redirect never receives a second request or key, HTTP errors do not echo upstream secrets',async()=>{
  const c=normalizeCustomConfig(config({auth:{type:'bearer',secret:'private-test-key'}}),id);let calls=0;
  await assert.rejects(fetchCustomProvider(c,{asset:'btc',timeframe:'1h',limit:2,secret:'private-test-key',fetcher:async(u,o)=>{calls++;assert.equal(o.headers.Authorization,'Bearer private-test-key');return new Response('',{status:302,headers:{location:'https://evil.example/collect'}});}}),e=>e.code==='CUSTOM_REDIRECT'&&!e.message.includes('private-test-key'));
  assert.equal(calls,1);
  await assert.rejects(fetchCustomProvider(c,{asset:'btc',timeframe:'1h',limit:2,secret:'private-test-key',fetcher:async()=>response({error:'private-test-key'},401)}),e=>e.code==='CUSTOM_HTTP'&&!e.message.includes('private-test-key'));
  const r=await fetchCustomProvider(c,{asset:'btc',timeframe:'1h',limit:2,secret:'private-test-key',fetcher:async()=>response({...payload(),metadata:{timezone:'private-test-key'}})});assert.ok(!JSON.stringify(r).includes('private-test-key'));
});
test('caller cancellation aborts the actual outbound request',async()=>{
  const c=normalizeCustomConfig(config(),id),abort=new AbortController();let observed=false;
  const promise=fetchCustomProvider(c,{asset:'btc',timeframe:'1h',limit:2,signal:abort.signal,fetcher:async(u,o)=>new Promise((resolve,reject)=>o.signal.addEventListener('abort',()=>{observed=true;reject(Error('aborted'));},{once:true}))});abort.abort();
  await assert.rejects(promise,e=>e.code==='CUSTOM_TIMEOUT');assert.equal(observed,true);
});
test('encrypted local persistence reloads, secrets never return and target changes require explicit key entry',async()=>{
  let received='';const fetcher=async(u,o)=>{received=o.headers['X-API-Key'];return response(payload());};
  const {service,dir,paths}=await temporaryService({fetcher});
  try{
    const input=config({auth:{type:'header',headerName:'X-API-Key',secret:'private-test-key'}}),saved=await service.save(input);assert.equal(saved.auth.hasSecret,true);assert.ok(!JSON.stringify(saved).includes('private-test-key'));assert.equal((await service.enabled()).length,0);
    const checked=await service.test(saved.id);assert.equal(checked.ok,true);assert.equal(received,'private-test-key');assert.equal((await service.enabled()).length,1);
    assert.ok(!(await readFile(paths.storagePath,'utf8')).includes('private-test-key'));if(process.platform!=='win32'){assert.equal((await stat(paths.storagePath)).mode&0o777,0o600);assert.equal((await stat(paths.keyPath)).mode&0o777,0o600);}
    const reloaded=createCustomSourceService({...paths,fetcher});assert.equal((await reloaded.enabled())[0].id,saved.id);await reloaded.fetchBars(saved.id,{asset:'btc',timeframe:'1h',limit:2});assert.equal(received,'private-test-key');
    await assert.rejects(reloaded.save({...saved,baseURL:'https://another.example.com'},saved.id),e=>e.code==='CUSTOM_ORIGIN_CHANGED');
    await reloaded.remove(saved.id);assert.deepEqual(await reloaded.list(),[]);assert.ok(!(await readFile(paths.storagePath,'utf8')).includes('sealedSecret'));
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('configuration edited during validation cannot be enabled by the old request',async()=>{
  let finish,started;const begun=new Promise(r=>started=r);const {service,dir}=await temporaryService({fetcher:async()=>{started();return new Promise(r=>finish=()=>r(response(payload())));}});
  try{const saved=await service.save(config()),validation=service.test(saved.id);await begun;await service.save({...saved,name:'Revised'},saved.id);finish();await assert.rejects(validation,e=>e.code==='CUSTOM_CHANGED');assert.equal((await service.list())[0].lastCheck,null);assert.equal((await service.enabled()).length,0);}finally{await rm(dir,{recursive:true,force:true});}
});
test('cancelled revalidation retains an already verified source instead of disabling it',async()=>{
  let hang=false,started;const begun=new Promise(r=>started=r),abort=new AbortController();
  const {service,dir}=await temporaryService({fetcher:async(u,o)=>{if(!hang)return response(payload());started();return new Promise((resolve,reject)=>o.signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));}});
  try{const saved=await service.save(config());await service.test(saved.id);hang=true;const pending=service.test(saved.id,{signal:abort.signal});await begun;abort.abort();await assert.rejects(pending,e=>e.code==='CUSTOM_CANCELLED');assert.equal((await service.enabled()).length,1);}finally{await rm(dir,{recursive:true,force:true});}
});
test('dynamic catalog and market gateway can load an arbitrary new mapped asset',async()=>{
  const {service,dir}=await temporaryService({fetcher:async u=>response(payload(new URL(u).searchParams.get('symbol'),new URL(u).searchParams.get('timeframe')))});
  const originalEnabled=customSources.enabled,originalFetch=customSources.fetchBars;
  try{
    const saved=await service.save(config({mappings:[{assetId:'new:sol',symbol:'SOLUSDT',asset:{name:'Solana',symbol:'SOLUSDT',market:'加密资产',exchange:'Sample',currency:'USDT',decimals:4}}]}));await service.test(saved.id);
    customSources.enabled=()=>service.enabled();customSources.fetchBars=(...args)=>service.fetchBars(...args);clearMarketCache();
    const catalog=await getMarketCatalog(),asset=catalog.assets.find(a=>a.id===saved.mappings[0].assetId);for(const key of ['id','name','symbol','market','exchange','color','decimals','currency'])assert.notEqual(asset[key],undefined);
    const r=await fetchMarketBars({asset:asset.id,source:saved.id,timeframe:'1h',limit:2});assert.equal(r.source.id,saved.id);assert.equal(r.source.symbol,'SOLUSDT');assert.equal(r.bars.length,2);
  }finally{customSources.enabled=originalEnabled;customSources.fetchBars=originalFetch;clearMarketCache();await rm(dir,{recursive:true,force:true});}
});
test('configuration HTTP API requires same-origin JSON and lists only masked credentials',async()=>{
  const {service,dir}=await temporaryService({fetcher:async()=>response(payload())});const server=http.createServer(async(req,res)=>{if(!await service.handle(req,res,new URL(req.url,'http://localhost'))){res.writeHead(404);res.end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
  try{
    const blocked=await fetch(base+'/api/data-sources',{method:'POST',headers:{Origin:'https://evil.example','Content-Type':'application/json'},body:JSON.stringify(config())});assert.equal(blocked.status,403);
    const created=await fetch(base+'/api/data-sources',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(config({auth:{type:'bearer',secret:'private-test-key'}}))});assert.equal(created.status,201);const s=(await created.json()).source;
    const listed=await(await fetch(base+'/api/data-sources')).text();assert.ok(!listed.includes('private-test-key'));assert.match(listed,/hasSecret/);
    const checked=await(await fetch(base+`/api/data-sources/${s.id}/test`,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).json();assert.equal(checked.ok,true);assert.equal(checked.result.bars,2);
  }finally{await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
});
