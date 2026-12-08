// Stable storage/API IDs retain 1mo and 1y; display labels are case-sensitive.
export const TIMEFRAME_OPTIONS = [
  ['1m','1m','分钟',60],['3m','3m','分钟',180],['5m','5m','分钟',300],
  ['15m','15m','分钟',900],['30m','30m','分钟',1800],
  ['1h','1H','小时',3600],['4h','4H','小时',14400],
  ['1d','1D','日 / 周',86400],['3d','3D','日 / 周',259200],['1w','1W','日 / 周',604800],
  ['1mo','1M','月',2678400],['3mo','3M','月',8035200],
  ['6mo','6M','月',16070400],['1y','12M','月',31622400],
].map(([id,label,group,seconds])=>Object.freeze({id,label,group,seconds}));
export const TIMEFRAMES = Object.freeze(TIMEFRAME_OPTIONS.map(t=>t.id));
export const TIMEFRAME_SECONDS = Object.freeze(Object.fromEntries(TIMEFRAME_OPTIONS.map(t=>[t.id,t.seconds])));
const aliases=new Map(TIMEFRAME_OPTIONS.map(t=>[t.label,t.id]));
export const normalizeTimeframe=value=>aliases.get(value)||value;
export const timeframeLabel=value=>TIMEFRAME_OPTIONS.find(t=>t.id===normalizeTimeframe(value))?.label||String(value||'');
export const TV_INTERVALS=Object.freeze({'1m':'1','3m':'3','5m':'5','15m':'15','30m':'30','1h':'60','4h':'240','1d':'D','3d':'3D','1w':'W','1mo':'M','3mo':'3M','6mo':'6M','1y':'12M'});
export const timeframeFromVela=value=>Object.entries(TV_INTERVALS).find(([,v])=>v===String(value))?.[0]||normalizeTimeframe(value);
export const BINANCE_NATIVE_TIMEFRAMES=Object.freeze(['1m','3m','5m','15m','30m','1h','4h','1d','3d','1w','1mo']);
// Retain existing, explicitly disclosed 4h/year aggregations. No new synthetic intervals.
export const SOURCE_TIMEFRAMES=Object.freeze({
  tradingview:TIMEFRAMES,
  binance:Object.freeze([...BINANCE_NATIVE_TIMEFRAMES,'1y']),
  coinbase:Object.freeze(['1m','5m','15m','30m','1h','4h','1d','1w']),
  alpaca:Object.freeze(['1m','3m','5m','15m','30m','1h','4h','1d','1w','1mo','3mo','6mo','1y']),
  yahoo:Object.freeze(['1m','5m','15m','30m','1h','4h','1d','1w','1mo','3mo','1y']),
  eastmoney:Object.freeze(['1m','5m','15m','30m','1h','4h','1d','1w','1mo','1y']),
});
export const sourceTimeframes=mapping=>SOURCE_TIMEFRAMES[mapping.id]||mapping.timeframes||[];
export const unsupportedTimeframeMessage=(source,timeframe)=>`${source} · ${timeframeLabel(timeframe)}：没有对应划分的数据`;

