// Public data only. Does not read an account, TradingView session, or API key.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {fetchMarketBars} from '../market-data.mjs';
import {publicAsset} from '../prototype/market-symbols.js';
import {marketDate} from '../prototype/price-basis.js';
const directory=process.env.GUANLAN_TEST_OUTPUT||'release/adjustment-validation';
await mkdir(directory,{recursive:true});
const records=[],checks=[],seconds=date=>Date.parse(date+'T00:00:00Z')/1000;
async function get(provider,symbol,adjustment,from,to,timeframe='1d',limit=1000){
 const data=await fetchMarketBars({asset:publicAsset(provider,symbol).id,source:provider,adjustment,from:from?seconds(from):undefined,to:to?seconds(to):undefined,timeframe,limit});
 assert(data.ok);assert(data.source.priceBasis.verified);records.push({provider,symbol,adjustment,from,to,...data});
 console.log(JSON.stringify({provider,symbol,adjustment,timeframe,count:data.bars.length,basis:data.source.priceBasis.id}));return data;
}
function row(data,date){const value=data.bars.find(b=>marketDate(b.time,data.source.priceBasis.timezone)===date);assert(value,`missing ${date}`);return value;}
function near(actual,expected,tolerance=1e-5){assert(Math.abs(actual-expected)<=tolerance,`${actual} != ${expected}`);}
for(const c of [
 {provider:'tradingview',symbol:'NASDAQ:TSLA',from:'2022-08-15',to:'2022-09-02',before:'2022-08-24',date:'2022-08-25',ratio:3},
 {provider:'yahoo',symbol:'AIG',from:'2009-06-15',to:'2009-07-10',before:'2009-06-30',date:'2009-07-01',ratio:1/20},
]){
 const raw=await get(c.provider,c.symbol,'raw',c.from,c.to),front=await get(c.provider,c.symbol,'split',c.from,c.to),back=await get(c.provider,c.symbol,'back',c.from,c.to);
 const a=row(raw,c.before),b=row(front,c.before),after=row(raw,c.date),frontAfter=row(front,c.date);
 // The selected examples have no later share events; price and volume are checked independently.
 for(const key of ['open','high','low','close']){near(a[key]/c.ratio,b[key],1e-3);near(after[key],frontAfter[key],1e-3);}
 near(b.volume,a.volume*c.ratio,.1);
 for(let i=0;i<front.bars.length;i++){near(back.bars[i].close,front.bars[i].close*back.source.priceBasis.quoteScale,1e-3);}
 const event=front.source.priceBasis.events.find(e=>e.date===c.date);assert.equal(event.ratio,c.ratio);
 checks.push({symbol:c.symbol,provider:c.provider,event,rawBefore:a.close,rawAfter:after.close,frontBefore:b.close,frontAfter:frontAfter.close,adjustedReturn:frontAfter.close/b.close-1,anchorDate:back.source.priceBasis.anchorDate,quoteScale:back.source.priceBasis.quoteScale});
}
// Cross-check the reverse event using TV raw prices, not its proprietary native adjusted series.
const tvRaw=await get('tradingview','NYSE:AIG','raw','2009-06-15','2009-07-10'),tvFront=await get('tradingview','NYSE:AIG','split','2009-06-15','2009-07-10');
near(row(tvFront,'2009-06-30').close,row(tvRaw,'2009-06-30').close*20,.001);
// A calendar bar spanning an event is aggregated from already adjusted daily OHLCV.
const days=await get('tradingview','NASDAQ:TSLA','split','2022-08-01','2022-09-01');
const month=await get('tradingview','NASDAQ:TSLA','split','2022-08-01','2022-09-01','1mo');
assert.equal(month.bars.length,1);near(month.bars[0].open,days.bars[0].open);near(month.bars[0].close,days.bars.at(-1).close);near(month.bars[0].high,Math.max(...days.bars.map(b=>b.high)));near(month.bars[0].volume,days.bars.reduce((n,b)=>n+b.volume,0),1);
const latest=await get('tradingview','NASDAQ:TSLA','back',null,'2023-01-01','1mo',12);
const older=await fetchMarketBars({asset:latest.asset,source:'tradingview',adjustment:'back',timeframe:'1mo',to:latest.bars[0].time,limit:12});
assert.equal(latest.source.priceBasis.id,older.source.priceBasis.id);assert(older.bars.at(-1).time<latest.bars[0].time);
const months=[...older.bars,...latest.bars].map(b=>marketDate(b.time,latest.source.priceBasis.timezone).slice(0,7));assert.equal(new Set(months).size,months.length,'backfill must not duplicate partial calendar buckets');
records.push({provider:'tradingview',symbol:'NASDAQ:TSLA',adjustment:'back',...older});
await writeFile(`${directory}/real-adjustments.json`,JSON.stringify({checkedAt:new Date().toISOString(),checks,records,history:{older:older.coverage,latest:latest.coverage}},null,2));
console.log(JSON.stringify({ok:true,checks,historyMonths:months.length}));
