import {SOURCE_TIMEFRAMES,TIMEFRAME_SECONDS,unsupportedTimeframeMessage} from '../prototype/timeframes.js';
import { MarketError, fetchJSON, finite, aggregateFourHours, aggregateYearlyBars, validateBars } from './common.mjs';
export async function fetchYahoo({ mapping, timeframe, limit=1000, from, to, adjustment='source', fetcher=fetchJSON }) {
  if(!SOURCE_TIMEFRAMES.yahoo.includes(timeframe))throw new MarketError('SOURCE_TIMEFRAME',unsupportedTimeframeMessage('yahoo',timeframe),400);
  const aggregateAfterAdjustment=adjustment==='raw'&&['1w','1mo','3mo','6mo','1y'].includes(timeframe)?timeframe:null;
  const interval =aggregateAfterAdjustment?'1d': {'1m':'1m','5m':'5m','15m':'15m','30m':'30m','1h':'60m','4h':'60m','1d':'1d','1w':'1wk','1mo':'1mo','3mo':'3mo','1y':'1mo'}[timeframe];
  const range = {'1m':'5d','5m':'1mo','15m':'1mo','30m':'1mo','1h':'3mo','4h':'6mo','1d':'5y','1w':'10y','1mo':'max','3mo':'max','1y':'max'}[timeframe];
  const result = await fetcher(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(mapping.symbol)}?${new URLSearchParams({interval,...(from!==undefined||to!==undefined?{period1:String(Math.floor(from??Math.max(0,to-limit*TIMEFRAME_SECONDS[timeframe]*4))),period2:String(Math.floor(to??Date.now()/1000))}:{range}),includePrePost:'false'})}`);
  const data=result.chart?.result?.[0];
  if (!data) throw new Error(result.chart?.error?.description || 'Yahoo 没有返回该标的数据');
  const meta=data.meta||{}, q=data.indicators?.quote?.[0]||{};
  let bars=(data.timestamp||[]).map((time,i)=>({time,open:q.open?.[i],high:q.high?.[i],low:q.low?.[i],close:q.close?.[i],volume:q.volume?.[i]}));
  // Some index endpoints return only a quote-day candle even for a multi-year
  // history request. Do not accept this as a usable initial history and stop
  // automatic provider fallback. New listings and bounded history remain valid.
  if(from===undefined&&to===undefined&&limit>1){
    const valid=validateBars(bars).bars,firstTrade=finite(meta.firstTradeDate);
    if(valid.length===1&&firstTrade!==null&&valid[0].time-firstTrade>Math.max(30*86400,2*TIMEFRAME_SECONDS[timeframe])){
      throw new MarketError('HISTORY_UNAVAILABLE','Yahoo 仅返回当前报价日 K 线，未提供此品种的历史行情；请选择其他数据源');
    }
  }
  const warnings=['Yahoo 免费行情可能存在交易所延迟；当前响应未提供可独立确认的实时授权。', '采用 Yahoo 的复权调整 OHLC；未采用含现金分红的 adjusted close，未补齐缺失交易时段。'];
  if (timeframe==='4h') {const valid=validateBars(bars);bars=aggregateFourHours(valid.bars);warnings.push('4 小时柱由真实 1 小时柱按 UTC 4 小时桶聚合；以桶中首条真实时间为柱时间，交易时段与供应商原生 4 小时柱可能不同。');if(valid.rejected)warnings.push(`聚合前剔除 ${valid.rejected} 条不完整 OHLC。`);}
  if(timeframe==='1y'&&!aggregateAfterAdjustment){bars=aggregateYearlyBars(validateBars(bars).bars);warnings.push('年线由实际月线按 UTC 自然年聚合；首尾年份可能不完整。');}
  const seconds=finite(meta.exchangeDataDelayedBy);
  const quote=yahooQuote(meta);
  // Meta usually omits exchange delay. Do not infer real-time from a fresh timestamp.
  return { rangeRequestSupported:true,aggregateAfterAdjustment,bars, quote, delay:{status:seconds===0?'realtime':seconds>0?'delayed':'unknown',seconds:seconds===null?null:seconds*60,label:seconds===0?'Yahoo 源声明实时 · 轮询':seconds>0?`Yahoo 源声明延迟 ${seconds} 分钟`:'Yahoo · 交易所延迟未确认'},
    limits:{maxBars:1000,history:timeframe==='1m'?'近 5 天；Yahoo 1 分钟历史窗口很短':timeframe.endsWith('m')?'近 1 个月；Yahoo 分钟级历史有窗口限制':timeframe==='1h'?'近 3 个月':timeframe==='4h'?'近 6 个月（由小时聚合）':timeframe==='1d'?'近 5 年':'近 10 年',refreshSeconds:60},
    warnings, url:`https://finance.yahoo.com/quote/${encodeURIComponent(mapping.symbol)}/`, instrument:meta.longName||meta.shortName||mapping.instrument,
    metadata:{assetType:meta.instrumentType,nativeAdjustment:'split',timezone:meta.exchangeTimezoneName||null,session:null,sessionDays:null,sessionFormat:'unknown',volumeKind:meta.instrumentType==='CRYPTOCURRENCY'||meta.instrumentType==='FUTURE'?'real':null,currentTradingPeriod:meta.currentTradingPeriod?.regular||null},
  };
}

// chartPreviousClose is the start of the requested chart range, not necessarily
// yesterday's close. Never use it as a quote change baseline.
export function yahooQuote(meta) {
  const price=finite(meta.regularMarketPrice),time=finite(meta.regularMarketTime);
  if(price===null||time===null)return null;
  const sameFullDay=finite(meta.fulldayPrice)===price;
  let change=finite(meta.regularMarketChange)??(sameFullDay?finite(meta.fulldayChange):null);
  let changePercent=finite(meta.regularMarketChangePercent)??(sameFullDay?finite(meta.fulldayChangePercent):null);
  let basis='Yahoo 报价返回的涨跌';
  const previous=finite(meta.previousClose);
  if(change===null&&changePercent===null&&previous!==null&&previous>0){
    change=price-previous;changePercent=change/previous*100;basis='Yahoo previousClose';
  }else if(change===null&&changePercent!==null&&changePercent>-100){
    change=price-price/(1+changePercent/100);
  }else if(changePercent===null&&change!==null&&price-change>0){
    changePercent=change/(price-change)*100;
  }
  if(change===null&&changePercent===null)basis='Yahoo 未提供可靠的涨跌或前收盘价';
  return {price,change,changePercent,time,timeMeaning:'quote',basis};
}
