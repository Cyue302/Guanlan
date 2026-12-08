import {createHash} from 'node:crypto';
import {fetchJSON,MarketError} from './common.mjs';
import {normalizeSplitEvents,marketDate,adjustSplitBars,normalizeAdjustment,splitFactor,eventTime,validBasisDate,toActualPrice} from '../prototype/price-basis.js';

const cache=new Map(),pending=new Map();
export const actionRevision=(events,timezone='UTC')=>createHash('sha256').update(JSON.stringify([timezone,events.map(e=>[e.date,e.numerator,e.denominator])])).digest('hex').slice(0,24);
export function actionIdentity(provider,symbol){
  if(provider==='yahoo')return {symbol};
  if(provider==='alpaca')return {symbol,region:'US'};
  if(provider==='eastmoney'){const m=/^([01])\.(\d{6})$/.exec(symbol);return m?{symbol:`${m[2]}.${m[1]==='1'?'SS':'SZ'}`,region:m[1]==='1'?'SHH':'SHZ'}:null;}
  if(provider==='tradingview'){
    const [exchange,ticker]=symbol.split(':');
    if(['NASDAQ','NYSE','AMEX','NYSEARCA','BATS','CBOE'].includes(exchange))return {symbol:ticker.replaceAll('.','-'),region:'US'};
    if(['SSE','SZSE'].includes(exchange))return {symbol:`${ticker}.${exchange==='SSE'?'SS':'SZ'}`,region:exchange==='SSE'?'SHH':'SHZ'};
    if(exchange==='HKEX'&&/^\d+$/.test(ticker))return {symbol:`${ticker.padStart(4,'0')}.HK`,region:'HKG'};
  }
  return null;
}
export function parseYahooActions(data,identity,now=Date.now()/1000){
  const m=data?.meta;
  if(!m||String(m.symbol).toUpperCase()!==identity.symbol.toUpperCase()||!['EQUITY','ETF'].includes(m.instrumentType))throw new MarketError('ACTION_IDENTITY','复权事件没有对应到同一证券，未复权');
  if(identity.region==='US'&&!['NMS','NGM','NCM','NYQ','ASE','PCX','BTS','BATS','NYS','NASDAQ','NYSE'].includes(m.exchangeName)||identity.region&&identity.region!=='US'&&m.exchangeName!==identity.region)throw new MarketError('ACTION_EXCHANGE','复权事件的交易所不匹配，未复权');
  const timezone=m.exchangeTimezoneName;if(!timezone)throw new MarketError('ACTION_TIMEZONE','复权事件没有交易所时区');
  // range=max is required. A windowed event list is not a corporate-action revision.
  const first=data.timestamp?.[0];
  if(!Number.isFinite(first))throw new MarketError('ACTION_COVERAGE','复权事件来源没有历史覆盖范围，未拼接');
  const url=`https://finance.yahoo.com/quote/${encodeURIComponent(identity.symbol)}/history/`;
  const events=normalizeSplitEvents(Object.values(data.events?.splits||{}).map(e=>({date:marketDate(e.date,timezone),time:e.date,numerator:e.numerator,denominator:e.denominator,source:'Yahoo',url})));
  const checkedDate=marketDate(now,timezone);
  return {events:events.filter(e=>e.date<=checkedDate),upcoming:events.filter(e=>e.date>checkedDate),timezone,checkedDate,checkedAt:now,provider:'yahoo',symbol:m.symbol,url,complete:true,coverageFrom:first,anchorDate:marketDate(m.firstTradeDate||first,timezone)};
}
export async function fetchSplitActions(identity,{fetcher=fetchJSON,now=Date.now()/1000}={}){
  if(!identity)throw new MarketError('ACTION_UNSUPPORTED','该证券暂没有已核验的复权事件来源；可选择数据源原口径或不复权');
  const key=JSON.stringify(identity),old=cache.get(key);
  if(old&&now-old.checkedAt<60&&old.checkedDate===marketDate(now,old.timezone))return old;
  if(pending.has(key))return pending.get(key);
  const job=(async()=>{const r=await fetcher(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(identity.symbol)}?range=max&interval=1mo&events=splits`);const value=parseYahooActions(r.chart?.result?.[0],identity,now);cache.set(key,value);if(cache.size>128)cache.delete(cache.keys().next().value);return value;})().finally(()=>pending.delete(key));
  pending.set(key,job);return job;
}
export function isShareInstrument(mapping,raw,asset){
  if(['spx','gold','btc','hsi','sh','oil','dxy','eth'].includes(asset)||['binance','coinbase'].includes(mapping.id))return false;
  const type=raw.metadata?.assetType;
  if(type)return ['stock','dr','fund','etf','EQUITY','ETF','structured'].includes(type);
  if(mapping.id==='alpaca')return true;
  if(mapping.id==='eastmoney')return !/^(1\.000|0\.399|2\.)/.test(mapping.symbol);
  return Boolean(actionIdentity(mapping.id,mapping.symbol));
}
export async function applyCorporateActions(raw,{mapping,asset,timeframe,adjustment='source',adjustmentBaseDate='',from,now=Date.now()/1000,eventsFetcher=fetchSplitActions}={}){
  normalizeAdjustment(adjustment);
  if(mapping.custom)return applyCustomBasis(raw,{mapping,adjustment,adjustmentBaseDate,now});
  const share=isShareInstrument(mapping,raw,asset);
  let actions=null,error=null;
  if(share)try{actions=await eventsFetcher(actionIdentity(mapping.id,mapping.symbol),{now});}catch(e){error=e;}
  const native=raw.metadata?.nativeAdjustment||({eastmoney:'raw',alpaca:'split',yahoo:'split',tradingview:'raw'})[mapping.id]||'unknown';
  const mode=share?(adjustment==='source'?native:adjustment):'not_applicable';
  if(share&&['split','back'].includes(mode)&&!actions){
    const provider=({tradingview:'TradingView',eastmoney:'东方财富',alpaca:'Alpaca',yahoo:'Yahoo Finance'})[mapping.id]||mapping.id;
    throw new MarketError(error?.code||'ACTION_UNAVAILABLE',`${provider} 行情已返回，但复权事件未能核验（Yahoo Finance）：${error?.message||'事件不可用'}。未切换行情数据源或复权口径；可稍后重试，或手动选择数据源原口径。`,error?.status||502);
  }
  let bars=raw.bars;
  if(share&&actions&&bars[0]?.time<actions.coverageFrom-40*86400&&mode!==native)throw new MarketError('ACTION_COVERAGE','请求早于事件源的可靠覆盖范围，未转换价格');
  const anchorDate=mode==='back'?(adjustmentBaseDate||actions?.anchorDate):null;
  if(mode==='back'&&(!validBasisDate(anchorDate)||anchorDate>marketDate(now,actions.timezone)||anchorDate<actions.anchorDate))throw new MarketError('ADJUSTMENT_ANCHOR','后复权基准日须在数据源起始交易日与当前日期之间');
  const quoteScale=mode==='back'?1/splitFactor(eventTime({date:anchorDate},actions.timezone),actions.events,actions.timezone,now):1;
  if(share&&mode!==native){
    if(!actions)throw error||new MarketError('ACTION_UNAVAILABLE','无法转换复权口径');
    if(!['raw','split'].includes(native))throw new MarketError('ADJUSTMENT_UNSUPPORTED','来源没有声明原始复权口径');
    if((native==='raw'||mode==='raw')&&['3d','1w','1mo','3mo','6mo','1y'].includes(timeframe)&&!raw.aggregateAfterAdjustment)throw new MarketError('ADJUSTMENT_AGGREGATE','此来源必须先复权日线再聚合长周期，不能直接缩放整根跨事件 K 线');
    if(native==='raw'||mode==='raw')bars=adjustSplitBars(bars,actions.events,{timezone:actions.timezone,inverse:mode==='raw',asOf:now});
    if(mode==='back')bars=bars.map(b=>({...b,open:b.open*quoteScale,high:b.high*quoteScale,low:b.low*quoteScale,close:b.close*quoteScale,volume:Number.isFinite(b.volume)?b.volume/quoteScale:b.volume}));
  }
  if(raw.aggregateAfterAdjustment){
    bars=aggregateAdjustedDays(bars,raw.aggregateAfterAdjustment,actions?.timezone||raw.metadata?.timezone||'UTC');
    // A limited daily window may start partway through a month/year. Do not
    // publish that partial first bucket: a later backfill would otherwise add
    // another candle in the same period. Explicit analysis ranges may be partial.
    if(from===undefined&&bars.length>1&&marketDate(bars[0].time,actions?.timezone||'UTC')!==actions?.anchorDate)bars=bars.slice(1);
  }
  const timezone=actions?.timezone||raw.metadata?.timezone||'UTC';
  const events=actions?.events||[],revision=share?(actions?actionRevision(events,timezone):`unverified-${marketDate(now,timezone)}`):'none';
  const basis={mode,revision,anchorDate,quoteScale,verified:!share||Boolean(actions),events,timezone,checkedAt:now,checkedDate:marketDate(now,timezone),eventSource:actions?{provider:actions.provider,symbol:actions.symbol,url:actions.url,complete:true,coverageFrom:actions.coverageFrom}:null};
  basis.id=`${mode}-${revision}${anchorDate?'@'+anchorDate:''}`;
  const warnings=[...(raw.warnings||[])];
  if(raw.aggregateAfterAdjustment)warnings.push(`${raw.aggregateAfterAdjustment} 先调整日线 OHLCV 再按交易所日历聚合，以桶内第一条真实观察作为时间；边界桶可能不完整${raw.aggregateAfterAdjustment==='3d'?'，3D 按固定三个自然日分桶':''}。`);
  if(error)warnings.push(`复权事件未核验：${error.message}；日涨跌与告警暂停计算，不将旧缓存与新口径拼接。`);
  if(mode==='raw')warnings.push('不复权：复权生效日保留名义价格跳变；技术指标也按不复权价格计算。');
  if(mode==='back')warnings.push(`后复权固定基准日 ${anchorDate}；图表价格为复权价，顶部报价和告警均为实际价格；不含现金分红、配股或分拆。`);
  if(mode==='split')warnings.push('前复权（仅股本调整）：历史 OHLC 按当前股份口径调整，成交量反向调整；不含现金分红、配股或分拆。');
  const quote=raw.quote?{...raw.quote,priceBasisId:basis.id}:null;
  return {...raw,bars,quote,warnings,metadata:{...raw.metadata,priceBasis:basis}};
}
function applyCustomBasis(raw,{mapping,adjustment,adjustmentBaseDate,now}){
  const declared=raw.metadata?.priceBasis;
  if(!declared){if(adjustment!=='source')throw new MarketError('ADJUSTMENT_UNSUPPORTED','第三方接口未声明复权方式及完整复权事件，请使用数据源原口径或补充接口');return {...raw,metadata:{...raw.metadata,priceBasis:{mode:'unknown',id:'unknown',verified:false,events:[],timezone:raw.metadata?.timezone||'UTC',checkedDate:marketDate(now,raw.metadata?.timezone||'UTC')}}};}
  if(!['raw','split','back','not_applicable'].includes(declared.mode)||declared.complete!==true||!declared.timezone)throw new MarketError('ACTION_SCHEMA','第三方 priceBasis 需要 mode、timezone、complete=true 和完整 events');
  const events=normalizeSplitEvents(declared.events),checkedDate=marketDate(now,declared.timezone);
  if(events.some(e=>e.date>checkedDate)||declared.checkedDate!==checkedDate)throw new MarketError('ACTION_STALE','第三方事件版本尚未核验到当前交易所日期');
  const mode=declared.mode;
  if(mode==='back'&&(!validBasisDate(declared.anchorDate)||declared.anchorDate>checkedDate||!Number.isFinite(declared.quoteScale)||declared.quoteScale<=0||adjustmentBaseDate&&declared.anchorDate!==adjustmentBaseDate))throw new MarketError('ADJUSTMENT_ANCHOR','第三方后复权必须声明固定 anchorDate 和实际报价换算 quoteScale');
  if(mode==='back'){const expected=1/splitFactor(eventTime({date:declared.anchorDate},declared.timezone),events,declared.timezone,now);if(Math.abs(declared.quoteScale/expected-1)>1e-8)throw new MarketError('ADJUSTMENT_SCALE','第三方后复权换算与基准日、完整事件比例不一致');}
  if(adjustment!=='source'&&mode!=='not_applicable'&&adjustment!==mode)throw new MarketError('ADJUSTMENT_UNSUPPORTED','第三方接口返回的复权方式与请求不符');
  const revision=`${actionRevision(events,declared.timezone)}-c${raw.metadata.customRevision??0}`,basis={mode,events,timezone:declared.timezone,checkedDate,anchorDate:mode==='back'?declared.anchorDate:null,quoteScale:mode==='back'?declared.quoteScale:1,verified:true,revision,id:`${mode}-${revision}${mode==='back'?'@'+declared.anchorDate:''}`,checkedAt:now,eventSource:{provider:mapping.id,symbol:mapping.symbol,complete:true}};
  if(mode==='not_applicable'&&events.length)throw new MarketError('ACTION_SCHEMA','不适用复权的品种不能同时声明复权事件');
  return {...raw,quote:raw.quote?{...raw.quote,price:raw.quote.timeMeaning==='bar_open'?toActualPrice(raw.quote.price,basis):raw.quote.price,priceBasisId:basis.id}:null,metadata:{...raw.metadata,priceBasis:basis}};
}
export function aggregateAdjustedDays(bars,timeframe,timezone){
  const months=({'1mo':1,'3mo':3,'6mo':6,'1y':12})[timeframe],groups=new Map();
  for(const b of bars){const date=marketDate(b.time,timezone),[y,m,d]=date.split('-').map(Number),mid=Date.UTC(y,m-1,d);const key=timeframe==='3d'?String(Math.floor(mid/(3*86400000))):months?`${y}-${Math.floor((m-1)/months)}`:String(mid-((new Date(mid).getUTCDay()+6)%7)*86400000);
    const g=groups.get(key);if(!g)groups.set(key,{...b});else{g.high=Math.max(g.high,b.high);g.low=Math.min(g.low,b.low);g.close=b.close;g.volume=Number.isFinite(g.volume)&&Number.isFinite(b.volume)?g.volume+b.volume:null;}}
  return [...groups.values()];
}
