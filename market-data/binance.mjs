import {SOURCE_TIMEFRAMES,unsupportedTimeframeMessage} from '../prototype/timeframes.js';
import { MarketError, fetchJSON, finite, aggregateYearlyBars, validateBars } from './common.mjs';
export async function fetchBinance({ mapping, timeframe, limit, from, to, fetcher=fetchJSON }) {
  if(!SOURCE_TIMEFRAMES.binance.includes(timeframe))throw new MarketError('SOURCE_TIMEFRAME',unsupportedTimeframeMessage('binance',timeframe),400);
  const base = 'https://data-api.binance.vision/api/v3/';
  const [rows, ticker] = await Promise.all([
    fetcher(`${base}klines?${new URLSearchParams({symbol:mapping.symbol,interval:['1mo','1y'].includes(timeframe)?'1M':timeframe,limit:String(timeframe==='1y'?Math.min(1000,limit*12+11):limit),...(from!==undefined?{startTime:String(Math.floor(from*1000))}:{}),...(to!==undefined?{endTime:String(Math.floor(to*1000)-1)}:{})})}`),
    fetcher(`${base}ticker/24hr?${new URLSearchParams({symbol:mapping.symbol})}`),
  ]);
  if (!Array.isArray(rows)) throw new Error('Binance K 线响应无效');
  const monthly=rows.map(r => ({time:r[0]/1000,open:r[1],high:r[2],low:r[3],close:r[4],volume:r[5]}));
  return {rangeRequestSupported:true,bars:timeframe==='1y'?aggregateYearlyBars(validateBars(monthly).bars):monthly,
    quote: { price:finite(ticker.lastPrice), change:finite(ticker.priceChange), changePercent:finite(ticker.priceChangePercent),time:Math.floor(finite(ticker.closeTime)/1000),timeMeaning:'quote',basis:'Binance 24 小时滚动统计（不是日线涨跌幅）' },
    delay:{status:'realtime',seconds:0,label:'Binance 官方现货市场数据 · 轮询'},
    limits:{maxBars:1000,history:'单次最多 1000 根；接口权重与速率受 Binance 限制',refreshSeconds:10},
    warnings:[...(timeframe==='1y'?['年线由实际月线按 UTC 自然年聚合；首尾年份可能不完整。']:[]),'报价币种以交易对为准；涨跌幅为 24 小时滚动统计，不是交易日涨跌幅。'],
    url:`https://www.binance.com/en/trade/${mapping.symbol.replace('USDT','_USDT')}?type=spot`,
    metadata:{timezone:'Etc/UTC',session:'24x7',sessionFormat:'hours',sessionDays:'1,2,3,4,5,6,7',volumeKind:'real'},
  };
}
