export function rangeResearchContext({asset,timeframe,bars,sourceData,anchors,drawingId,comparisons=[]}){
 const times=(anchors||[]).map(a=>a.time);if(times.length!==2||!times.every(Number.isFinite))throw Error('请选择完整时间区间');
 const from=Math.min(...times)/1000,to=Math.max(...times)/1000,selected=(bars||[]).filter(b=>b.time>=from&&b.time<=to);
 if(selected.length<2)throw Error('选区至少需要两根已加载的真实 K 线');
 const summarize=rows=>({count:rows.length,from:rows[0]?.time,to:rows.at(-1)?.time,open:rows[0]?.open,close:rows.at(-1)?.close,high:Math.max(...rows.map(b=>b.high)),low:Math.min(...rows.map(b=>b.low)),changePercent:rows[0]?.open?(rows.at(-1).close/rows[0].open-1)*100:null});
 // Bound requests without silently dropping the earlier half of a selected range.
 const bounded=rows=>{if(rows.length<=800)return {bars:rows,aggregation:'原始 K 线'};const size=Math.ceil(rows.length/800),out=[];for(let i=0;i<rows.length;i+=size){const b=rows.slice(i,i+size);out.push({time:b[0].time,endTime:b.at(-1).time,open:b[0].open,close:b.at(-1).close,high:Math.max(...b.map(x=>x.high)),low:Math.min(...b.map(x=>x.low)),volume:b.every(x=>Number.isFinite(x.volume))?b.reduce((s,x)=>s+x.volume,0):null});}return {bars:out,aggregation:`每 ${size} 根相邻真实柱合并；完整区间统计基于全部 ${rows.length} 根`};};
 const items=[{asset,bars:selected,sourceData},...comparisons.map(x=>({...x,bars:x.bars.filter(b=>b.time>=from&&b.time<=to)}))];
 return structuredClone({kind:'chart-range',drawingId,selection:{from,to,timeframe,assetId:asset.id,name:asset.name,symbol:asset.symbol,market:asset.market,exchange:asset.exchange,loadedFrom:bars[0].time,loadedTo:bars.at(-1).time,partial:from<bars[0].time||to>bars.at(-1).time},waves:priceWaves(selected,timeframe),capturedAt:new Date().toISOString(),observations:items.map(x=>({symbol:x.asset.symbol,timeframe,source:x.sourceData?.source,delay:x.sourceData?.delay,stats:x.bars.length?summarize(x.bars):null,...bounded(x.bars)})),sources:items.map(x=>({label:x.sourceData?.source?.name||'未知',symbol:x.asset.symbol,timeframe,from,to})),rules:'只分析所选区间的已加载真实 OHLCV；不使用区间之后的行情解释当时信号。区分事实与推测，不编造新闻或成交量。叠加线缩放仅用于显示，分析数据遵循每个来源的 priceBasis 复权声明；不复权数据的复权跳空不是市场收益。事件为生效日；不能把事后发生的复权信息当作当时已知信号。'});
}

/** Retrospective turning points are research leads, never claimed as trading signals. */
export function priceWaves(bars,timeframe){
 if(bars.length<2)return [];
 const floor={'1m':.45,'5m':.6,'15m':.8,'30m':1,'1h':1.25,'4h':1.75,'1d':2.5,'1w':5}[timeframe]??1.25;
 const returns=bars.slice(1).map((b,i)=>100*(b.close/bars[i].close-1)),mean=returns.reduce((a,b)=>a+b,0)/returns.length;
 const volatility=Math.sqrt(returns.reduce((a,b)=>a+(b-mean)**2,0)/Math.max(1,returns.length-1));
 const threshold=Math.max(floor,bars.length>=10?1.25*volatility:0);
 const cuts=[0];let peak=0,trough=0,direction=0;
 for(let i=1;i<bars.length;i++){
  if(bars[i].close>=bars[peak].close)peak=i;if(bars[i].close<=bars[trough].close)trough=i;
  if(direction>=0&&100*(bars[i].close/bars[peak].close-1)<=-threshold){cuts.push(peak);direction=-1;trough=i;}
  else if(direction<=0&&100*(bars[i].close/bars[trough].close-1)>=threshold){cuts.push(trough);direction=1;peak=i;}
 }
 cuts.push(bars.length-1);const points=[...new Set(cuts)].sort((a,b)=>a-b);
 return points.slice(1).map((end,i)=>{const start=points[i],opening=start===0?bars[start].open:bars[start].close;return {from:bars[start].time,to:bars[end].time,startPrice:opening,endPrice:bars[end].close,changePercent:100*(bars[end].close/opening-1),bars:end-start+1};}).sort((a,b)=>Math.abs(b.changePercent)-Math.abs(a.changePercent)).slice(0,4).sort((a,b)=>a.from-b.from);
}
