import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeSplitEvents,adjustSplitBars,eventTime,marketDate,samePriceBasis,previousCloseOnQuoteBasis,safeQuoteForBasis} from '../prototype/price-basis.js';
import {parseYahooActions,actionRevision,applyCorporateActions,aggregateAdjustedDays} from '../market-data/corporate-actions.mjs';
import {quoteChange} from '../prototype/quote-change.js';
import {splitMarks} from '../prototype/split-marks.js';
import {reconcileAlertBasis,alertReached} from '../server-alerts.mjs';
import {drawingVersions} from '../prototype/drawing-versions.js';
import {drawingScope} from '../prototype/sync-protocol.js';
import {basisScope} from '../prototype/price-basis.js';
import {toChartPrice,toActualPrice,alertBasisId,quoteForChart} from '../prototype/price-basis.js';
import {projectDisplayBars} from '../prototype/live-candle.js';
const t=date=>Date.parse(date+'T14:30:00Z')/1000;
const event=normalizeSplitEvents([{date:'2022-08-25',numerator:3,denominator:1,source:'test'}])[0];
const b=(date,price=90)=>({time:t(date),open:price,high:price*1.1,low:price*.9,close:price,volume:10});
const basis=(mode='split',events=[event],date='2022-08-25')=>({mode,events,verified:true,revision:actionRevision(events),id:`${mode}-${actionRevision(events)}`,timezone:'America/New_York',checkedDate:date});

test('forward/reverse split adjusts every OHLC and inverse volume once, retaining ex-date prices',()=>{
  const rows=[b('2022-08-24'),b('2022-08-25',30)],copy=structuredClone(rows);
  const out=adjustSplitBars(rows,[event],{timezone:'America/New_York'});
  for(const key of ['open','high','low','close'])assert.ok(Math.abs(out[0][key]-rows[0][key]/3)<1e-10);
  assert.equal(out[0].volume,30);assert.deepEqual(out[1],rows[1]);assert.deepEqual(rows,copy);
  const restored=adjustSplitBars(out,[event],{timezone:'America/New_York',inverse:true});for(let i=0;i<rows.length;i++)for(const key of ['open','high','low','close','volume'])assert.ok(Math.abs(restored[i][key]-rows[i][key])<1e-10);
  const reverse=normalizeSplitEvents([{...event,numerator:1,denominator:20}]);
  const r=adjustSplitBars(rows,reverse,{timezone:'America/New_York'});assert.equal(r[0].close,1800);assert.equal(r[0].volume,.5);
});
test('events validate dates/ratios, reject conflicting duplicate events and compose without floating date keys',()=>{
  assert.throws(()=>normalizeSplitEvents([{...event,date:'2022-02-30'}]));
  assert.throws(()=>normalizeSplitEvents([{...event,numerator:0}]));
  assert.throws(()=>normalizeSplitEvents([event,{...event,numerator:4}]));
  assert.equal(normalizeSplitEvents([event,event]).length,1);
  assert.notEqual(actionRevision([event],'America/New_York'),actionRevision([event],'Asia/Shanghai'));
  for(const tz of ['America/New_York','Asia/Taipei','Pacific/Auckland'])assert.equal(marketDate(eventTime(event,tz),tz),event.date);
});
test('Yahoo monthly events use event.date, not monthly dictionary key; symbol/exchange are validated',()=>{
  const data={meta:{symbol:'TSLA',exchangeName:'NMS',instrumentType:'EQUITY',exchangeTimezoneName:'America/New_York',firstTradeDate:t('2010-06-29')},timestamp:[t('2010-06-01')],events:{splits:{'1659326400':{date:t('2022-08-25'),numerator:3,denominator:1}}}};
  const a=parseYahooActions(data,{symbol:'TSLA',region:'US'},t('2022-08-26'));
  assert.equal(a.events[0].date,'2022-08-25');assert.equal(a.events[0].time,t('2022-08-25'));
  assert.throws(()=>parseYahooActions(data,{symbol:'TSLAX',region:'US'}),/同一证券/);
  assert.throws(()=>parseYahooActions(data,{symbol:'TSLA',region:'SHH'}),/交易所/);
});
test('long periods aggregate only after split adjustment; volume and highs are on one basis',()=>{
  const rows=[b('2022-08-24',90),b('2022-08-25',31)];
  const adjusted=adjustSplitBars(rows,[event],{timezone:'America/New_York'});
  const monthly=aggregateAdjustedDays(adjusted,'1mo','America/New_York');
  assert.equal(monthly.length,1);assert.equal(monthly[0].open,30);assert.equal(monthly[0].close,31);assert.equal(monthly[0].volume,40);assert.equal(monthly[0].high,34.1);
});
test('provider data already adjusted is never adjusted twice; range requests share the full event revision',async()=>{
  const eventsFetcher=async()=>({events:[event],timezone:'America/New_York',provider:'test',complete:true,checkedDate:'2022-08-26'});
  const raw={bars:[b('2022-08-24',30)],metadata:{nativeAdjustment:'split',assetType:'stock'},warnings:[]};
  const options={mapping:{id:'tradingview',symbol:'NASDAQ:TSLA'},asset:'test',timeframe:'1d',adjustment:'split',eventsFetcher,now:t('2022-08-26')};
  const a=await applyCorporateActions(raw,options),other=await applyCorporateActions({...raw,bars:[b('2022-08-25',31)]},options);
  assert.equal(a.bars[0].close,30);assert.equal(a.metadata.priceBasis.id,other.metadata.priceBasis.id);
  const nativeRaw=await applyCorporateActions({...raw,metadata:{...raw.metadata,nativeAdjustment:'raw'},bars:[b('2022-08-24')]},options);assert.equal(nativeRaw.bars[0].close,30);
  await assert.rejects(applyCorporateActions(raw,{...options,eventsFetcher:async()=>{throw Error('unavailable');}}),/unavailable/);
});
test('raw daily change is split-neutral; different revisions or stale quote denominations remain unavailable',()=>{
  const raw=basis('raw'),q={price:31,time:t('2022-08-25'),changePercent:-66};
  const source={id:'test',symbol:'TSLA',priceBasis:raw},daily={source,bars:[b('2022-08-24'),b('2022-08-25',31)]};
  assert.equal(previousCloseOnQuoteBasis(daily.bars[0],q,raw),30);
  const result=quoteChange(q,source,daily,'source');assert.equal(result.change,1);assert.equal(result.percent,100/30);
  const adjusted={...source,priceBasis:basis('split')};
  assert.equal(quoteChange(q,adjusted,daily,'day').percent,null);assert.equal(samePriceBasis(raw,adjusted.priceBasis),false);
  assert.equal(safeQuoteForBasis({...q,time:t('2022-08-24')},raw),false);
  assert.equal(safeQuoteForBasis({...q,time:t('2022-08-26')},raw),false);
  assert.equal(safeQuoteForBasis(q,{...raw,checkedDate:'2022-08-27'}),true,'closed weekend does not erase a valid quote');
});
test('timeline marks show ex-date and ratio, and replay excludes future events',()=>{
  const source={id:'test',symbol:'TSLA',priceBasis:basis()};
  const marks=splitMarks(source);assert.equal(marks.length,1);assert.match(marks[0].tooltip,/1 股 → 3 股/);assert.match(marks[0].content.text,/2022-08-25/);
  assert.equal(splitMarks(source,t('2022-08-24')*1000).length,0);
});
test('drawings retain original documents, while source/mode/action revisions select different sync scopes',()=>{
  const doc={version:1,drawings:[{id:'line',anchors:[{time:1,price:100}]}]},state={drawings:{'global:0:test:1d:auto':doc}};
  const versions=drawingVersions('test',[{kind:'drawing',scope:'test:all:auto',value:doc.drawings[0]}]);versions[0].document.drawings[0].anchors[0].price=1;assert.equal(doc.drawings[0].anchors[0].price,100);
  const scope=b=>drawingScope('test','1d','auto|'+basisScope({id:'tv',priceBasis:b}));
  assert.notEqual(scope(basis('raw')),scope(basis('split')));assert.notEqual(scope(basis()),scope(basis('split',[])));
  assert.equal(drawingScope('test','1h','auto|'+basisScope({id:'tv',priceBasis:basis()})),scope(basis()),'same basis shares drawings across timeframes');
});
test('custom sources must declare a complete current event basis and match the requested adjustment',async()=>{
  const mapping={id:'custom_test',symbol:'TEST',custom:true},raw={bars:[b('2022-08-24')],metadata:{}};
  await assert.rejects(applyCorporateActions(raw,{mapping,adjustment:'split'}),/未声明/);
  const declared={mode:'split',events:[event],timezone:'America/New_York',complete:true,checkedDate:'2022-08-25'};
  raw.metadata.priceBasis=declared;
  const result=await applyCorporateActions(raw,{mapping,adjustment:'split',now:t('2022-08-25')});assert.equal(result.metadata.priceBasis.verified,true);
  await assert.rejects(applyCorporateActions(raw,{mapping,adjustment:'raw',now:t('2022-08-25')}),/不符/);
  await assert.rejects(applyCorporateActions(raw,{mapping,adjustment:'split',now:t('2022-08-26')}),/当前交易所日期/);
});
test('alerts rebase target and previous observation together; event corrections and untagged legacy rules pause',()=>{
  const old=basis('raw',[],'2022-08-24'),next=basis();
  const data={source:{id:'test',symbol:'TSLA',priceBasis:next},quote:{price:31,time:t('2022-08-25')}};
  const rule={price:96,condition:'cross',previousPrice:90,priceSource:'test:TSLA',priceBasis:old,status:'active'};
  assert.equal(reconcileAlertBasis(rule,data),true);assert.equal(rule.price,32);assert.equal(rule.previousPrice,30);assert.equal(alertReached(rule,31,rule.previousPrice),false);
  assert.equal(reconcileAlertBasis(rule,data),true);assert.equal(rule.price,32,'idempotent');assert.equal(rule.adjustmentHistory.length,1);
  assert.equal(reconcileAlertBasis({...rule,priceBasis:basis('raw',[{...event,ratio:4,numerator:4}])},data),false);
  const legacy={price:96,status:'active'};assert.equal(reconcileAlertBasis(legacy,data),false);assert.equal(legacy.status,'paused');assert.equal(legacy.price,96);
  const reverse=normalizeSplitEvents([{...event,numerator:1,denominator:20}]);const r={price:2,priceSource:'test:TSLA',priceBasis:old};
  assert.equal(reconcileAlertBasis(r,{...data,source:{...data.source,priceBasis:basis('split',reverse)}}),true);assert.equal(r.price,40);
});

test('back adjustment has a fixed anchor across pagination, includes reverse ratios and converts live quotes once',async()=>{
  const actions={events:[event],timezone:'America/New_York',provider:'test',complete:true,anchorDate:'2010-06-29',coverageFrom:t('2010-06-29')};
  const options={mapping:{id:'tradingview',symbol:'NASDAQ:TSLA'},asset:'test',timeframe:'1d',adjustment:'back',eventsFetcher:async()=>actions,now:t('2022-08-26')};
  const raw={bars:[b('2022-08-24',90),b('2022-08-25',31)],quote:{price:32,time:t('2022-08-25')+60},metadata:{nativeAdjustment:'raw',assetType:'stock'}};
  const result=await applyCorporateActions(raw,options),basis=result.metadata.priceBasis;
  assert.equal(basis.anchorDate,'2010-06-29');assert.equal(basis.quoteScale,3);
  assert.deepEqual(result.bars.map(b=>b.close),[90,93]);assert.equal(result.bars[1].volume,10/3);
  assert.equal(result.quote.price,32,'wire quote remains an actual price');
  assert.equal(projectDisplayBars(result.bars,{source:{priceBasis:basis,timezone:basis.timezone},quote:result.quote},'1d').at(-1).close,96);
  assert.equal(raw.bars.at(-1).close,31,'does not mutate source');
  const older=await applyCorporateActions({...raw,bars:[b('2015-01-02',45)]},options);assert.equal(older.metadata.priceBasis.id,basis.id);assert.equal(older.bars[0].close,45);
  assert.equal(toChartPrice(32,basis),96);assert.equal(toActualPrice(96,basis),32);assert.equal(alertBasisId(basis),`raw-${basis.revision}`);
  assert.equal(previousCloseOnQuoteBasis(result.bars[0],result.quote,basis),30);
  assert.equal(quoteChange(result.quote,{id:'tv',symbol:'TSLA',priceBasis:basis},{source:{id:'tv',symbol:'TSLA',priceBasis:basis},bars:result.bars},'day').change,2);
  assert.equal(quoteForChart({...result.quote,time:t('2022-08-27')},basis),null);
  const changed=await applyCorporateActions(raw,{...options,adjustmentBaseDate:'2022-08-25'});assert.equal(changed.metadata.priceBasis.quoteScale,1);assert.notEqual(changed.metadata.priceBasis.id,basis.id);
  for(const date of ['2022-02-30','2009-01-01','2030-01-01'])await assert.rejects(applyCorporateActions(raw,{...options,adjustmentBaseDate:date}),/基准日/);
  const reverse=normalizeSplitEvents([{...event,numerator:1,denominator:20}]);
  const reversed=await applyCorporateActions(raw,{...options,eventsFetcher:async()=>({...actions,events:reverse})});assert.equal(reversed.metadata.priceBasis.quoteScale,.05);assert.equal(reversed.bars[0].close,90);assert.equal(reversed.bars[1].close,1.55);
});

test('custom backward basis accepts only declared fields; unknown data cannot compare or produce adjusted quotes',async()=>{
  const mapping={id:'custom_test',symbol:'TEST',custom:true},declared={mode:'back',events:[event],timezone:'America/New_York',complete:true,checkedDate:'2022-08-25',anchorDate:'2010-01-01',quoteScale:3,extra:'do not propagate'};
  const result=await applyCorporateActions({bars:[b('2022-08-25',93)],quote:{price:93,time:t('2022-08-25'),timeMeaning:'bar_open'},metadata:{priceBasis:declared}},{mapping,adjustment:'back',now:t('2022-08-25')});
  assert.equal(result.quote.price,31);assert.equal(result.metadata.priceBasis.extra,undefined);
  await assert.rejects(applyCorporateActions({bars:[],metadata:{priceBasis:{...declared,anchorDate:'2022-02-30'}}},{mapping,adjustment:'back',now:t('2022-08-25')}),/anchorDate/);
  await assert.rejects(applyCorporateActions({bars:[],metadata:{priceBasis:{...declared,quoteScale:30}}},{mapping,adjustment:'back',now:t('2022-08-25')}),/完整事件比例不一致/);
});

test('alerts never evaluate untagged source prices',()=>{const rule={price:10,status:'active'};assert.equal(reconcileAlertBasis(rule,{source:{id:'yahoo'},quote:{price:100}}),false);assert.match(rule.error,/价格口径/);assert.equal(rule.price,10);});
