import {TIMEFRAMES,SOURCE_TIMEFRAMES} from '../prototype/timeframes.js';
export {TIMEFRAMES} from '../prototype/timeframes.js';
export const SOURCES = ['auto', 'tradingview', 'binance', 'coinbase', 'alpaca', 'yahoo', 'eastmoney'];
const tv = (symbol, instrument, extra = {}) => ({ id: 'tradingview', symbol, instrument, proxy: false, timeframes: SOURCE_TIMEFRAMES.tradingview, ...extra });
const yh = (symbol, instrument, extra = {}) => ({ id: 'yahoo', symbol, instrument, proxy: false, timeframes: SOURCE_TIMEFRAMES.yahoo, ...extra });
const bn = symbol => ({ id: 'binance', symbol, instrument: '现货 · USDT 报价', proxy: false, timeframes: SOURCE_TIMEFRAMES.binance });
const cb = (symbol, extra = {}) => ({ id: 'coinbase', symbol, instrument: 'Coinbase 现货 · USD 报价', proxy: false, timeframes: SOURCE_TIMEFRAMES.coinbase, ...extra });
export const ASSETS = [
  { id: 'spx', name: '标普 500 指数', symbol: 'SPX', currency: 'USD', sources: [tv('SP:SPX', 'S&P 500 现金指数'), yh('^GSPC', 'S&P 500 现金指数')] },
  { id: 'gold', name: '现货黄金', symbol: 'XAUUSD', currency: 'USD', sources: [tv('OANDA:XAUUSD', 'OANDA 黄金/美元报价（非集中交易所现货成交量）'), yh('GC=F', 'COMEX 黄金近月期货', { proxy: true, proxyLabel: '期货代理品种：不是 XAUUSD 现货黄金' })] },
  { id: 'btc', name: '比特币', symbol: 'BTCUSDT', currency: 'USDT', sources: [bn('BTCUSDT'), tv('BINANCE:BTCUSDT', 'Binance BTC/USDT 现货'), cb('BTC-USD', { proxy: true, proxyLabel: 'Coinbase USD 现货，非 Binance BTC/USDT' }), yh('BTC-USD', 'BTC/USD 综合报价', { proxy: true, proxyLabel: 'USD 综合报价，非 Binance BTC/USDT' })] },
  { id: 'hsi', name: '恒生指数', symbol: 'HSI', currency: 'HKD', sources: [tv('HSI:HSI', '恒生现金指数'), yh('^HSI', '恒生现金指数')] },
  { id: 'sh', name: '沪深 300', symbol: '000300', currency: 'CNY', sources: [{id:'eastmoney',symbol:'1.000300',instrument:'沪深 300 现金指数',proxy:false,timeframes:SOURCE_TIMEFRAMES.eastmoney},tv('SSE:000300', '沪深 300 现金指数'), yh('000300.SS', '沪深 300 现金指数')] },
  { id: 'oil', name: 'WTI 原油连续期货', symbol: 'CL1!', currency: 'USD', sources: [tv('NYMEX:CL1!', 'NYMEX WTI 连续期货（存在换月）'), yh('CL=F', 'NYMEX WTI 近月期货', { proxy: true, proxyLabel: '近月合约代理：与连续期货拼接方式可能不同' })] },
  { id: 'dxy', name: '美元指数', symbol: 'DXY', currency: 'USD', sources: [tv('TVC:DXY', '美元指数'), yh('DX-Y.NYB', 'ICE 美元指数')] },
  { id: 'eth', name: '以太坊', symbol: 'ETHUSDT', currency: 'USDT', sources: [bn('ETHUSDT'), tv('BINANCE:ETHUSDT', 'Binance ETH/USDT 现货'), cb('ETH-USD', { proxy: true, proxyLabel: 'Coinbase USD 现货，非 Binance ETH/USDT' }), yh('ETH-USD', 'ETH/USD 综合报价', { proxy: true, proxyLabel: 'USD 综合报价，非 Binance ETH/USDT' })] },
];
export function catalog() {
  return { ok: true, assets: ASSETS, timeframes: TIMEFRAMES, sources: [
    { id: 'auto', name: '自动选择真实来源', note: '仅尝试相同标的；每次返回实际来源。不自动使用代理品种。' },
    { id: 'eastmoney', name: 'Eastmoney 东方财富', note: '参考日报大陆指数源；沪深指数与个股。1m 实际通常仅一个交易日；4h 由实际小时柱按交易日合并。成交量单位未确认。', url: 'https://quote.eastmoney.com/zs000300.html' },
    { id: 'tradingview', name: 'TradingView', note: '公开图表协议；非官方稳定 API；免费/账户权限和交易所延迟以返回状态为准。', url: 'https://www.tradingview.com/data-coverage/' },
    { id: 'binance', name: 'Binance', note: '官方公开市场数据；支持公开现货交易对搜索。', url: 'https://developers.binance.com/docs/binance-spot-api-docs/rest-api/market-data-endpoints' },
    { id: 'coinbase', name: 'Coinbase Exchange', note: '美国合规免密公开加密现货行情与逐笔最新价，无需 API 密钥。', url: 'https://docs.cdp.coinbase.com/exchange/docs/welcome' },
    { id: 'alpaca', name: 'Alpaca IEX 美股', note: '配置免费 APCA_API_KEY_ID 后启用美股/ETF 实时 IEX 股本复权 K 线与报价。', url: 'https://docs.alpaca.markets/docs/about-market-data-api' },
    { id: 'yahoo', name: 'Yahoo Finance', note: '公开图表接口；交易所行情可能延迟。4 小时由实际 1 小时数据聚合，缺失时不补线。', url: 'https://help.yahoo.com/kb/finance/article-exchanges-data-delays-sln2310.html' },
  ].map(s=>({...s,timeframes:s.id==='auto'?TIMEFRAMES:SOURCE_TIMEFRAMES[s.id]})), policy: '不生成模拟数据，不补齐缺失 K 线，不把代理品种默认为原标的；免费公共接口无可用性保证。' };
}
