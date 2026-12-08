export class MarketError extends Error {
  constructor(code, message, status = 502) { super(message); this.name = 'MarketError'; this.code = code; this.status = status; }
}
export const nowSeconds = () => Math.floor(Date.now() / 1000);
export const finite = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
export function validateBars(input) {
  const byTime = new Map(); let rejected = 0;
  for (const b of input) {
    const bar = {time: finite(b.time), open: finite(b.open), high: finite(b.high), low: finite(b.low), close: finite(b.close), volume: finite(b.volume)};
    if (![bar.time, bar.open, bar.high, bar.low, bar.close].every(Number.isFinite) || bar.time <= 0 || bar.time > nowSeconds() + 86400 || bar.high < Math.max(bar.open, bar.close, bar.low) || bar.low > Math.min(bar.open, bar.close, bar.high)) { rejected++; continue; }
    if (bar.volume !== null && bar.volume < 0) bar.volume = null;
    bar.time = Math.floor(bar.time); byTime.set(bar.time, bar);
  }
  return { bars: [...byTime.values()].sort((a,b) => a.time-b.time), rejected };
}
// Aggregate existing observations only. Missing hourly bars are never filled.
// Buckets are explicitly UTC aligned, not claimed to match a vendor's session bars.
export function aggregateFourHours(bars) {
  const groups = new Map();
  for (const b of bars) {
    const key = Math.floor(b.time / 14400) * 14400;
    let g = groups.get(key);
    if (!g) { g = { ...b, time: b.time }; groups.set(key, g); }
    else { g.high = Math.max(g.high,b.high); g.low = Math.min(g.low,b.low); g.close = b.close; g.volume = g.volume === null || b.volume === null ? null : g.volume+b.volume; }
  }
  return [...groups.values()];
}
export async function fetchJSON(url, { timeout = 15000, ...options } = {}) {
  let response;
  try { response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(timeout), headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' }, ...options }); }
  catch { throw new MarketError('UPSTREAM_NETWORK', '数据源连接失败或超时，请稍后重试'); }
  if (!response.ok) throw new MarketError(response.status === 429 ? 'RATE_LIMIT' : 'UPSTREAM_HTTP', `数据源返回 HTTP ${response.status}，未替换为模拟数据`, response.status === 429 ? 429 : 502);
  const raw = await response.text();
  if (raw.length > 8_000_000) throw new MarketError('UPSTREAM_SIZE', '数据源响应过大');
  try { return JSON.parse(raw); } catch { throw new MarketError('UPSTREAM_FORMAT', '数据源没有返回有效 JSON'); }
}
export function quoteFromBars(bars) {
  const last = bars.at(-1);
  return { price: last.close, change: null, changePercent: null, time: last.time, timeMeaning: 'bar_open', basis: '最后一根真实 K 线收盘价；时间为该柱开盘，非逐笔报价时间' };
}

// Calendar aggregation preserves observed timestamps. First/last years may be partial.
export function aggregateYearlyBars(bars,offsetHours=0){
 const groups=new Map();for(const b of bars){const year=new Date((b.time+offsetHours*3600)*1000).getUTCFullYear();let g=groups.get(year);if(!g){g={...b};groups.set(year,g);}else{g.high=Math.max(g.high,b.high);g.low=Math.min(g.low,b.low);g.close=b.close;g.volume=g.volume===null||b.volume===null?null:g.volume+b.volume;}}return [...groups.values()];
}
