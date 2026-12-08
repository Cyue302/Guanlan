import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchYahoo} from '../market-data/yahoo.mjs';
const time=1796700619;
const fetcher=async()=>({chart:{result:[{meta:{firstTradeDate:1615426200},timestamp:[time],indicators:{quote:[{open:[3994.35],high:[4015.48],low:[3969.47],close:[4015.48],volume:[1830000000]}]}}]}});
test('quote-only Yahoo index response cannot end automatic history fallback',async()=>{
  await assert.rejects(fetchYahoo({mapping:{symbol:'000300.SS'},timeframe:'1d',limit:160,fetcher}),{code:'HISTORY_UNAVAILABLE'});
});
test('explicit short history ranges and a newly listed instrument may return one candle',async()=>{
  assert.equal((await fetchYahoo({mapping:{symbol:'000300.SS'},timeframe:'1d',limit:160,from:time-86400,to:time+86400,fetcher})).bars.length,1);
  const fresh=async()=>{const data=await fetcher();data.chart.result[0].meta.firstTradeDate=time;return data;};
  assert.equal((await fetchYahoo({mapping:{symbol:'NEW'},timeframe:'1d',limit:160,fetcher:fresh})).bars.length,1);
});
