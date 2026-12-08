import {normalizeTimeframe,TIMEFRAMES,timeframeLabel} from './timeframes.js';
import { ASSETS, formatPrice, getSnapshot, formatTime } from './data.js';

export const RESEARCH_PROMPTS = ['计算当前图表统计'];

function researchAssets(values) {
  const items = Array.isArray(values) ? values : [values];
  const selected = items.map(item => ASSETS.find(asset => asset.id === (typeof item === 'string' ? item : item?.id))).filter(Boolean);
  return [...new Map(selected.map(asset => [asset.id, asset])).values()];
}

function researchTimeframe(value) {
  const normalized=normalizeTimeframe(typeof value==='string'?value.trim():'');
  return TIMEFRAMES.includes(normalized)?normalized:'1h';
}
function researchIntervalLabel(timeframe) {
  const [,count,unit]=/^(\d+)(m|H|D|W|M)$/.exec(timeframeLabel(timeframe));
  return `${count} ${{m:'分钟',H:'小时',D:'日',W:'周',M:'月'}[unit]} K 线`;
}

function researchTimeLabel(time) {
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(time * 1000));
  const fields = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${fields.year}-${fields.month}-${fields.day} ${fields.hour}:${fields.minute}`;
}

function researchPercent(value, digits = 2, signed = false) {
  return `${signed && value >= 0 ? '+' : ''}${value.toFixed(digits)}%`;
}

/** Statistics from supplied OHLC bars; volatility is sample SD of log returns. */
export function researchCalculateStats(input) {
  const bars = (Array.isArray(input) ? input : []).filter(bar =>
    bar && ['time', 'close', 'high', 'low'].every(key => Number.isFinite(bar[key])) && bar.close > 0
  ).sort((first, second) => first.time - second.time);
  if (!bars.length) return null;
  const first = bars[0], last = bars.at(-1), recent = bars.slice(-20);
  const returns = bars.slice(1).map((bar, index) => Math.log(bar.close / bars[index].close));
  let mean = 0, squaredDeviations = 0;
  returns.forEach((value, index) => {
    const delta = value - mean;
    mean += delta / (index + 1);
    squaredDeviations += delta * (value - mean);
  });
  return {
    count: bars.length, startTime: first.time, endTime: last.time,
    firstClose: first.close, lastClose: last.close,
    returnPercent: (last.close / first.close - 1) * 100,
    recentCount: recent.length,
    meanClose: recent.reduce((sum, bar) => sum + bar.close, 0) / recent.length,
    high: Math.max(...recent.map(bar => bar.high)), low: Math.min(...recent.map(bar => bar.low)),
    returnCount: returns.length,
    volatilityPercent: returns.length > 1 ? Math.sqrt(Math.max(0, squaredDeviations) / (returns.length - 1)) * 100 : null,
  };
}

/** Statistics use only supplied real snapshots; no data generation or AI inference. */
export function generateResearch({assets=[],timeframe='1h',snapshots}={}) {
  const selected=researchAssets(assets), interval=researchTimeframe(timeframe);
  const result={title:'行情统计',summary:'',sections:[],sources:[],suggestedActions:[],kind:'real-statistics'};
  if(!selected.length){result.summary='未选择有效品种。';return result;}
  const series=selected.map(asset=>({asset,snapshot:snapshots?.[asset.id]||getSnapshot(asset.id,interval)}));
  const loaded=series.filter(s=>s.snapshot?.bars?.length);
  if(!loaded.length)throw new Error('没有已加载的真实行情，无法计算。');
  const start=Math.max(...loaded.map(s=>s.snapshot.bars[0].time)),end=Math.min(...loaded.map(s=>s.snapshot.bars.at(-1).time));
  result.summary=`${researchIntervalLabel(interval)}；${loaded.length} 个品种。${start<=end?`共同日历范围 ${researchTimeLabel(start)} 至 ${researchTimeLabel(end)}（UTC+8）`:'不同交易时段没有重叠范围，分别计算'}。各市场仅使用实际交易 K 线，未补齐休市时段。`;
  for(const {asset,snapshot} of series){
    if(!snapshot?.bars?.length){result.sections.push({heading:asset.name,text:'行情加载失败，未参与计算。'});continue;}
    const bars=start<=end?snapshot.bars.filter(b=>b.time>=start&&b.time<=end):snapshot.bars;
    const st=researchCalculateStats(bars);if(!st){result.sections.push({heading:asset.name,text:'共同范围内没有有效 K 线。'});continue;}
    const price=v=>formatPrice(asset,v),vol=st.volatilityPercent===null?'样本不足':`${researchPercent(st.volatilityPercent,4)}（未年化）`;
    result.sections.push({heading:`${asset.name} / ${asset.symbol}`,text:`${st.count} 根；${researchTimeLabel(st.startTime)} 至 ${researchTimeLabel(st.endTime)}。首根收盘 ${price(st.firstClose)}；末根收盘 ${price(st.lastClose)}；涨跌 ${researchPercent(st.returnPercent,2,true)}。最近 ${st.recentCount} 根：收盘均价 ${price(st.meanClose)}；最高 ${price(st.high)}；最低 ${price(st.low)}。每根对数收益样本标准差 ${vol}。${snapshot.error?'数据刷新失败，以下为已取得的历史缓存。':''}`});
    result.sources.push({label:snapshot.source?.name||asset.symbol,detail:`${snapshot.source?.symbol||asset.symbol}；最新行情 ${formatTime(snapshot.asOf)}；获取 ${formatTime(snapshot.fetchedAt)}；${snapshot.delay?.label||'延迟状态未知'}${snapshot.error?'；缓存':''}`});
  }
  result.sections.push({heading:'计算口径',text:'按共同日历范围筛选，不把不同市场的同一数组位置视为相同时间。各市场开市时间不同，实际首末 K 线时间分别列出。窗口涨跌=(末收盘/首收盘−1)×100%；最近20根均价为收盘算术均值；波动率为相邻收盘对数收益样本标准差。未换算汇率，未将停牌或休市补成价格。'});
  return result;
}
