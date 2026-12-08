import {fetchXPost} from '../market-data/x-embed.mjs';
import {ASSETS,catalog} from '../market-data/catalog.mjs';
import {fetchBinance} from '../market-data/binance.mjs';
import {fetchAlpaca} from '../market-data/alpaca.mjs';
import {mobileProviderKeys} from './mobile-source-settings.js';
import {fetchCoinbase} from '../market-data/coinbase.mjs';
import {fetchEastmoney} from '../market-data/eastmoney.mjs';
import {createEastmoneyRequester} from '../market-data/eastmoney-network.mjs';
import {fetchYahoo} from '../market-data/yahoo.mjs';
import {fetchTradingView} from '../market-data/tradingview.mjs';
import {applyCorporateActions,fetchSplitActions,isShareInstrument} from '../market-data/corporate-actions.mjs';
import {MarketError,finite,validateBars,quoteFromBars,nowSeconds} from '../market-data/common.mjs';
import {assetFromId} from './market-symbols.js';
import {createSymbolSearchService} from '../market-data/search-core.mjs';
import {TIMEFRAMES,normalizeTimeframe,sourceTimeframes,unsupportedTimeframeMessage} from './timeframes.js';
import {priceBasisCurrent,normalizeAdjustment,validBasisDate,toActualPrice} from './price-basis.js';

const names={binance:'Binance',yahoo:'Yahoo Finance',tradingview:'TradingView',coinbase:'Coinbase Exchange',eastmoney:'Eastmoney 东方财富',alpaca:'Alpaca IEX'};
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

/** Local market API. fetcher is a native HTTP bridge returning a Response.
 * TradingView sessions are supplied by the encrypted mobile account runtime.
 * Each instance owns bounded, non-persistent caches; dispose it on account exit.
 */
export function createMobileMarket({fetcher=globalThis.fetch.bind(globalThis),socketFactory,customSources,getTVSession=async()=>null,timeoutMs=15000}={}) {
  const cache=new Map(),pending=new Map(),barCache=new Map(),barPending=new Map(),hostQueues=new Map(),cooldowns=new Map(),preferred=new Map();
  const lifetime=new AbortController(),controllers=new Set();let cacheBytes=0,disposed=false,active=0,identityEpoch=0;
  const queue=[];
  const eastmoney=createEastmoneyRequester({fetcher:(url,options)=>fetcher(url,{...options,signal:AbortSignal.any([lifetime.signal,options.signal]),maxBytes:8000000})});
  function check(){if(disposed)throw new MarketError('MARKET_CLOSED','本地行情已关闭',409);}
  async function bounded(fn){check();if(active>=4){if(queue.length>=32)throw new MarketError('MARKET_BUSY','行情请求较多，请稍后重试',429);await new Promise((resolve,reject)=>queue.push({resolve,reject}));}check();active++;try{return await fn();}finally{active--;queue.shift()?.resolve();}}
  async function json(url,options={}) {
    check();const host=new URL(url).host,httpKey=identityEpoch+'|'+url;
    if(!['data-api.binance.vision','query1.finance.yahoo.com','symbol-search.tradingview.com','api.exchange.coinbase.com','data.alpaca.markets','searchapi.eastmoney.com'].includes(host))throw new MarketError('SOURCE_URL','不支持的本地行情地址',400);
    const old=cache.get(httpKey);if(!url.includes('events=splits')&&old&&Date.now()-old.at<(host.includes('yahoo')?60000:10000))return structuredClone(old.value);
    if((cooldowns.get(host)||0)>Date.now())throw new MarketError('RATE_LIMIT','数据源限制请求频率，请稍后重试',429);
    if(pending.has(httpKey))return structuredClone(await pending.get(httpKey));
    if(pending.size>=64)throw new MarketError('MARKET_BUSY','行情请求较多，请稍后重试',429);
    const work=(async()=>{
      // Serialize requests to each public host, with a gap to avoid refresh bursts.
      const before=hostQueues.get(host)||Promise.resolve();let release;
      const turn=new Promise(resolve=>release=resolve);hostQueues.set(host,turn);
      await before;
      const controller=new AbortController();controllers.add(controller);
      const timer=setTimeout(()=>controller.abort(),timeoutMs);
      try {
        check();if((cooldowns.get(host)||0)>Date.now())throw new MarketError('RATE_LIMIT','数据源限制请求频率，请稍后重试',429);
        // Match the desktop public-data client. Android's native HTTP bridge
        // otherwise sends its platform default rather than the WebView UA.
        const response=await fetcher(url,{method:'GET',headers:{'User-Agent':'Mozilla/5.0',Accept:'application/json',...options.headers},signal:controller.signal});
        if(response.status===429){const seconds=Number(response.headers?.get?.('retry-after'));cooldowns.set(host,Date.now()+Math.max(60000,Math.min(300000,(Number.isFinite(seconds)?seconds:60)*1000)));}
        if(!response.ok)throw new MarketError(response.status===429?'RATE_LIMIT':'UPSTREAM_HTTP',`数据源返回 HTTP ${response.status}，请稍后重试`,response.status===429?429:502);
        const raw=await response.text();if(raw.length>8_000_000)throw new MarketError('UPSTREAM_SIZE','行情响应过大');
        let value;try{value=JSON.parse(raw);}catch{throw new MarketError('UPSTREAM_FORMAT','行情源返回的内容不是有效 JSON');}
        check();const replaced=cache.get(httpKey);if(replaced)cacheBytes-=replaced.bytes;
        cache.set(httpKey,{at:Date.now(),value,bytes:raw.length});cacheBytes+=raw.length;
        while(cache.size>64||cacheBytes>8_000_000){const [key,item]=cache.entries().next().value;cache.delete(key);cacheBytes-=item.bytes;}
        return value;
      }catch(error){if(error instanceof MarketError)throw error;throw new MarketError('UPSTREAM_NETWORK','数据源连接失败或超时，请稍后重试');}
      finally {clearTimeout(timer);controllers.delete(controller);await sleep(200);release();if(hostQueues.get(host)===turn)hostQueues.delete(host);}
    })();pending.set(httpKey,work);try{return structuredClone(await work);}finally{pending.delete(httpKey);}
  }
  async function bars(params) {
    const asset=params.get('asset'),timeframe=normalizeTimeframe(params.get('timeframe')||'1h'),source=params.get('source')||'auto',limit=Number(params.get('limit')||160),adjustment=params.get('adjustment')||'source',adjustmentBaseDate=params.get('adjustmentBaseDate')||'';
    const custom=customSources?await customSources.enabled():[];
    let selected=ASSETS.find(a=>a.id===asset)||assetFromId(asset);
    if(!selected){const mapped=custom.flatMap(s=>s.mappings).find(m=>m.assetId===asset&&m.asset);if(mapped)selected={...mapped.asset,sources:[]};}

    if(!selected)throw new MarketError('INVALID_ASSET','不支持的行情品种',400);
    if(!TIMEFRAMES.includes(timeframe))throw new MarketError('INVALID_TIMEFRAME','不支持该周期',400);
    if(!Number.isInteger(limit)||limit<2||limit>1000)throw new MarketError('INVALID_LIMIT','K 线数量必须为 2–1000 的整数',400);
    if(source!=='auto'&&!Object.hasOwn(names,source)&&!custom.some(s=>s.id===source))throw new MarketError('SOURCE_UNSUPPORTED','该来源不可用，请检查来源配置',400);
    try{normalizeAdjustment(adjustment);}catch(error){throw new MarketError('INVALID_ADJUSTMENT',error.message,400);}
    if(adjustmentBaseDate&&!validBasisDate(adjustmentBaseDate))throw new MarketError('ADJUSTMENT_ANCHOR','复权基准日无效',400);
    const range={};for(const key of ['from','to'])if(params.has(key)){const value=Number(params.get(key));if(params.get(key)===''||!Number.isFinite(value)||value<0)throw new MarketError('INVALID_RANGE','时间范围必须是有效 Unix 秒',400);range[key]=value;}
    if(range.from!==undefined&&range.to!==undefined&&range.from>=range.to)throw new MarketError('INVALID_RANGE','起点必须早于终点',400);
    const dynamic=selected.sources.find(s=>s.custom),config=dynamic&&custom.find(s=>s.id===dynamic.id&&s.search?.enabled&&s.lastCheck?.search?.ok);
    if(dynamic&&!config)throw new MarketError('CUSTOM_SEARCH_DISABLED','此来源搜索已停用或未通过验证',400);
    const direct=dynamic?[{...dynamic,name:config.name,timeframes:config.timeframes}]:selected.sources;
    const mapped=custom.flatMap(s=>s.mappings.filter(m=>m.assetId===asset).map(m=>({id:s.id,name:s.name,symbol:m.symbol,custom:true,timeframes:s.timeframes})));
    const candidates=[...direct,...mapped].filter(s=>(s.custom||Object.hasOwn(names,s.id))&&(source==='auto'?!s.proxy:s.id===source));
    if(!candidates.length)throw new MarketError('SOURCE_UNSUPPORTED','本地数据源没有此精确标的，请选择其他来源或连接个人服务器',400);
    const choices=candidates.filter(s=>sourceTimeframes(s).includes(timeframe));
    if(!choices.length)throw new MarketError('SOURCE_TIMEFRAME',unsupportedTimeframeMessage(source,timeframe),400);
    if(choices[0].proxy&&params.get('allowProxy')!=='true')throw new MarketError('PROXY_CONFIRMATION_REQUIRED',`${choices[0].proxyLabel}；需要明确接受代理品种`,409);
    // Prefer HTTP providers for exact equivalent symbols. Never change instrument identity.
    const preferredKey=JSON.stringify([asset,timeframe,adjustment,adjustmentBaseDate]);
    if(source==='auto'){const last=preferred.get(preferredKey)||params.get('preferredSource');choices.sort((a,b)=>Number(b.id===last)-Number(a.id===last)||Number(a.id==='tradingview')-Number(b.id==='tradingview'));}
    const key=JSON.stringify([asset,timeframe,source,limit,adjustment,adjustmentBaseDate,range,params.get('allowProxy')]);
    const previous=barCache.get(key);if(previous&&priceBasisCurrent(previous.value.source.priceBasis)&&Date.now()-previous.at<(previous.value.source.id==='yahoo'?60000:10000))return structuredClone(previous.value);
    if(barPending.has(key))return structuredClone(await barPending.get(key));
    const work=bounded(async()=>{
      const attempts=[];
      for(const mapping of choices)try{
        const daily=['tradingview','eastmoney'].includes(mapping.id)&&['split','back'].includes(adjustment)&&isShareInstrument(mapping,{},asset)&&['3d','1w','1mo','3mo','6mo','1y'].includes(timeframe);
        const args={mapping,timeframe:daily?'1d':timeframe,limit:daily?Math.min(10000,(limit+1)*({'3d':3,'1w':7,'1mo':31,'3mo':93,'6mo':186,'1y':366}[timeframe])):limit,...range,adjustment,adjustmentBaseDate,fetcher:json,request:eastmoney,env:{APCA_API_KEY_ID:mobileProviderKeys().alpaca?.keyId||'',APCA_API_SECRET_KEY:mobileProviderKeys().alpaca?.secretKey||''},session:mapping.id==='tradingview'?await getTVSession():null,signal:lifetime.signal,...(socketFactory?{socketFactory}:{})};
        const requestEpoch=identityEpoch;
        let raw=await (mapping.custom?customSources.fetchBars(mapping.id,{asset,timeframe,limit,...range,adjustment,adjustmentBaseDate,signal:lifetime.signal}):({binance:fetchBinance,yahoo:fetchYahoo,tradingview:fetchTradingView,coinbase:fetchCoinbase,eastmoney:fetchEastmoney,alpaca:fetchAlpaca})[mapping.id](args));
        if(daily)raw.aggregateAfterAdjustment=timeframe;
        raw=await applyCorporateActions(raw,{mapping,asset,timeframe,adjustment,adjustmentBaseDate,from:range.from,eventsFetcher:(identity,options)=>fetchSplitActions(identity,{...options,fetcher:json})});
        check();if(requestEpoch!==identityEpoch)throw new MarketError('TV_ACCOUNT_CHANGED','账户已切换，请重新请求行情',409);const valid=validateBars(raw.bars);let points=valid.bars.filter(b=>(range.from===undefined||b.time>=range.from)&&(range.to===undefined||b.time<range.to)).slice(-limit);
        if(!points.length)throw new MarketError('EMPTY_DATA','数据源没有返回此范围的完整 OHLC K 线');
        if(['spx','hsi','sh','dxy'].includes(asset)&&points.every(b=>b.volume===0||b.volume===null))points=points.map(b=>({...b,volume:null}));
        const quote=raw.quote&&Number.isFinite(raw.quote.price)&&Number.isFinite(raw.quote.time)?raw.quote:{...quoteFromBars(points),price:toActualPrice(points.at(-1).close,raw.metadata?.priceBasis),priceBasisId:raw.metadata?.priceBasis?.id};
        const value={ok:true,asset,timeframe,bars:points,quote,source:{id:mapping.id,name:raw.sourceName||mapping.name||names[mapping.id],symbol:raw.symbol||mapping.symbol,url:raw.url,instrument:raw.instrument||mapping.instrument,proxy:!!mapping.proxy,proxyLabel:mapping.proxyLabel||null,access:raw.access||'public',...raw.metadata},fetchedAt:nowSeconds(),asOf:quote.time,coverage:{from:points[0].time,to:points.at(-1).time,count:points.length,requested:limit,rangeRequestSupported:!!raw.rangeRequestSupported},delay:raw.delay,limits:raw.limits,warnings:[...new Set([...(raw.warnings||[]),...(mapping.proxy?[mapping.proxyLabel]:[]),...(valid.rejected?[`已剔除 ${valid.rejected} 条无效 OHLC，未补线`]:[])])],attempts};
        if(source==='auto'){preferred.delete(preferredKey);preferred.set(preferredKey,mapping.id);if(preferred.size>128)preferred.delete(preferred.keys().next().value);}
        barCache.set(key,{at:Date.now(),value});if(barCache.size>32)barCache.delete(barCache.keys().next().value);return value;
      }catch(error){attempts.push({source:mapping.id,symbol:mapping.symbol,code:error.code||'SOURCE_ERROR',message:error.message});}
      const last=attempts.at(-1);const error=new MarketError(last?.code||'SOURCE_ERROR',last?.message||'真实行情暂不可用');error.attempts=attempts;throw error;
    });barPending.set(key,work);try{return structuredClone(await work);}finally{if(barPending.get(key)===work)barPending.delete(key);}
  }
  const searchService=createSymbolSearchService({request:json,custom:customSources});
  const search=params=>searchService.search({query:params.get('q')||'',source:params.get('source')==='auto'?'all':params.get('source')||'all',category:params.get('category')||'all',limit:Number(params.get('limit')||50)});
  async function quotes(params){
    const symbols=[...new Set((params.get('binance')||'').split(',').map(s=>s.trim().toUpperCase()).filter(s=>/^[A-Z0-9]{4,30}$/.test(s)))].slice(0,100);if(!symbols.length)return {ok:true,asOf:nowSeconds(),quotes:{}};
    const rows=await json(`https://data-api.binance.vision/api/v3/ticker/24hr?${new URLSearchParams({symbols:JSON.stringify(symbols)})}`);if(!Array.isArray(rows))throw new MarketError('QUOTE_FORMAT','报价响应无效');
    const values={};for(const row of rows){if(!symbols.includes(row.symbol)||finite(row.lastPrice)===null)continue;values[row.symbol]={price:finite(row.lastPrice),change:finite(row.priceChange),changePercent:finite(row.priceChangePercent),open:finite(row.openPrice),high:finite(row.highPrice),low:finite(row.lowPrice),prevClose:finite(row.prevClosePrice),volume:finite(row.volume),provider:'binance',symbol:row.symbol,time:finite(row.closeTime)===null?null:Math.floor(Number(row.closeTime)/1000)};}
    return {ok:true,asOf:nowSeconds(),quotes:values};
  }
  async function dispatch(path,params) {
      check();if(path==='/api/embed/x-post')return fetchXPost(params.get('url'),{fetcher,signal:lifetime.signal});if(path==='/api/market/bars')return bars(params);if(path==='/api/market/search')return search(params);if(path==='/api/market/quotes')return quotes(params);
      if(path==='/api/market/catalog'){
       const base=catalog(),custom=customSources?await customSources.enabled():[],assets=base.assets.map(a=>({...a,sources:a.sources.filter(s=>Object.hasOwn(names,s.id))}));
       for(const source of custom)for(const m of source.mappings){let a=assets.find(a=>a.id===m.assetId);if(!a&&m.asset){a={...m.asset,sources:[]};assets.push(a);}a?.sources.push({id:source.id,name:source.name,symbol:m.symbol,custom:true,timeframes:source.timeframes});}
       return {...base,assets,sources:[...base.sources.filter(s=>s.id==='auto'||Object.hasOwn(names,s.id)).map(s=>({...s,name:names[s.id]||s.name,...(s.id==='tradingview'?{note:'支持本机官方登录、二次验证和账户行情'}:{})})),...custom.map(s=>({id:s.id,name:s.name,custom:true,searchable:!!s.lastCheck?.search?.ok,timeframes:s.timeframes,url:s.baseURL+s.path}))]};
      }
      throw new MarketError('MOBILE_API_UNSUPPORTED','此行情 API 需要连接个人服务器',501);
  }
  return {
    invalidate(){identityEpoch++;preferred.clear();cache.clear();cacheBytes=0;barCache.clear();barPending.clear();},
    async verifyTV(symbol,session){if(!/^[A-Za-z0-9_.-]{1,30}:[A-Za-z0-9_.!/-]{1,64}$/.test(symbol))throw new MarketError('INVALID_SYMBOL','请输入交易所:标的',400);return fetchTradingView({mapping:{symbol},timeframe:'1m',limit:2,session,signal:session.signal,...(socketFactory?{socketFactory}:{})});},
    async request(path,params=new URLSearchParams(),{signal}={}) {
      check();if(signal?.aborted)throw new DOMException('行情请求已取消','AbortError');
      const work=dispatch(path,params);if(!signal)return work;
      // A caller may abandon one chart without aborting a request shared by another.
      let abort;const cancelled=new Promise((resolve,reject)=>{abort=()=>reject(new DOMException('行情请求已取消','AbortError'));signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();});
      try{const value=await Promise.race([work,cancelled]);if(signal.aborted)throw new DOMException('行情请求已取消','AbortError');return value;}finally{signal.removeEventListener('abort',abort);}
    },
    dispose(){disposed=true;preferred.clear();searchService.dispose();lifetime.abort();for(const controller of controllers)controller.abort();controllers.clear();cache.clear();barCache.clear();cacheBytes=0;for(const item of queue.splice(0))item.reject(new MarketError('MARKET_CLOSED','本地行情已关闭',409));},
  };
}
