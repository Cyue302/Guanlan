import {publicAsset} from '../prototype/market-symbols.js';
import {SEARCH_CATEGORIES,symbolMatchScore} from '../prototype/symbol-matching.js';
import {fetchJSON,MarketError} from './common.mjs';


import {sourceHealth,sourcePenalty} from './health.mjs';
const names={tradingview:'TradingView',binance:'Binance',yahoo:'Yahoo Finance',eastmoney:'东方财富',coinbase:'Coinbase Exchange',alpaca:'Alpaca IEX'};
const defaultAllProviders=['tradingview','binance','yahoo','eastmoney'];
const plain=value=>String(value??'').replace(/<[^>]*>/g,'').replace(/&amp;/g,'&').replace(/&quot;/g,'"').trim().slice(0,160);
const types={stock:'stock',dr:'stock',equity:'stock',index:'index',fund:'fund',etf:'fund',mutualfund:'fund',futures:'futures',future:'futures',commodity:'futures',cfd:'futures',forex:'forex',currency:'forex',crypto:'crypto',spot:'crypto',cryptocurrency:'crypto'};
function candidate(provider,symbol,row={}){
  try{
    const asset=publicAsset(provider,plain(symbol)),rawType=String(row.type||'').toLowerCase(),type=Object.hasOwn(types,rawType)?types[rawType]:'other';
    Object.assign(asset,{name:plain(row.name)||asset.symbol,exchange:plain(row.exchange)||names[provider],market:SEARCH_CATEGORIES[type],type,currency:plain(row.currency).slice(0,20)});
    if(provider==='binance')asset.baseAsset=plain(row.baseAsset);
    return {asset,provider,providerName:names[provider],primary:row.primary===true};
  }catch{return null;}
}
export function parseTradingViewSearch(body){
  if(!Array.isArray(body?.symbols))throw new MarketError('SEARCH_FORMAT','TradingView 搜索响应格式无效');
  const result=[];
  for(const family of body.symbols.slice(0,100)){
    const rows=Array.isArray(family.contracts)?family.contracts.slice(0,100).map(c=>({...family,...c,description:c.description?`${family.description||family.symbol} · ${c.description}`:family.description})):[family];
    for(const row of rows){
      const exchange=plain(row.prefix??row.source_id??row.exchange).toUpperCase();
      const item=candidate('tradingview',`${exchange}:${plain(row.symbol)}`,{name:row.description,exchange,type:row.typespecs?.includes('crypto')?'crypto':row.type,currency:row.currency_code,primary:row.is_primary_listing});if(item)result.push(item);
    }
  }
  return {results:result,upstreamMore:Number(body.symbols_remaining)>0};
}
export function parseEastmoneySearch(body){
  const table=body?.QuotationCodeTable;
  if(!table||Number(table.Status)!==0)throw new MarketError('SEARCH_FORMAT','东方财富搜索未返回成功结果');
  // A successful no-match response uses Data:null instead of an empty array.
  const rows=table.Data===null&&Number(table.TotalCount)===0?[]:table.Data;
  if(!Array.isArray(rows))throw new MarketError('SEARCH_FORMAT','东方财富搜索响应格式无效');
  return {results:rows.map(r=>candidate('eastmoney',r.QuoteID,{name:r.Name,exchange:String(r.MktNum)==='2'?'CSI':String(r.MktNum)==='1'?'SSE':'SZSE',type:r.SecurityTypeName==='指数'?'index':'stock',currency:'CNY'})).filter(Boolean),upstreamMore:false};
}
export function parseYahooSearch(body){
  if(!Array.isArray(body?.quotes))throw new MarketError('SEARCH_FORMAT','Yahoo 搜索响应格式无效');
  return {results:body.quotes.slice(0,100).filter(row=>row.isYahooFinance===true).map(row=>candidate('yahoo',row.symbol,{name:row.longname||row.shortname,exchange:row.exchDisp||row.exchange,type:row.quoteType})).filter(Boolean),upstreamMore:false};
}

export function createSymbolSearchService({request=fetchJSON,now=Date.now,custom={enabled:async()=>[]}}={}){
  const cache=new Map(),pending=new Map();let binanceIndex=null,binancePending=null,active=0,disposed=false;
  const queue=[];
  function check(){if(disposed)throw new MarketError('SEARCH_CLOSED','搜索已关闭',409);}
  async function bounded(fn){check();
    if(active>=4){if(queue.length>=24)throw new MarketError('SEARCH_BUSY','搜索请求较多，请稍后重试',429);await new Promise((resolve,reject)=>queue.push({resolve,reject}));}
    check();active++;try{return await fn();}finally{active--;queue.shift()?.resolve();}
  }
  async function binance(){
    if(binanceIndex&&now()-binanceIndex.fetchedAt<900000)return binanceIndex;
    if(binancePending)return binancePending;
    binancePending=(async()=>{
      const body=await request('https://data-api.binance.vision/api/v3/exchangeInfo?permissions=SPOT&showPermissionSets=false',{timeout:12000});
      if(!Array.isArray(body?.symbols))throw new MarketError('SEARCH_FORMAT','Binance 交易对目录格式无效');
      const results=body.symbols.filter(r=>r.status==='TRADING'&&r.isSpotTradingAllowed===true).map(r=>candidate('binance',r.symbol,{name:`${r.baseAsset} / ${r.quoteAsset}`,exchange:'Binance',type:'crypto',currency:r.quoteAsset,baseAsset:r.baseAsset})).filter(Boolean);
      check();binanceIndex={results,fetchedAt:now()};return binanceIndex;
    })();try{return await binancePending;}finally{binancePending=null;}
  }
  let coinbaseIndex=null,coinbasePending=null;
  async function coinbase(){
    if(coinbaseIndex&&now()-coinbaseIndex.fetchedAt<900000)return coinbaseIndex;
    if(coinbasePending)return coinbasePending;
    coinbasePending=(async()=>{
      const body=await request('https://api.exchange.coinbase.com/products',{timeout:10000});
      if(!Array.isArray(body))throw new MarketError('SEARCH_FORMAT','Coinbase 交易对目录格式无效');
      const results=body.filter(r=>r.status==='online'&&!r.trading_disabled).map(r=>candidate('coinbase',r.id,{name:`${r.base_currency} / ${r.quote_currency}`,exchange:'Coinbase',type:'crypto',currency:r.quote_currency,baseAsset:r.base_currency})).filter(Boolean);
      check();coinbaseIndex={results,fetchedAt:now()};return coinbaseIndex;
    })();try{return await coinbasePending;}finally{coinbasePending=null;}
  }
  async function providerSearch(provider,query){
    const key=JSON.stringify([provider,query.toLowerCase()]),saved=cache.get(key);
    if(saved&&now()-saved.fetchedAt<60000)return saved;
    if(pending.has(key))return pending.get(key);
    const work=bounded(async()=>{
      let value;
      if(provider==='tradingview'){
        const split=/^([A-Za-z0-9_]{1,24}):(.+)$/.exec(query);
        const params=new URLSearchParams({text:split?split[2]:query,exchange:split?split[1].toUpperCase():'',hl:'0',lang:'zh',search_type:'undefined',domain:'production',sort_by_country:'US'});
        value=parseTradingViewSearch(await request(`https://symbol-search.tradingview.com/symbol_search/v3/?${params}`,{timeout:8000,headers:{'User-Agent':'Mozilla/5.0',Accept:'application/json',Origin:'https://www.tradingview.com',Referer:'https://www.tradingview.com/'}}));
      }else if(provider==='eastmoney'){
        const term=query.replace(/^CSI[\s_-]*(100|200|300|500|800|1000|2000)$/i,(_,n)=>n==='300'?'沪深300':`中证${n}`);
        const body=await request(`https://searchapi.eastmoney.com/api/suggest/get?${new URLSearchParams({input:term,type:'14',token:'D43BF722C8E33BDC906FB84D85E326E8'})}`,{timeout:8000});
        value=parseEastmoneySearch(body);
      }else if(provider==='yahoo'){
        value=parseYahooSearch(await request(`https://query1.finance.yahoo.com/v1/finance/search?${new URLSearchParams({q:query,quotesCount:'50',newsCount:'0',enableFuzzyQuery:'true'})}`,{timeout:8000}));
      }else if(provider==='coinbase'){
        const index=await coinbase();value={results:index.results.filter(r=>Number.isFinite(symbolMatchScore(r.asset,query))),upstreamMore:false,fetchedAt:index.fetchedAt};
      }else if(provider==='alpaca'){
        const y=await request(`https://query1.finance.yahoo.com/v1/finance/search?${new URLSearchParams({q:query,quotesCount:'50',newsCount:'0',enableFuzzyQuery:'true'})}`,{timeout:8000});
        if(!Array.isArray(y?.quotes))throw new MarketError('SEARCH_FORMAT','Alpaca 美股搜索目录格式无效');
        const results=y.quotes.filter(r=>r.isYahooFinance===true&&['EQUITY','ETF'].includes(r.quoteType)&&/^[A-Z][A-Z0-9.]{0,11}$/.test(String(r.symbol||''))&&!/\.(SS|SZ|HK|T|L|PA|DE)$/i.test(String(r.symbol||''))).map(r=>candidate('alpaca',r.symbol,{name:r.longname||r.shortname,exchange:r.exchDisp||r.exchange||'US',type:r.quoteType,currency:'USD',primary:true})).filter(Boolean);
        value={results,upstreamMore:false};
      }else{const index=await binance();value={results:index.results.filter(r=>Number.isFinite(symbolMatchScore(r.asset,query))),upstreamMore:false,fetchedAt:index.fetchedAt};}
      const result={...value,fetchedAt:value.fetchedAt??now()};check();cache.set(key,result);if(cache.size>128)cache.delete(cache.keys().next().value);return result;
    });
    pending.set(key,work);try{return await work;}finally{pending.delete(key);}
  }
  async function search({query='',source='all',category='all',limit=50}={}){
    check();if(typeof query!=='string'||query.length>80||/[\u0000-\u001f\u007f]/.test(query))throw new MarketError('INVALID_SEARCH','搜索内容须为 1–80 个字符',400);
    query=query.normalize('NFKC').trim();limit=Number(limit);
    let configured=[],catalogError=null;
    if(source==='all'||/^custom_/.test(source))try{configured=(await custom.enabled()).filter(s=>s.search?.enabled&&s.lastCheck?.search?.ok);}catch(e){if(source!=='all')throw e;catalogError={code:'CUSTOM_STORAGE',message:'第三方来源配置无法读取；内置搜索仍可用'};}
    const sourceNames={...names,...Object.fromEntries(configured.map(s=>[s.id,s.name]))};
    if(!query||!['all',...Object.keys(sourceNames)].includes(source)||!Object.hasOwn(SEARCH_CATEGORIES,category)||!Number.isInteger(limit)||limit<1||limit>100)throw new MarketError('INVALID_SEARCH','搜索内容、来源、类别或数量无效',400);
    const providers=source==='all'?[...defaultAllProviders,...configured.map(s=>s.id)]:[source];
    const values=await Promise.all(providers.map(async provider=>{try{return {provider,state:'ok',...await (Object.hasOwn(names,provider)?providerSearch(provider,query):bounded(()=>custom.search(provider,{query})))};}catch(error){return {provider,state:'error',results:[],error:{code:error.code||'SEARCH_ERROR',message:error.message||'数据源搜索失败'}};}}));
    if(catalogError){sourceNames.custom='第三方来源';values.push({provider:'custom',state:'error',results:[],error:catalogError});}
    const results=[...new Map(values.flatMap(v=>v.results).filter(r=>category==='all'||r.asset.type===category).map(r=>[r.asset.id,r])).values()];
    const sourceOrder=new Map(values.flatMap(v=>v.results.map((r,index)=>[r.asset.id,index])));
    results.sort((a,b)=>{const sa=symbolMatchScore(a.asset,query),sb=symbolMatchScore(b.asset,query);return sourcePenalty(a.provider)-sourcePenalty(b.provider)||(Number.isFinite(sa)?sa:80)-(Number.isFinite(sb)?sb:80)||((/^(BINANCE|NASDAQ|NYSE|AMEX|SSE|SZSE|HKEX)$/i.test(b.asset.exchange)?1:0)-(/^(BINANCE|NASDAQ|NYSE|AMEX|SSE|SZSE|HKEX)$/i.test(a.asset.exchange)?1:0))||Number(b.primary)-Number(a.primary)||sourceOrder.get(a.asset.id)-sourceOrder.get(b.asset.id);});
    return {ok:true,query,results:results.slice(0,limit).map(r=>({...r,availability:sourceHealth(r.provider)})),limited:results.length>limit||values.some(v=>v.upstreamMore),partial:values.some(v=>v.state==='error'),sources:values.map(v=>({id:v.provider,name:sourceNames[v.provider],state:v.state,availability:sourceHealth(v.provider),count:v.results.length,...(v.error?{error:v.error}:{fetchedAt:Math.floor(v.fetchedAt/1000)})}))};
  }
  return {search,dispose(){disposed=true;cache.clear();pending.clear();binanceIndex=null;coinbaseIndex=null;for(const item of queue.splice(0))item.reject(new MarketError('SEARCH_CLOSED','搜索已关闭',409));}};
}

