/** Shared wire contract. A price basis belongs to one provider and instrument. */
export const ADJUSTMENTS=['source','raw','split','back'];
export const adjustmentLabel=mode=>({source:'数据源原口径',raw:'不复权',split:'前复权（仅股本调整）',back:'后复权（固定基准）',not_applicable:'不适用股本复权',unknown:'口径未确认'})[mode]||'口径未确认';
export function normalizeAdjustment(mode='source'){
  if(!ADJUSTMENTS.includes(mode))throw Error('复权方式须为 source、raw、split 或 back');
  return mode;
}
export const validBasisDate=date=>typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date;
const dateFormats=new Map();
export function marketDate(time,timezone='UTC'){
  if(!dateFormats.has(timezone)){if(dateFormats.size>=32)dateFormats.clear();dateFormats.set(timezone,new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}));}
  const parts=dateFormats.get(timezone).formatToParts(new Date(time*1000));
  const value=Object.fromEntries(parts.map(p=>[p.type,p.value]));return `${value.year}-${value.month}-${value.day}`;
}
export function eventTime(event,timezone='UTC'){
  if(Number.isFinite(event.time)&&marketDate(event.time,timezone)===event.date)return event.time;
  // Noon in the declared exchange timezone, including DST. Marks belong to the
  // ex-date, never the announcement date or the monthly response's object key.
  let time=Date.parse(event.date+'T12:00:00Z')/1000;
  const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  for(let i=0;i<2;i++){const p=Object.fromEntries(fmt.formatToParts(new Date(time*1000)).map(p=>[p.type,p.value]));time+=(Date.parse(event.date+'T12:00:00Z')-Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second))/1000;}
  return time;
}
export function normalizeSplitEvents(values){
  if(!Array.isArray(values)||values.length>1000)throw Error('复权事件列表无效');
  const dates=new Map();
  for(const item of values){
    const date=String(item.date||''),numerator=Number(item.numerator),denominator=Number(item.denominator);
    if(!validBasisDate(date)||!Number.isFinite(numerator)||!Number.isFinite(denominator)||numerator<=0||denominator<=0||numerator/denominator>1e6||denominator/numerator>1e6)throw Error('复权日期或比例无效');
    if(numerator===denominator)continue;
    const e={date,numerator,denominator,ratio:numerator/denominator,type:numerator>denominator?'split':'reverse_split',source:String(item.source||'').slice(0,80),url:/^https:\/\//.test(item.url||'')?String(item.url).slice(0,500):'',...(Number.isFinite(item.time)?{time:item.time}:{})};
    if(dates.has(date)&&dates.get(date).ratio!==e.ratio)throw Error('同日复权比例冲突');
    dates.set(date,e);
  }
  return [...dates.values()].sort((a,b)=>a.date.localeCompare(b.date));
}
// Price multiplier from the trading-day denomination to today's denomination.
export function splitFactor(time,events,timezone='UTC',asOf=Infinity){
  const date=marketDate(time,timezone),end=Number.isFinite(asOf)?marketDate(asOf,timezone):'9999-12-31';
  let factor=1;for(const e of events||[])if(e.date>date&&e.date<=end)factor/=e.ratio;
  return factor;
}
export function adjustSplitBars(bars,events,{timezone='UTC',inverse=false,asOf=Infinity}={}){
  return bars.map(b=>{const f=splitFactor(b.time,events,timezone,asOf),k=inverse?1/f:f;return {...b,open:b.open*k,high:b.high*k,low:b.low*k,close:b.close*k,volume:Number.isFinite(b.volume)?b.volume/k:b.volume};});
}
export function samePriceBasis(a,b){return a?.id&&b?.id?a.id===b.id:!a&&!b;}
export function basisScope(source){return source?.priceBasis?.id?`${source.id}|${source.priceBasis.id}`:'unspecified';}
export function safeQuoteForBasis(quote,basis){
  if(!basis||basis.mode==='not_applicable')return true;
  if(!basis.verified||!Number.isFinite(quote?.time)||quote.priceBasisId&&quote.priceBasisId!==basis.id)return false;
  const date=marketDate(quote.time,basis.timezone);
  return date<=basis.checkedDate&&!basis.events.some(e=>e.date>date&&e.date<=basis.checkedDate);
}
export function previousCloseOnQuoteBasis(previous,quote,basis){
  if(!Number.isFinite(previous?.close)||!Number.isFinite(quote?.time))return null;
  if(!basis)return previous.close;
  if(!safeQuoteForBasis(quote,basis))return null;
  if(basis.mode==='raw')return previous.close*splitFactor(previous.time,basis.events,basis.timezone,quote.time);
  if(basis.mode==='back')return previous.close/basis.quoteScale;
  return basis.mode==='split'||basis.mode==='not_applicable'?previous.close:null;
}
export const toChartPrice=(price,basis)=>basis?.mode==='back'?price*basis.quoteScale:price;
export const toActualPrice=(price,basis)=>basis?.mode==='back'?price/basis.quoteScale:price;
export const alertBasisId=basis=>basis?.verified?(basis.mode==='not_applicable'?basis.id:`raw-${basis.revision}`):undefined;
export function quoteForChart(quote,basis){return quote&&safeQuoteForBasis(quote,basis)?{...quote,price:toChartPrice(quote.price,basis)}:null;}

// Alert thresholds and quotes are actual prices, regardless of chart adjustment.
// Pin both provider and instrument before sending a user-entered threshold.
export function alertSourceContext(source){
  const priceBasisId=alertBasisId(source?.priceBasis);
  if(!priceBasisId||!source?.id||!source?.symbol)throw Error('请先加载价格口径已确认的行情，再创建或修改告警');
  return {source:source.id,sourceSymbol:source.symbol,priceBasisId};
}
export function priceBasisCurrent(basis,now=Date.now()/1000){
  return !!basis?.checkedDate&&basis.checkedDate===marketDate(now,basis.timezone||'UTC');
}
