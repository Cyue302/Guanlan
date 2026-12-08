import {unsupportedTimeframeMessage} from '../prototype/timeframes.js';
import { finite, MarketError, validateBars, aggregateYearlyBars } from './common.mjs';
import {eastmoneyRequest,eastmoneyNetworkError} from './eastmoney-network.mjs';

const KLINE='https://push2his.eastmoney.com/api/qt/stock/kline/get';
const QUOTE='https://push2.eastmoney.com/api/qt/stock/get';
const MINUTES={'1m':1,'5m':5,'15m':15,'30m':30,'1h':60};
const KLT={'1m':'1','5m':'5','15m':'15','30m':'30','1h':'60','4h':'60','1d':'101','1w':'102','1mo':'103','1y':'103'};
const headers={'User-Agent':'Mozilla/5.0',Accept:'application/json',Referer:'https://quote.eastmoney.com/'};

async function fetchQuote(query,request){
  let endpoint=new URL(`${QUOTE}?${query}`),delayed=false;
  for(let hops=0;hops<3;hops++){
    const response=await request(endpoint,{headers,timeout:2500});
    if([301,302,303,307,308].includes(response.status)){
      const target=new URL(response.headers.get('location')||'',endpoint);
      if(target.protocol!=='https:'||!['push2.eastmoney.com','push2delay.eastmoney.com'].includes(target.hostname)||target.pathname!=='/api/qt/stock/get'||target.username||target.password||target.port)throw new MarketError('EASTMONEY_QUOTE_REDIRECT','Eastmoney 报价重定向不在已验证来源内');
      delayed ||= target.hostname==='push2delay.eastmoney.com';target.search=query.toString();endpoint=target;continue;
    }
    if(!response.ok)throw new MarketError('EASTMONEY_QUOTE_HTTP',`Eastmoney 报价返回 HTTP ${response.status}`);
    const text=await response.text();if(text.length>1000000)throw new MarketError('EASTMONEY_QUOTE_SIZE','Eastmoney 报价响应过大');
    try{return {value:JSON.parse(text),delayed};}catch{throw new MarketError('EASTMONEY_QUOTE_FORMAT','Eastmoney 报价数据格式无效');}
  }
  throw new MarketError('EASTMONEY_QUOTE_REDIRECT','Eastmoney 报价重定向过多');
}

// Eastmoney minute labels mark the interval end. Interpret in Shanghai time,
// never in the host computer's timezone. Date-only bars use a period key.
export function eastmoneyBarTime(label,timeframe){
  const m=/^(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}))?$/.exec(String(label));
  if(!m)return null;
  const clock=m[2]||'09:30',stamp=Date.parse(`${m[1]}T${clock}:00+08:00`);
  if(!Number.isFinite(stamp)||new Date(stamp+8*3600000).toISOString().slice(0,16)!==`${m[1]}T${clock}`)return null;
  if(MINUTES[timeframe]){
    if(!m[2])return null;
    const [hour,minute]=m[2].split(':').map(Number),end=hour*60+minute;
    const start=end>570&&end<=690?570:end>780&&end<=900?780:null;
    if(start===null||(end-start)%MINUTES[timeframe]!==0)return null;
    return stamp/1000-MINUTES[timeframe]*60;
  }
  if(m[2])return null;
  if(timeframe==='1d')return stamp/1000;
  if(timeframe==='1w'){const weekday=new Date(stamp+8*3600000).getUTCDay();return stamp/1000-((weekday+6)%7)*86400;}
  if(timeframe==='1mo')return Date.parse(`${m[1].slice(0,7)}-01T09:30:00+08:00`)/1000;
  return null;
}
export function parseEastmoneyRows(rows,timeframe){
  return (Array.isArray(rows)?rows:[]).map(line=>{
    const f=String(line).split(',');return {time:eastmoneyBarTime(f[0],timeframe),open:finite(f[1]),close:finite(f[2]),high:finite(f[3]),low:finite(f[4]),volume:finite(f[5])};
  });
}
// CSI 300 has four regular trading hours per day, separated by lunch. A 4h
// trading-session candle is formed solely from that day's observed hour bars.
export function aggregateChinaTradingDay(bars){
  const groups=new Map();
  for(const b of bars){
    const key=new Date((b.time+8*3600)*1000).toISOString().slice(0,10);
    let g=groups.get(key);
    if(!g){g={bar:{...b},observations:1};groups.set(key,g);}
    else {g.bar.high=Math.max(g.bar.high,b.high);g.bar.low=Math.min(g.bar.low,b.low);g.bar.close=b.close;g.bar.volume=g.bar.volume===null||b.volume===null?null:g.bar.volume+b.volume;g.observations++;}
  }
  return {bars:[...groups.values()].map(g=>g.bar),partialBuckets:[...groups.values()].filter(g=>g.observations<4).length};
}
export function eastmoneyHistoryQuery({symbol,timeframe,limit,to}){
  if(!KLT[timeframe])throw new MarketError('SOURCE_TIMEFRAME',unsupportedTimeframeMessage('Eastmoney',timeframe),400);
  let end='20500101';
  if(to!==undefined){
    const local=new Date(to*1000+8*3600000);if(!Number.isFinite(local.getTime()))throw new MarketError('INVALID_RANGE','历史截止时间无效',400);
    let key=eastmoneyBarTime(local.toISOString().slice(0,10),timeframe==='4h'?'1d':timeframe==='1y'?'1mo':timeframe);
    if(timeframe==='1y')key=Date.parse(`${local.getUTCFullYear()}-01-01T09:30:00+08:00`)/1000;
    if(!MINUTES[timeframe]&&to<=key){local.setTime((key-86400+8*3600)*1000);if(timeframe==='4h')local.setUTCHours(23,59,59,0);}
    end=local.toISOString().slice(0,MINUTES[timeframe]||timeframe==='4h'?19:10).replace(/[-T:]/g,'');
  }
  const requestLimit=timeframe==='4h'?Math.min(4000,limit*4+3):timeframe==='1y'?Math.min(12000,limit*12+11):limit;
  return new URLSearchParams({secid:symbol,ut:'fa5fd1943c7b386f172d6893dbfba10b',klt:KLT[timeframe],fqt:'0',lmt:String(requestLimit),end,fields1:'f1,f2,f3,f4,f5,f6',fields2:'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61'});
}
async function fetchHistory(query,request){
  let response;try{response=await request(`${KLINE}?${query}`,{headers});if(response.status>=300&&response.status<400)throw new MarketError('EASTMONEY_HISTORY_REDIRECT','Eastmoney 历史接口发生未支持的重定向，未将其他页面当行情');if(!response.ok)throw new MarketError(response.status===429?'RATE_LIMIT':'EASTMONEY_HISTORY_HTTP',`Eastmoney 历史接口返回 HTTP ${response.status}`,response.status===429?429:502);const text=await response.text();if(text.length>8000000)throw new MarketError('EASTMONEY_SIZE','Eastmoney 历史响应过大');try{return JSON.parse(text);}catch{throw new MarketError('EASTMONEY_FORMAT','Eastmoney 历史响应不是有效 JSON');}}catch(e){if(e instanceof MarketError)throw e;throw eastmoneyNetworkError(e);}
}
export async function fetchEastmoney({mapping,timeframe,limit,from,to,request=eastmoneyRequest}){
  const match=/^([012])\.(\d{6})$/.exec(mapping.symbol);if(!match)throw new MarketError('SOURCE_UNSUPPORTED','Eastmoney 需要沪深证券或中证指数代码（如 1.600519、2.932000）',400);
  const query=eastmoneyHistoryQuery({symbol:mapping.symbol,timeframe,limit,to});
  const qquery=new URLSearchParams({secid:mapping.symbol,fields:'f43,f57,f58,f60,f86,f169,f170',fltt:'2',invt:'2'});
  const [history,quoteResult]=await Promise.all([
    fetchHistory(query,request),
    to===undefined?fetchQuote(qquery,request).catch(error=>({error})):Promise.resolve({}),
  ]);
  if(history.rc!==0||!history.data||history.data.code!==match[2]||Number(history.data.market)!==Number(match[1])||!Array.isArray(history.data.klines))throw new MarketError('EASTMONEY_NO_DATA','Eastmoney 未返回该代码对应的 K 线，未用其他指数替换');
  const parsed=parseEastmoneyRows(history.data.klines,timeframe==='4h'?'1h':timeframe==='1y'?'1mo':timeframe),validated=validateBars(parsed);
  if(parsed.length&&!validated.bars.length)throw new MarketError('EASTMONEY_INVALID_BARS','Eastmoney 返回的 K 线时间或 OHLC 无效，未作为历史终点处理');
  let bars=validated.bars;
  const warnings=['Eastmoney volume 原始单位/构成未确认；保留源值，不能当作已确认的集中市场成交量。','Eastmoney 公开接口未声明具体延迟，不以最新抓取时间冒充实时行情。'];
  if(validated.rejected)warnings.push(`Eastmoney 剔除 ${validated.rejected} 条无效 OHLC/时间；未补线。`);
  if(timeframe==='4h'){
    const aggregated=aggregateChinaTradingDay(bars);bars=aggregated.bars;
    warnings.push('4h 为沪深市场 4 个交易小时的聚合（09:30–11:30、13:00–15:00），由实际 1h 柱按交易日合并；跨午休，不是连续 4 个钟表小时。');
    if(aggregated.partialBuckets)warnings.push(`${aggregated.partialBuckets} 个聚合桶不足 4 根小时柱（范围截断/当前未完成）；只使用实际返回数据。`);
  }
  if(timeframe==='1y'){bars=aggregateYearlyBars(bars,8).map(b=>({...b,time:Date.parse(`${new Date((b.time+8*3600)*1000).getUTCFullYear()}-01-01T09:30:00+08:00`)/1000}));warnings.push('年线由实际月线按北京时间自然年聚合，以 1 月 1 日 09:30 为周期键，不表示当日开市；上市首年和当前年份可能不完整。');}
  if(timeframe==='1m')warnings.push('Eastmoney 1m 实测仅返回最近一个交易日，可能忽略请求 lmt；只截取实际返回的最近柱，无法补齐更早历史。');
  if(timeframe==='1w')warnings.push('周线以供应商周末日期对应周的周一 09:30 作为周期键；不表示该周周一一定开市，未生成额外行情。');
  bars=bars.filter(b=>(from===undefined||b.time>=from)&&(to===undefined||b.time<to)).slice(-limit);
  if(!bars.length)throw new MarketError('EASTMONEY_HISTORY_END','该标的在所请求截止时间之前没有可用历史 K 线，可能已到上市起点',404);
  const q=quoteResult.value?.data,price=finite(q?.f43),time=finite(q?.f86);
  let quote=null;
  if(q?.f57===match[2]&&price!==null&&time!==null&&time>0)quote={price,change:finite(q.f169),changePercent:finite(q.f170),time:Math.floor(time),timeMeaning:'source_update',basis:'Eastmoney 报价 f43/f169/f170；f86 为源更新时间，非逐笔成交时间'};
  else warnings.push('Eastmoney 报价接口没有可验证的价格与源时间；使用最后一根真实 K 线及柱开盘时间，不虚构当前报价。');
  if(quoteResult.delayed)warnings.push('Eastmoney 将报价请求重定向至其 push2delay 延迟行情域；没有提供确切延迟秒数。');
  return {rangeRequestSupported:timeframe!=='1m',bars,quote,warnings,url:match[1]==='2'?`https://quote.eastmoney.com/zz/${mapping.symbol}.html`:`https://quote.eastmoney.com/${match[1]==='1'?'sh':'sz'}${match[2]}.html`,instrument:`${history.data.name||mapping.symbol} · Eastmoney`,
    delay:{status:quoteResult.delayed?'delayed':'unknown',seconds:null,label:quoteResult.delayed?'Eastmoney · 报价经延迟行情域（秒数未知）':'Eastmoney · 来源未声明具体延迟'},
    limits:{maxBars:1000,history:timeframe==='1m'?'最近一个交易日；实际以 coverage 为准':timeframe==='4h'?'请求最多 4000 根原生小时柱聚合；历史深度以实际 coverage 为准':'支持按历史截止时间补载；实际深度及上市起点以返回数据为准',refreshSeconds:30},
    metadata:{adjustment:'unadjusted',historyEndpoint:KLINE,timezone:'Asia/Shanghai',session:'09:30-11:30,13:00-15:00',sessionFormat:'hours',sessionDays:'1,2,3,4,5',sessionDaysConvention:'ISO weekday Monday=1',sessionCalendar:'交易日仍以供应商返回为准；未内置假日表',volumeKind:null,volumeUnit:'unknown',barTimeMeaning:'period_start',barTimePolicy:timeframe==='1y'?'year_january_01_0930':timeframe==='1mo'?'month_first_day_0930':timeframe==='1w'?'week_monday_0930':timeframe==='1d'?'trading_day_0930':timeframe==='4h'?'first_observed_hour_in_trading_day':'vendor_period_end_minus_interval'},
  };
}
