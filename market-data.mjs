import {normalizeAdjustment,validBasisDate,toActualPrice,priceBasisCurrent} from './prototype/price-basis.js';
import {applyCorporateActions,isShareInstrument} from './market-data/corporate-actions.mjs';
import {normalizeTimeframe,sourceTimeframes,unsupportedTimeframeMessage} from './prototype/timeframes.js';
import {handleLogoRequest,fetchBatchQuotes} from './market-data/live-extras.mjs';
import {createLiveQuoteHub} from './market-data/live-stream.mjs';
export const liveQuoteHub=createLiveQuoteHub();
import {reportSourceHealth,sourcePenalty} from './market-data/health.mjs';
import {assetFromId} from './prototype/market-symbols.js';
import { ASSETS, SOURCES, TIMEFRAMES, catalog } from './market-data/catalog.mjs';
import { MarketError, validateBars, quoteFromBars, nowSeconds } from './market-data/common.mjs';
import { fetchTradingView } from './market-data/tradingview.mjs';
import { fetchBinance } from './market-data/binance.mjs';
import { fetchCoinbase } from './market-data/coinbase.mjs';
import { fetchAlpaca } from './market-data/alpaca.mjs';
import { fetchYahoo } from './market-data/yahoo.mjs';
import { fetchEastmoney } from './market-data/eastmoney.mjs';
import { fetchXPost } from './market-data/x-embed.mjs';
import { customSources } from './market-data/custom-sources.mjs';
import { symbolSearch } from './market-data/search.mjs';
export { customSources, handleDataSourceRequest } from './market-data/custom-sources.mjs';
export { setTradingViewSessionProvider } from './market-data/tradingview.mjs';
export { catalog } from './market-data/catalog.mjs';
const cache=new Map(),pending=new Map();
let cacheGeneration=0,globalRefreshGetter=()=>30,activeCapturedStore=null;
export function setGlobalRefreshGetter(fn){if(typeof fn==='function')globalRefreshGetter=fn;}
export function setCapturedMarketStore(store){activeCapturedStore=store||null;}
function serverCacheTtlMs(sourceId,to){
  const g=Number(globalRefreshGetter());
  const base=sourceId==='yahoo'?60000:sourceId==='eastmoney'?(to===undefined?30000:300000):1000;
  if(!Number.isFinite(g)||g===30||g<=0)return base;
  const scaled=Math.max(500,Math.floor(g*800));
  return ['eastmoney','yahoo'].includes(sourceId)?base:Math.min(base,scaled);
}
const names={tradingview:'TradingView',binance:'Binance',coinbase:'Coinbase Exchange',alpaca:'Alpaca IEX',yahoo:'Yahoo Finance',eastmoney:'Eastmoney 东方财富'};
const providers={tradingview:fetchTradingView,binance:fetchBinance,coinbase:fetchCoinbase,alpaca:fetchAlpaca,yahoo:fetchYahoo,eastmoney:fetchEastmoney};
let active=0;const queue=[];
async function bounded(fn,priority=false){if(active>=10){if(queue.length>=80)throw new MarketError('MARKET_BUSY','行情请求较多，请稍后重试',429);await new Promise(resolve=>{const entry={resolve,priority};const at=priority?queue.findIndex(e=>!e.priority):-1;if(at<0)queue.push(entry);else queue.splice(at,0,entry);});}active++;try{return await fn();}finally{active--;queue.shift()?.resolve();}}
export function clearMarketCache(){cacheGeneration++;cache.clear();pending.clear();}
customSources.onChange(clearMarketCache);
export async function getMarketCatalog(){
  const base=catalog();let custom=[],customError=null;try{custom=await customSources.enabled();}catch{customError='第三方配置无法读取，内置来源仍可用';}
  const attributes={spx:['美股指数','S&P DJI','#7b9cff'],gold:['贵金属','现货','#d8b570'],btc:['加密资产','Binance','#ecac67'],hsi:['港股指数','HSI','#65c8b2'],sh:['A 股指数','中证指数','#d593ad'],oil:['能源','NYMEX','#85b8cd'],dxy:['外汇指数','ICE','#aea1e7'],eth:['加密资产','Binance','#94a9dd']};
  const assets=base.assets.map(a=>({...a,market:attributes[a.id]?.[0]||'自定义',exchange:attributes[a.id]?.[1]||'',decimals:2,color:attributes[a.id]?.[2]||'#6fa8ff',sources:[...a.sources]}));
  for(const source of custom){for(const m of source.mappings){let asset=assets.find(a=>a.id===m.assetId);if(!asset&&m.asset){asset={...m.asset,sources:[]};assets.push(asset);}if(asset)asset.sources.push({id:source.id,name:source.name,symbol:m.symbol,instrument:m.asset?.name||m.symbol,proxy:false,timeframes:source.timeframes});}}
  return {...base,assets,customError,sources:[...base.sources,...custom.map(s=>({id:s.id,name:s.name,custom:true,searchable:Boolean(s.search?.enabled&&s.lastCheck?.search?.ok),timeframes:s.timeframes,note:'已验证标准接口；实际数据口径由配置者确认',url:s.baseURL+s.path}))]};
}
export async function fetchMarketBars({asset,timeframe='1h',limit=160,source='auto',allowProxy=false,force=false,from,to,adjustment='source',adjustmentBaseDate=''}={}) {
  timeframe=normalizeTimeframe(timeframe);
  if(adjustmentBaseDate&&!validBasisDate(adjustmentBaseDate))throw new MarketError('ADJUSTMENT_ANCHOR','复权基准日无效',400);
  try{normalizeAdjustment(adjustment);}catch(e){throw new MarketError('INVALID_ADJUSTMENT',e.message,400);}
  let selected=(ASSETS.find(a=>a.id===asset)||assetFromId(asset));limit=Number(limit);let custom=[];
  const customID=typeof source==='string'&&/^custom_[a-f0-9]{16}$/.test(source);
  if(customID||!selected||selected.sources?.some(s=>s.custom)||source==='auto'){
    try{custom=await customSources.enabled();}catch(error){if(customID||!selected)throw error;}
    if(!selected){const item=custom.flatMap(s=>s.mappings).find(m=>m.assetId===asset&&m.asset);if(item)selected={...item.asset,sources:[]};}
  }
  for(const v of [from,to])if(v!==undefined&&(!Number.isFinite(Number(v))||Number(v)<0))throw new MarketError('INVALID_RANGE','时间范围必须是有效 Unix 秒',400);
  from=from===undefined?undefined:Number(from);to=to===undefined?undefined:Number(to);if(from!==undefined&&to!==undefined&&from>=to)throw new MarketError('INVALID_RANGE','起点必须早于终点',400);
  if(!selected)throw new MarketError('INVALID_ASSET','不支持的行情品种',400);
  if(!TIMEFRAMES.includes(timeframe))throw new MarketError('INVALID_TIMEFRAME','不支持该周期',400);
  if(!SOURCES.includes(source)&&!customID)throw new MarketError('INVALID_SOURCE','不支持的数据源',400);
  if(!Number.isInteger(limit)||limit<2||limit>1000)throw new MarketError('INVALID_LIMIT','K 线数量必须为 2–1000 的整数',400);
  const customMappings=custom.flatMap(s=>s.mappings.filter(m=>m.assetId===asset).map(m=>({id:s.id,name:s.name,symbol:m.symbol,instrument:m.asset?.name||m.symbol,proxy:false,custom:true,timeframes:s.timeframes})));
  const dynamicSource=selected.sources.find(s=>s.custom),dynamicConfig=dynamicSource&&custom.find(s=>s.id===dynamicSource.id&&s.search?.enabled&&s.lastCheck?.search?.ok);
  if(dynamicSource&&!dynamicConfig)throw new MarketError('CUSTOM_SEARCH_DISABLED','该品种的数据源搜索已停用、删除或尚未验证',400);
  const direct=dynamicSource?[{...dynamicSource,name:dynamicConfig.name,timeframes:dynamicConfig.timeframes}]:selected.sources;
  const mappings=[...direct,...customMappings];
  const candidates=mappings.filter(s=>source==='auto'?!s.proxy:s.id===source);
  if(candidates.length&&!candidates.some(s=>sourceTimeframes(s).includes(timeframe)))throw new MarketError('SOURCE_TIMEFRAME',unsupportedTimeframeMessage(names[source]||candidates[0].name||source,timeframe),400);
  const choices=candidates.filter(s=>sourceTimeframes(s).includes(timeframe));
  if(source==='auto')choices.sort((a,b)=>sourcePenalty(a.id)-sourcePenalty(b.id));
  if(!choices.length)throw new MarketError('SOURCE_UNSUPPORTED','该数据源没有此精确标的，请选择其他来源',400);
  if(choices[0].proxy&&allowProxy!==true)throw new MarketError('PROXY_CONFIRMATION_REQUIRED',`${choices[0].proxyLabel}；仅在明确接受代理品种后使用`,409);
  const generation=cacheGeneration;
  const key=JSON.stringify([generation,asset,timeframe,limit,source,allowProxy,from,to,adjustment,adjustmentBaseDate]);const previous=cache.get(key);
  if(!force&&previous&&priceBasisCurrent(previous.value.source.priceBasis)&&Date.now()-previous.savedAt<serverCacheTtlMs(previous.value.source.id,to))return structuredClone(previous.value);
  if(pending.has(key))return structuredClone(await pending.get(key));
  const work=bounded(async()=>{
    const attempts=[];
    for(const mapping of choices){
      try{
        const dailyAggregate=['eastmoney','tradingview'].includes(mapping.id)&&['split','back'].includes(adjustment)&&isShareInstrument(mapping,{},asset)&&['3d','1w','1mo','3mo','6mo','1y'].includes(timeframe);
        const args={mapping,timeframe:dailyAggregate?'1d':timeframe,limit:dailyAggregate?Math.min(10000,(limit+1)*({'3d':3,'1w':7,'1mo':31,'3mo':93,'6mo':186,'1y':366}[timeframe])):limit,from,to,adjustment,adjustmentBaseDate};
        const response=await (mapping.custom?customSources.fetchBars(mapping.id,{asset,timeframe,limit,from,to,adjustment,adjustmentBaseDate}):providers[mapping.id](args));
        if(dailyAggregate)response.aggregateAfterAdjustment=timeframe;
        const raw=await applyCorporateActions(response,{mapping,asset,timeframe,adjustment,adjustmentBaseDate,from}),validated=validateBars(raw.bars);
        let bars=validated.bars.filter(b=>(from===undefined||b.time>=from)&&(to===undefined||b.time<to)).slice(-limit);if(!bars.length)throw new MarketError('EMPTY_DATA','数据源没有返回完整的 OHLC K 线');
        const warnings=[...(raw.warnings||[])];
        // Index sources often use zero as a missing-volume sentinel. Keep absence explicit.
        if(['spx','hsi','sh','dxy'].includes(asset)&&bars.every(b=>b.volume===0||b.volume===null)){bars=bars.map(b=>({...b,volume:null}));warnings.push('此指数源没有可用成交量；volume=null，未造数或使用零代替。');}
        if(bars.some(b=>b.volume===null))warnings.push('部分或全部成交量缺失（volume=null）；不应据此计算完整成交量指标。');
        if(raw.metadata?.volumeKind==null&&bars.some(b=>b.volume!==null))warnings.push('该源未说明 volume 的完整口径；保留原始值，但未确认是集中市场真实成交量。');
        if(validated.rejected)warnings.push(`剔除 ${validated.rejected} 条不完整或无效 OHLC；没有插值补线。`);
        if(bars.length<limit)warnings.push(`本次来源仅返回 ${bars.length} 根有效 K 线，少于请求的 ${limit} 根。`);
        if(mapping.proxy)warnings.push(mapping.proxyLabel);
        if((from!==undefined||to!==undefined)&&!raw.rangeRequestSupported)warnings.push('当前接口仅支持最近 limit 根，不支持 from/to 历史回补；返回 coverage 为实际覆盖区间，未补齐请求范围。');
        if(!raw.metadata?.timezone||!raw.metadata?.session)warnings.push('此源未提供完整交易时段元数据；不能默认该市场 24x7。');
        const quote=raw.quote&&Number.isFinite(raw.quote.price)&&Number.isFinite(raw.quote.time)?raw.quote:{...quoteFromBars(bars),price:toActualPrice(bars.at(-1).close,raw.metadata?.priceBasis),priceBasisId:raw.metadata?.priceBasis?.id};
        const value={ok:true,asset,timeframe,bars,quote,source:{id:mapping.id,name:raw.sourceName||mapping.name||names[mapping.id],symbol:raw.symbol||mapping.symbol,url:raw.url,instrument:raw.instrument||mapping.instrument,proxy:mapping.proxy,proxyLabel:mapping.proxyLabel||null,access:raw.access||'public',...raw.metadata,volumeKind:bars.every(b=>b.volume===null)?'none':raw.metadata?.volumeKind??null},fetchedAt:nowSeconds(),asOf:quote.time,coverage:{from:bars[0].time,to:bars.at(-1).time,count:bars.length,requested:limit,rangeRequestSupported:Boolean(raw.rangeRequestSupported)},delay:raw.delay,limits:raw.limits,warnings:[...new Set(warnings)],attempts};
        // Account changes invalidate even requests that were already in flight.
        // Their original callers still receive the source actually used, but a
        // late response cannot become the new account's cached response.
        reportSourceHealth(mapping.id);
        try{activeCapturedStore?.recordBars?.(value);}catch{}
        if(generation===cacheGeneration){cache.set(key,{savedAt:Date.now(),value});if(cache.size>256)cache.delete(cache.keys().next().value);}return value;
      }catch(error){reportSourceHealth(mapping.id,error);attempts.push({source:mapping.id,symbol:mapping.symbol,code:error.code||'SOURCE_ERROR',message:error.message});}
    }
    const error=new MarketError('ALL_SOURCES_FAILED',`所选真实行情源未返回可用数据${attempts.at(-1)?.message?'：'+attempts.at(-1).message:''}`);error.attempts=attempts;throw error;
  },limit>=100);
  pending.set(key,work);try{return structuredClone(await work);}finally{pending.delete(key);}
}
function reply(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));}
export async function handleMarketRequest(req,res,url){
  if(!['/api/market/catalog','/api/market/search','/api/market/bars','/api/embed/x-post','/api/market/logo','/api/market/quotes','/api/market/stream'].includes(url.pathname))return false;
  if(req.method!=='GET'){reply(res,405,{ok:false,error:{code:'METHOD_NOT_ALLOWED',message:'仅支持 GET'}});return true;}
  try{
    if(url.pathname==='/api/market/stream'){liveQuoteHub.handleStream(req,res,url);return true;}
    if(url.pathname==='/api/market/logo'){await handleLogoRequest(res,url.searchParams.get('symbol'));return true;}
    if(url.pathname==='/api/market/quotes'){const batch=await fetchBatchQuotes(url.searchParams.get('binance'));try{for(const q of Object.values(batch.quotes||{}))activeCapturedStore?.recordTick?.(q);}catch{}reply(res,200,batch);return true;}
    if(url.pathname==='/api/market/catalog')reply(res,200,await getMarketCatalog());
    else if(url.pathname==='/api/market/search')reply(res,200,await symbolSearch.search({query:url.searchParams.get('q')||'',source:url.searchParams.get('source')||'all',category:url.searchParams.get('category')||'all',limit:url.searchParams.get('limit')||50}));
    else if(url.pathname==='/api/embed/x-post')reply(res,200,await fetchXPost(url.searchParams.get('url')));
    else reply(res,200,await fetchMarketBars({asset:url.searchParams.get('asset'),timeframe:url.searchParams.get('timeframe')||'1h',limit:url.searchParams.get('limit')||160,source:url.searchParams.get('source')||'auto',allowProxy:url.searchParams.get('allowProxy')==='true',force:url.searchParams.get('force')==='1'||url.searchParams.get('force')==='true',from:url.searchParams.get('from')??undefined,to:url.searchParams.get('to')??undefined,adjustment:url.searchParams.get('adjustment')||'source',adjustmentBaseDate:url.searchParams.get('adjustmentBaseDate')||''}));
  }catch(error){reply(res,error.status||502,{ok:false,error:{code:error.code||'SOURCE_ERROR',message:error.message||'真实行情获取失败'},asset:url.searchParams.get('asset'),timeframe:url.searchParams.get('timeframe'),attempts:error.attempts||[]});}
  return true;
}
