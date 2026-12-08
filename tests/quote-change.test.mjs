import test from 'node:test';
import assert from 'node:assert/strict';
import {quoteChange} from '../prototype/quote-change.js';

const source={id:'binance',symbol:'BTCUSDT'};
const day=Date.UTC(2026,11,7)/1000;
const daily={source,bars:[{time:day-3*86400,close:100},{time:day,close:104}]};
const quote={provider:'binance',time:day+3600,price:110,change:20,changePercent:22.22,basis:'24h'};
test('day basis uses the previous trading bar; source basis preserves its own rolling change',()=>{
  assert.deepEqual(quoteChange(quote,source,daily),{change:20,percent:22.22,basis:'24h'});
  const result=quoteChange(quote,source,daily,'day');
  assert.equal(result.change,10);assert.equal(result.percent,10);assert.equal(result.reference,100);
  assert.equal(result.referenceTime,day-3*86400);
  assert.equal(daily.bars.at(-1).close,104,'calculation must not mutate OHLC history');
});
test('missing/foreign/stale daily context stays unavailable rather than mixing bases',()=>{
  for(const candidate of [null,{...daily,bars:daily.bars.slice(-1)},{...daily,source:{...source,symbol:'BTCUSD'}},{...daily,source:{...source,id:'yahoo'}},{...daily,bars:[{time:day-86400,close:0},daily.bars.at(-1)]}])assert.equal(quoteChange(quote,source,candidate,'day').percent,null);
  for(const time of [day-1,day+86400])assert.equal(quoteChange({...quote,time},source,daily,'day').percent,null);
  assert.equal(quoteChange({...quote,provider:'coinbase'},source,daily,'day').percent,null);
  assert.equal(quoteChange({...quote,time:day+86399},source,daily,'day').percent,10);
});
test('source missing fields are not filled with changes from a different basis',()=>{
  assert.equal(quoteChange({price:110},source,daily).change,null);
  assert.equal(quoteChange({price:110},source,daily).percent,null);
  assert.equal(quoteChange({...quote,price:90},source,daily,'day').percent,-10);
});
