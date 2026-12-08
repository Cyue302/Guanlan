import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createDrawing,shapeContext} from '@luxalgo/vela/plugin';
import {deserializeDrawing} from '@luxalgo/vela';
import {parseNewsFeed,newsQueries,createMarketNews} from '../market-news.mjs';
import {parseRangeAnalysis,rangeAnalysisPrompt} from '../range-analysis.mjs';
import {priceWaves} from '../prototype/range-research.js';
import {registerRangeAI} from '../prototype/vela-range-ai.js';
import {rangeAnnotationUpdates,validNewsURL} from '../prototype/news-annotations.js';
registerRangeAI();
const from=Date.parse('2026-12-01T00:00:00Z')/1000,to=Date.parse('2026-12-06T00:00:00Z')/1000;
const context={kind:'chart-range',drawingId:'selection-1',selection:{from,to,symbol:'BTCUSDT',name:'比特币',market:'加密资产',timeframe:'1h'},waves:[{from:from+86400,to:from+172800,changePercent:-4}]};
const item=(title='Company announces product',date='Thu, 03 Dec 2026 10:00:00 GMT',link='https://news.example/article')=>`<item><title>${title}</title><link>${link}</link><pubDate>${date}</pubDate><description>Announcement &amp; details</description><source url="https://publisher.example">Publisher</source></item>`;
const feed=items=>`<?xml version="1.0"?><rss version="2.0"><channel>${items}</channel></rss>`;
const evidence=()=>({articles:parseNewsFeed(feed(item()),{from,to}),sources:[{state:'ok',provider:'RSS',count:1}],total:1,limited:false,coverage:'标题与发布时间',retrievedAt:new Date().toISOString()});
const response=news=>JSON.stringify({summary:'Observed moves and limits',events:[{title:'Company announces product',description:'Product announcement',relevance:'Contemporary report; causation is not established',sourceIds:[news.articles[0].id],sentiment:-1}],unexplained:['Other move has insufficient evidence']});

test('RSS keeps actual publication timestamps and rejects undated, future, unsafe and duplicate stories',()=>{
 const r=parseNewsFeed(feed(item()+item()+item('Old','Sun, 01 Nov 2026 10:00:00 GMT')+item('No date','unknown')+item('Future','Mon, 07 Dec 2026 10:00:00 GMT')+item('Unsafe',undefined,'javascript:alert(1)')),{from,to});
 assert.equal(r.length,1);assert.equal(r[0].publishedAt,Date.parse('2026-12-03T10:00:00Z')/1000);assert.equal(r[0].publisher,'Publisher');assert.equal(r[0].summary,'Announcement & details');assert.equal(r[0].evidence,'headline');assert.throws(()=>parseNewsFeed('<html>error</html>',{from,to}),e=>e.code==='NEWS_FORMAT');
});
test('queries cover instrument and material moves with explicit time windows',()=>{
 const queries=newsQueries(context);assert(queries.length>=2&&queries.length<=4);assert(queries.every(q=>q.query.includes('after:')&&q.query.includes('before:')));assert.match(queries[0].query,/Bitcoin/);assert.throws(()=>newsQueries({selection:{symbol:'X',from:to,to:from}}));
 const waves=priceWaves([100,110,105,112,100].map((close,i)=>({time:i+1,open:100,close,high:Math.max(close,100),low:Math.min(close,100)})),'1d');assert(waves.some(w=>w.changePercent<0));assert(waves.some(w=>w.changePercent>0));assert(waves.length<=4);
});
test('retrieval preserves partial failures, cache and empty results without fabricating events',async()=>{
 let calls=0;const retriever=createMarketNews({fetcher:async u=>{calls++;if(new URL(u).searchParams.get('q').startsWith('BTCUSDT'))return new Response('limited',{status:429});return new Response(feed(item()));}});
 const a=await retriever.retrieve(context);assert(a.sources.some(s=>s.state==='error'));assert.equal(a.articles.length,1);const successful=a.sources.filter(s=>s.state==='ok').length,prior=calls;await retriever.retrieve(context);assert.equal(calls-prior,a.sources.length-successful);
 const empty=await createMarketNews({fetcher:async()=>new Response(feed(''))}).retrieve(context);assert.equal(empty.total,0);assert.deepEqual(empty.articles,[]);
});
test('caller cancellation stops news retrieval rather than converting it to a successful empty search',async()=>{
 const abort=new AbortController();let started;const begun=new Promise(r=>started=r),retriever=createMarketNews({fetcher:async(u,{signal})=>new Promise((resolve,reject)=>{started();signal.addEventListener('abort',()=>reject(signal.reason),{once:true});})});const pending=retriever.retrieve(context,{signal:abort.signal});await begun;abort.abort();await assert.rejects(pending,e=>e.name==='AbortError');
});
test('event timestamps, URLs and IDs derive from fetched evidence rather than model claims',()=>{
 const news=evidence(),parsed=JSON.parse(response(news));Object.assign(parsed.events[0],{time:1,url:'https://invented.test'});const r=parseRangeAnalysis(JSON.stringify(parsed),news,context);assert.equal(r.events[0].time,news.articles[0].publishedAt);assert.equal(r.events[0].sources[0].url,news.articles[0].url);assert.equal(r.events[0].timeBasis,'feed-publication');
 parsed.events.push({...parsed.events[0],sourceIds:['invented']});parsed.events.push(parsed.events[0]);const validated=parseRangeAnalysis(JSON.stringify(parsed),news,context);assert.equal(validated.events.length,1);assert(validated.warnings.length);assert.throws(()=>parseRangeAnalysis('not json',news,context));
 assert.equal(parseRangeAnalysis(JSON.stringify({summary:'No supporting events',events:[]}),{...news,articles:[]},context).events.length,0);
});
test('native web evidence needs an actually opened public URL and explicit date precision',()=>{
 const url='https://publisher.example/announcement',event={title:'Release',description:'Reported release',relevance:'Uncertain connection',sourceIds:[],verifiedSources:[{url,title:'Official release',publishedAt:'2026-12-03',precision:'date',excerpt:'Announcement'}]};const raw=JSON.stringify({summary:'Result',events:[event]});
 assert.equal(parseRangeAnalysis(raw,evidence(),context).events.length,0);
 const result=parseRangeAnalysis(raw,evidence(),context,{visitedURLs:new Set([url]),webSearches:2});assert.equal(result.events[0].time,Date.parse('2026-12-03T00:00:00Z')/1000);assert.equal(result.events[0].precision,'date');assert.equal(result.events[0].sources[0].evidence,'native-web');assert.equal(result.news.webSearches,2);
 event.verifiedSources[0].publishedAt='2026-12-03T13:00:00';assert.equal(parseRangeAnalysis(JSON.stringify({summary:'Result',events:[event]}),evidence(),context,{visitedURLs:new Set([url])}).events.length,0);
 assert.match(rangeAnalysisPrompt(context,evidence(),{nativeWeb:true}),/原生网页搜索/);
 event.sourceIds=[evidence().articles[0].id];assert.equal(parseRangeAnalysis(JSON.stringify({summary:'Result',events:[event]}),evidence(),context).events.length,0,'an invalid claimed web source must not fall back to an unrelated RSS timestamp');
});
test('native news drawings preserve evidence across JSON restoration and scope updates do not remove other drawings',()=>{
 const news=evidence(),result={...parseRangeAnalysis(response(news),news,context),body:'Research',generatedAt:new Date().toISOString(),drawingId:context.drawingId,selection:context.selection};result.events[0].price=100;
 const selected=createDrawing('airange',{id:context.drawingId,paneId:'price',anchors:[{time:from*1000,price:100},{time:to*1000,price:100}]}).serialize(),other=createDrawing('trendline',{id:'other',paneId:'price',anchors:[{time:from*1000,price:10},{time:to*1000,price:11}]}).serialize();const doc={version:1,drawings:[selected,other]};
 const updates=rangeAnnotationUpdates(doc,result,createDrawing);assert.equal(updates.length,2);assert(!updates.some(d=>d.id==='other'));assert.deepEqual(doc.drawings[1],other);const marker=updates.find(d=>d.type==='ainews'),restored=deserializeDrawing(JSON.parse(JSON.stringify(marker)));assert.deepEqual(restored.serialize(),marker);assert.equal(marker.anchors[0].time,result.events[0].time*1000);assert.equal(marker.props.event.sources[0].url,news.articles[0].url);
 const projector={width:800,height:500,barMs:3600000,xOf:t=>(t/1000-from)/(to-from)*800,yOf:p=>p,paneIdAtY:()=> 'price',pxToPoint:(x,y)=>({time:x,price:y})};assert(restored.shapes(shapeContext(restored.shapeData(projector),projector)).some(s=>s.kind==='text'));
 assert.equal(rangeAnnotationUpdates({drawings:[...doc.drawings,marker]},result,createDrawing).filter(d=>d.type==='ainews').length,0);assert.throws(()=>rangeAnnotationUpdates({drawings:[]},result,createDrawing),/删除/);assert.throws(()=>rangeAnnotationUpdates({drawings:[{...selected,anchors:[{time:from*1000-1},{time:to*1000+100}]}]},result,createDrawing),/修改/);assert.equal(validNewsURL('javascript:alert(1)'),null);
});
