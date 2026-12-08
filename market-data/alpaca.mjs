import { SOURCE_TIMEFRAMES, unsupportedTimeframeMessage } from '../prototype/timeframes.js';
import { MarketError, fetchJSON, finite, aggregateYearlyBars, validateBars } from './common.mjs';

const ALPACA_TF_MAP = {
  '1m': '1Min',
  '3m': '3Min',
  '5m': '5Min',
  '10m': '10Min',
  '15m': '15Min',
  '30m': '30Min',
  '1h': '1Hour',
  '4h': '4Hour',
  '1d': '1Day',
  '1w': '1Week',
  '1mo': '1Month',
  '3mo': '3Month',
  '6mo': '6Month',
  '1y': '1Month',
};

export function getAlpacaCredentials(env = process.env) {
  const keyId = String(env.APCA_API_KEY_ID || '').trim();
  const secretKey = String(env.APCA_API_SECRET_KEY || '').trim();
  return keyId && secretKey ? { keyId, secretKey } : null;
}

export async function fetchAlpaca({ mapping, timeframe, limit = 500, from, to, adjustment='source', env = process.env, fetcher=fetchJSON }) {
  if (!SOURCE_TIMEFRAMES.alpaca.includes(timeframe)) {
    throw new MarketError('SOURCE_TIMEFRAME', unsupportedTimeframeMessage('alpaca', timeframe), 400);
  }
  const creds = getAlpacaCredentials(env);
  if (!creds) {
    throw new MarketError('ALPACA_UNCONFIGURED', '未配置 APCA_API_KEY_ID / APCA_API_SECRET_KEY 环境变量，请切换自动来源或配置免费 Alpaca 密钥', 400);
  }
  const headers = {
    'APCA-API-KEY-ID': creds.keyId,
    'APCA-API-SECRET-KEY': creds.secretKey,
    Accept: 'application/json',
    'User-Agent': 'Mozilla/5.0',
  };
  const nowMs = to!==undefined?to*1000:Date.now();
  const lookbackDays = ['1d', '1w', '1mo', '3mo', '6mo', '1y'].includes(timeframe) ? 1825 : 30;
  const startIso = from !== undefined
    ? new Date(from * 1000).toISOString()
    : new Date(nowMs - lookbackDays * 86400000).toISOString();
  const params = new URLSearchParams({
    timeframe: ALPACA_TF_MAP[timeframe] || '1Day',
    adjustment: adjustment==='raw'?'raw':'split',
    sort: 'desc',
    feed: 'iex',
    start: startIso,
    limit: String(timeframe === '1y' ? Math.min(5000, limit * 12 + 12) : Math.min(5000, Math.max(limit, 200))),
  });
  if (to !== undefined) params.set('end', new Date((to - 1) * 1000).toISOString());

  const sym = encodeURIComponent(mapping.symbol);
  const [barsResp, snapResp] = await Promise.all([
    fetcher(`https://data.alpaca.markets/v2/stocks/${sym}/bars?${params}`, { headers }),
    to === undefined
      ? fetcher(`https://data.alpaca.markets/v2/stocks/${sym}/snapshot?feed=iex`, { headers }).catch(() => null)
      : Promise.resolve(null),
  ]);

  const rawList = Array.isArray(barsResp?.bars) ? barsResp.bars : [];
  let bars = validateBars(
    rawList.map(item => ({
      time: Math.floor(Date.parse(item.t) / 1000),
      open: item.o,
      high: item.h,
      low: item.l,
      close: item.c,
      volume: item.v,
    })),
  ).bars;
  if (timeframe === '1y') bars = aggregateYearlyBars(bars, -5);

  let quote = null;
  const trade = snapResp?.latestTrade;
  const prevDaily = snapResp?.prevDailyBar;
  let tradePrice = finite(trade?.p);
  let tradeTime = trade?.t ? Math.floor(Date.parse(trade.t) / 1000) : null;
  let basis = 'Alpaca IEX 实时成交价';

  // Optional Finnhub quote enrichment if FINNHUB_API_KEY is configured and fresher
  const fhKey = String(env.FINNHUB_API_KEY || '').trim();
  if (to === undefined && fhKey) {
    const fh = await fetcher(`https://finnhub.io/api/v1/quote?${new URLSearchParams({ symbol: mapping.symbol, token: fhKey })}`).catch(() => null);
    const fhPrice = finite(fh?.c);
    const fhTime = finite(fh?.t);
    if (fhPrice !== null && fhPrice > 0 && fhTime !== null && (tradeTime === null || fhTime >= tradeTime)) {
      tradePrice = fhPrice;
      tradeTime = Math.floor(fhTime);
      basis = 'Finnhub + Alpaca IEX 实时美股报价';
    }
  }

  if (tradePrice !== null && tradePrice > 0 && Number.isFinite(tradeTime) && tradeTime > 0) {
    const prevClose = finite(prevDaily?.c);
    const change = prevClose !== null ? tradePrice - prevClose : null;
    const changePercent = prevClose ? (change / prevClose) * 100 : null;
    quote = { provider:basis.startsWith('Finnhub')?'finnhub':'alpaca', price: tradePrice, change, changePercent, time: tradeTime, timeMeaning: 'quote', basis };
  }

  return {
    rangeRequestSupported: true,
    bars: bars.slice(-limit),
    quote,
    delay: { status: 'realtime', seconds: 0, label: `Alpaca Market Data v2 IEX · ${adjustment==='raw'?'不复权':'复权复权'}` },
    limits: { maxBars: 1000, history: '美股/ETF 免费 IEX 实时流与多年股本复权历史（200 req/min）', refreshSeconds: 5 },
    warnings: [...(quote?.provider==='finnhub'?['最新报价来自 Finnhub，历史 K 线来自 Alpaca IEX；不将跨来源报价投影为 IEX 蜡烛。']:[]),'成交量仅为 IEX 撮合量；历史价格口径以 priceBasis 声明为准。'],
    url: `https://finance.yahoo.com/quote/${sym}/`,
    instrument: `${mapping.symbol} 美股/ETF`,
    access: 'account',
    metadata: {
      assetType:'stock',nativeAdjustment:adjustment==='raw'?'raw':'split',
      timezone: 'America/New_York',
      session: '09:30-16:00',
      sessionFormat: 'hours',
      sessionDays: '1,2,3,4,5',
      volumeKind: 'real',
    },
  };
}
