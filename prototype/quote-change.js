import {samePriceBasis,previousCloseOnQuoteBasis,safeQuoteForBasis,marketDate} from './price-basis.js';
/** Keep the price, absolute change and percentage on one declared basis. */
export function quoteChange(quote, source, daily, mode = 'source') {
  if(source?.priceBasis&&!safeQuoteForBasis(quote,source.priceBasis))return {change:null,percent:null,basis:'复权事件尚未核验到报价日期，等待刷新'};
  const splitDay=Number.isFinite(quote?.time)&&source?.priceBasis?.events?.some(e=>e.date===marketDate(quote.time,source.priceBasis.timezone));
  if (mode !== 'day'&&!splitDay) return {
    change: Number.isFinite(quote?.change) ? quote.change : null,
    percent: Number.isFinite(quote?.changePercent) ? quote.changePercent : null,
    basis: quote?.basis || '数据源返回的涨跌；各来源统计口径可能不同',
  };
  const unavailable = {change: null, percent: null, basis: 'K 线基准：缺少同来源、同品种且与报价对应的日线，暂不计算涨跌'};
  if (!source?.id || !source?.symbol || source.id !== daily?.source?.id || source.symbol !== daily?.source?.symbol || !samePriceBasis(source.priceBasis,daily?.source?.priceBasis) || quote?.provider && quote.provider !== source.id) return unavailable;
  const bars = daily?.bars, last = bars?.at(-1), previous = bars?.at(-2);
  if (!last || !previous || !Number.isFinite(previous.close) || previous.close === 0 || !Number.isFinite(quote?.price) || !Number.isFinite(quote?.time)) return unavailable;
  // Do not silently use the day before yesterday when a fresh quote arrives
  // before the new daily candle. Keep the quote visible while daily data refreshes.
  if (quote.time < last.time || quote.time >= last.time + 86400) return unavailable;
  const reference=previousCloseOnQuoteBasis(previous,quote,source?.priceBasis);
  if(!Number.isFinite(reference)||reference===0)return unavailable;
  const change = quote.price - reference;
  return {change, percent: change / reference * 100, reference, referenceTime: previous.time, basis: splitDay?'复权当日：同来源前一交易日收盘价已换算到当日股份口径':'K 线基准：同来源的前一交易日日 K 线收盘价'};
}
