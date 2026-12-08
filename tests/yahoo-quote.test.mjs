import test from 'node:test';
import assert from 'node:assert/strict';
import {yahooQuote,fetchYahoo} from '../market-data/yahoo.mjs';
const meta={regularMarketPrice:7222.54,regularMarketTime:1796677200,regularMarketChangePercent:-1.021,fulldayPrice:7222.54,fulldayChange:-74.53,fulldayChangePercent:-1.021,chartPreviousClose:7344.73};
test('Yahoo direct quote change is available without previousClose for every chart interval',async()=>{
 for(const timeframe of ['1h','1d','1w','1mo','3mo','1y']){
  const result=await fetchYahoo({mapping:{symbol:'^GSPC'},timeframe,fetcher:async()=>({chart:{result:[{meta}]}})});
  assert.equal(result.quote.changePercent,-1.021);assert.equal(result.quote.change,-74.53);
 }
});
test('Yahoo accepts zero and derives only the missing member of the same quote pair',()=>{
 const q=yahooQuote({regularMarketPrice:110,regularMarketTime:1,regularMarketChangePercent:10});
 assert.ok(Math.abs(q.change-10)<1e-10);assert.equal(q.changePercent,10);
 assert.equal(yahooQuote({regularMarketPrice:110,regularMarketTime:1,regularMarketChange:10}).changePercent,10);
 const zero=yahooQuote({...meta,regularMarketChangePercent:0,regularMarketChange:0});
 assert.equal(zero.change,0);assert.equal(zero.changePercent,0);
});
test('range-start close and another session price cannot supply the change',()=>{
 const q=yahooQuote({regularMarketPrice:100,regularMarketTime:1,chartPreviousClose:20,fulldayPrice:90,fulldayChange:30,fulldayChangePercent:50});
 assert.equal(q.change,null);assert.equal(q.changePercent,null);
 const previous=yahooQuote({regularMarketPrice:110,regularMarketTime:1,previousClose:100,chartPreviousClose:20});
 assert.equal(previous.change,10);assert.equal(previous.changePercent,10);
 assert.equal(yahooQuote({regularMarketPrice:null,regularMarketTime:1}),null);
});
