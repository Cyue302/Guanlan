import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {publicNewsURL,publicAddress,publicationTime,extractArticle,readArticleCandidates,fetchNewsPage} from '../article-evidence.mjs';
import {parseRangeAnalysis} from '../range-analysis.mjs';
import {collectArticleEvidence} from '../news-analysis.mjs';
import {createAIService} from '../ai-service.mjs';
const url='https://publisher.example/announcement';
const body='The board announced a new investment programme after its scheduled meeting. '+ 'This statement reports the decision and its intended implementation. '.repeat(6);
const html=(date='2026-12-03T14:00:00-05:00',extra='')=>`<html><head><meta property="og:title" content="Board announces investment"><meta property="article:published_time" content="${date}">${extra}</head><body><article><h1>Board announces investment</h1><p>${body}</p></article><footer>Updated on December 6, 2026</footer></body></html>`;
const context={kind:'chart-range',drawingId:'range',selection:{from:Date.parse('2026-12-01')/1000,to:Date.parse('2026-12-06')/1000,symbol:'TEST',timeframe:'1h'}};
const rss={articles:[],sources:[],total:0,limited:false};
const output=value=>({code:0,stdout:JSON.stringify({event:'result',result:{status:'SUCCESS',response:JSON.stringify(value),denied_actions:[]}})});
const answer=a=>({summary:'Summary',events:[{title:'Board announces investment',description:'A programme was announced',relevance:'The relation to price is uncertain',sourceIds:[a.id],verifiedSources:[],evidenceQuotes:[{sourceId:a.id,quote:'The board announced a new investment programme after its scheduled meeting.'}],sentiment:0}],unexplained:[]});

test('public article reader rejects credentials, local hosts, IP literals and nonpublic DNS including redirects',async()=>{
 for(const u of ['file:///etc/passwd','http://localhost/x','http://127.0.0.1/a','https://[::1]/','https://a.local/x','https://user:pass@example.org/a','https://example.org:8080/a'])assert.throws(()=>publicNewsURL(u));
 for(const ip of ['127.0.0.1','10.0.0.2','172.16.0.1','192.168.1.1','169.254.169.254','198.18.1.1','::1','::ffff:127.0.0.1','fc00::1','2001:db8::1'])assert.equal(publicAddress(ip),false,ip);
 assert(publicAddress('8.8.8.8'));assert(publicAddress('2606:4700::1'));assert.equal(publicNewsURL(url+'#section'),url);
 await assert.rejects(fetchNewsPage(url,{resolver:async()=>[{address:'127.0.0.1',family:4}]}),/非公开/);
});
test('publication parsing requires a real calendar date and explicit timezone for exact timestamps',()=>{
 assert.equal(publicationTime('2026-12-03T14:00:00-05:00').publishedAt,Date.parse('2026-12-03T19:00:00Z')/1000);
 for(const invalid of ['2026-02-30','2025-02-29','2026-12-03T14:00:00','2026-12-03T24:20:00Z','yesterday'])assert.equal(publicationTime(invalid),null);
 assert.equal(publicationTime('2024-02-29').precision,'date');
});
test('original-page evidence excludes updated dates and keeps publication fields, body hash and original title',()=>{
 const a=extractArticle(html(undefined,'<meta property="article:modified_time" content="2026-12-05T12:00:00Z">'),url);
 assert.equal(a.publishedAt,Date.parse('2026-12-03T19:00:00Z')/1000);assert.equal(a.evidence,'article-body');assert.equal(a.title,'Board announces investment');assert.equal(a.contentHash.length,64);assert(!a.body.includes('Updated on'));assert.equal(a.publicationEvidence[0].field,'article:published_time');
 assert.throws(()=>extractArticle(html().replace('article:published_time','article:modified_time'),url),/缺少/);
 assert.throws(()=>extractArticle(html(undefined,'<meta itemprop="datePublished" content="2026-12-04T14:00:00-05:00">'),url),/冲突/);
});
test('JSON-LD and date-only publications keep source precision; Fed release timezone is independent of local machine',()=>{
 const json='<script type="application/ld+json">'+JSON.stringify({'@graph':[{'@type':'NewsArticle',datePublished:'2026-12-03',dateModified:'2026-12-05'}]})+'</script>';
 const a=extractArticle(html('invalid',json),url);assert.equal(a.precision,'date');assert.equal(a.publishedAt,Date.parse('2026-12-03')/1000);
 const fed=html('invalid').replace('<article>','<article><p class="article__time">September 17, 2025</p><p class="releaseTime">For release at 2:00 p.m. EDT</p>');const b=extractArticle(fed,'https://www.federalreserve.gov/newsevents/pressreleases/monetary20250917a.htm');assert.equal(b.publishedAt,1758132000);assert.equal(b.precision,'second');
});
test('reading failures and out-of-range dates are disclosed; failed pages never silently become RSS evidence',async()=>{
 const news=await collectArticleEvidence(JSON.stringify({articles:[{url},{url:'https://blocked.example/a'},{url:'https://old.example/a'}]}),rss,context,{readPage:async u=>{if(u.includes('blocked'))throw Error('HTTP 403');return {url:u,html:html(u.includes('old')?'2025-01-01':undefined)};}});
 assert.equal(news.articles.length,1);assert.equal(news.readFailures.length,2);assert.equal(news.readAttempted,3);assert(news.readFailures.some(f=>f.reason.includes('区间之外')));
 const abort=new AbortController();abort.abort();await assert.rejects(readArticleCandidates([{url}],{signal:abort.signal,selection:context.selection}),e=>e.name==='AbortError');
});
test('article-backed markers use server publication times and only accept exact per-source body quotes',()=>{
 const a=extractArticle(html(),url),news={...rss,articles:[a],readFailures:[],readAttempted:1};const input=answer(a);input.events[0].time=1;
 const result=parseRangeAnalysis(JSON.stringify(input),news,context,{requireFullText:true,visitedURLs:new Set([url])});const e=result.events[0];assert.equal(e.time,a.publishedAt);assert.equal(e.timeBasis,'source-publication-field');assert.equal(e.sources[0].contentHash,a.contentHash);assert.equal(e.sources[0].excerpt,input.events[0].evidenceQuotes[0].quote);assert.equal(e.sources[0].body,undefined);
 input.events[0].evidenceQuotes[0].quote='A different statement fabricated by the model';assert.equal(parseRangeAnalysis(JSON.stringify(input),news,context,{requireFullText:true}).events.length,0);
 input.events[0].evidenceQuotes[0].quote=a.title;assert.equal(parseRangeAnalysis(JSON.stringify(input),news,context,{requireFullText:true}).events.length,0,'title alone must not count as body evidence');
});
test('compatible API models receive actual original bodies and marker timestamps without native tool dependencies',async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'api-article-test-')),a=extractArticle(html(),url);let request;
 const service=createAIService({storagePath:path.join(dir,'settings.json'),searchNews:async()=>rss,searchOriginals:async()=>({...rss,articles:[a],readFailures:[],readAttempted:1}),fetcher:async(u,o)=>{request=JSON.parse(o.body);return new Response(JSON.stringify({output_text:JSON.stringify(answer(a))}));}});
 t.after(async()=>{await service.close();await rm(dir,{recursive:true,force:true});});await service.save({provider:'api',api:{model:'fixture'}});const job=await service.start({prompt:'Analyze originals',context}),done=await service.wait(job.id);assert.equal(done.state,'completed');assert(request.input[0].content.includes(body.trim()));assert.equal(done.result.events[0].time,a.publishedAt);assert.equal(done.result.news.readMode,'server-original-body');
});
test('shared original search decodes actual publisher URLs, filters dates and records index failures',async()=>{
 const {searchOriginalArticles}=await import('../news-analysis.mjs');let actual;
 const feed=`<rss><channel><item><title>Announcement</title><link>https://www.bing.com/news/apiclick.aspx?url=${encodeURIComponent(url)}</link><pubDate>Thu, 03 Dec 2026 19:00:00 GMT</pubDate></item></channel></rss>`;
 const result=await searchOriginalArticles(context,rss,{fetcher:async()=>new Response(feed),readPage:async u=>{actual=u;return {url:u,html:html()};}});assert.equal(actual,url);assert.equal(result.articles.length,1);assert(result.sources.every(s=>s.state==='ok'));assert.equal(result.articles[0].evidence,'article-body');
});
