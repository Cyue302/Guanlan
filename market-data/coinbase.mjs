import { SOURCE_TIMEFRAMES, unsupportedTimeframeMessage } from '../prototype/timeframes.js';
import { MarketError, fetchJSON, finite, aggregateFourHours, validateBars } from './common.mjs';

function aggregateBuckets(bars, stepSec, offset=0) {
  const groups = new Map();
  for (const b of bars) {
    const key = Math.floor((b.time-offset) / stepSec) * stepSec+offset;
    let g = groups.get(key);
    if (!g) {
      g = { ...b, time: key };
      groups.set(key, g);
    } else {
      g.high = Math.max(g.high, b.high);
      g.low = Math.min(g.low, b.low);
      g.close = b.close;
      g.volume = g.volume === null || b.volume === null ? null : g.volume + b.volume;
    }
  }
  return [...groups.values()];
}

export async function fetchCoinbase({ mapping, timeframe, limit = 300, from, to, fetcher=fetchJSON }) {
  if (!SOURCE_TIMEFRAMES.coinbase.includes(timeframe)) {
    throw new MarketError('SOURCE_TIMEFRAME', unsupportedTimeframeMessage('coinbase', timeframe), 400);
  }
  const gran = { '1m': 60, '5m': 300, '15m': 900, '30m': 900, '1h': 3600, '4h': 3600, '1d': 86400, '1w': 86400 }[timeframe];
  const base = `https://api.exchange.coinbase.com/products/${encodeURIComponent(mapping.symbol)}`;
  const candleParams = new URLSearchParams({ granularity: String(gran) });
  // Coinbase accepts at most 300 base candles. Backfill callers often supply only to.
  const end=to??Math.floor(Date.now()/1000),start=Math.max(from??0,end-gran*300);
  candleParams.set('start',new Date(start*1000).toISOString());
  candleParams.set('end',new Date((end-1)*1000).toISOString());
  const [rows, ticker] = await Promise.all([
    fetcher(`${base}/candles?${candleParams}`),
    fetcher(`${base}/ticker`).catch(() => null),
  ]);
  if (!Array.isArray(rows)) throw new MarketError('UPSTREAM_FORMAT', 'Coinbase K 线响应无效');
  // Coinbase returns [time, low, high, open, close, volume] descending
  let bars = validateBars(
    rows.map(r => ({ time: r[0], low: r[1], high: r[2], open: r[3], close: r[4], volume: r[5] })),
  ).bars;
  const warnings = [];
  if (timeframe === '30m') {
    bars = aggregateBuckets(bars, 1800);
    warnings.push('30 分钟柱由 Coinbase 真实 15 分钟柱按 UTC 半小时桶聚合。');
  } else if (timeframe === '4h') {
    bars = aggregateFourHours(bars);
    warnings.push('4 小时柱由 Coinbase 真实 1 小时柱按 UTC 4 小时桶聚合。');
  } else if (timeframe === '1w') {
    bars = aggregateBuckets(bars, 604800, 4*86400);
    warnings.push('周线由 Coinbase 真实日线按 UTC 周一聚合；首尾周可能不完整。');
  }
  const price = finite(ticker?.price);
  const tTime = ticker?.time ? Math.floor(Date.parse(ticker.time) / 1000) : null;
  const quote = price !== null && Number.isFinite(tTime) && tTime > 0
    ? { price, change: null, changePercent: null, time: tTime, timeMeaning: 'quote', basis: 'Coinbase Exchange 实时现货成交价' }
    : null;
  return {
    rangeRequestSupported: true,
    bars: bars.slice(-limit),
    quote,
    delay: { status: 'realtime', seconds: 0, label: 'Coinbase Exchange 官方公开现货 · 实时' },
    limits: { maxBars: 300, history: '单次最多返回 300 根基础粒度 K 线；无需密钥；可达性依网络而定', refreshSeconds: 5 },
    warnings,
    url: `https://www.coinbase.com/advanced-trade/spot/${encodeURIComponent(mapping.symbol)}`,
    instrument: `${mapping.symbol} 现货`,
    metadata: { timezone: 'Etc/UTC', session: '24x7', sessionFormat: 'hours', sessionDays: '1,2,3,4,5,6,7', volumeKind: 'real' },
  };
}
