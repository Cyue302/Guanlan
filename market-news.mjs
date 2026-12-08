import {createHash} from 'node:crypto';

export class NewsError extends Error{constructor(code,message){super(message);this.code=code;}}
const text=(value,max=3000)=>typeof value==='string'?value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/<[^>]*>/g,'').replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(all,key)=>{if(key[0]==='#'){const n=key[1].toLowerCase()==='x'?parseInt(key.slice(2),16):Number(key.slice(1));return n>0&&n<=0x10ffff?String.fromCodePoint(n):'';}return {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '}[key.toLowerCase()]||all;}).replace(/<[^>]*>/g,'').trim().slice(0,max):'';
const tag=(xml,key)=>new RegExp(`<${key}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${key}>`,'i').exec(xml)?.[1]||'';
function publicURL(value){try{const u=new URL(value);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?u.href:'';}catch{return '';}}
export function parseNewsFeed(xml,{from,to}){
 if(typeof xml!=='string'||!/<rss\b/i.test(xml))throw new NewsError('NEWS_FORMAT','新闻接口未返回 RSS');
 const result=[];
 for(const match of xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)){
  const item=match[1],title=text(tag(item,'title'),400),url=publicURL(text(tag(item,'link'),3000)),publishedAt=Date.parse(text(tag(item,'pubDate'),100))/1000;
  if(!title||!url||!Number.isFinite(publishedAt)||publishedAt<from||publishedAt>to)continue;
  const publisher=text(tag(item,'source'),150),publisherURL=publicURL(text(/<source\b[^>]*url=["']([^"']+)/i.exec(item)?.[1],1000));
  result.push({id:createHash('sha256').update(url).digest('hex').slice(0,24),title,url,publisher,publisherURL,publishedAt,timeBasis:'feed-publication',precision:'second',evidence:'headline',summary:text(tag(item,'description'),1500)});
 }
 return [...new Map(result.map(r=>[r.id,r])).values()].sort((a,b)=>a.publishedAt-b.publishedAt);
}
const day=seconds=>new Date(seconds*1000).toISOString().slice(0,10);
export function newsQueries(context){
 const s=context?.selection,from=Number(s?.from),to=Number(s?.to);
 if(!s||!Number.isFinite(from)||!Number.isFinite(to)||from<0||to<=from||to-from>3660*86400||typeof s.symbol!=='string'||s.symbol.length>100)throw new NewsError('NEWS_RANGE','新闻研究需要有效品种及不超过十年的时间区间');
 const symbol=s.symbol.split(':').at(-1),known={BTCUSDT:'Bitcoin',ETHUSDT:'Ethereum',SOLUSDT:'Solana',BNBUSDT:'Binance BNB',SPX:'S&P 500',XAUUSD:'gold',CSI300:'沪深300',HSI:'恒生指数',WTI:'oil',DXY:'US dollar'};
 const clean=v=>String(v||'').replace(/[^\p{L}\p{N} .&/-]/gu,' ').replace(/\s+/g,' ').trim().slice(0,100);
 const name=clean(s.name),term=known[symbol]||(name&&name!==symbol?name:clean(symbol)),terms=[term];
 if(clean(symbol)!==term)terms.push(clean(symbol));
 const macro=/crypto|加密/.test(s.market||'')?'Bitcoin crypto regulation ETF':/指数|index/.test(s.market||'')?'central bank interest rates economy':/黄金|gold/i.test(term)?'Federal Reserve gold interest rates':`${term} announcement earnings`;
 const windows=[{term,from,to},...((context.waves||[]).slice(0,2).map(w=>({term,from:Math.max(from,w.from-86400),to:Math.min(to,w.to)}))),{term:terms[1]||macro,from,to}];
 return [...new Map(windows.filter(w=>w.term&&w.to>w.from).map(w=>{const q=`${w.term} after:${day(w.from-86400)} before:${day(w.to+86400)}`;return [q,{query:q,from,to,language:/[\u3400-\u9fff]/.test(w.term)?'zh':'en'}];})).values()].slice(0,4);
}
export function createMarketNews({fetcher=fetch,now=Date.now}={}){
 const cache=new Map();
 async function retrieve(context,{signal,onProgress=()=>{}}={}){
  const queries=newsQueries(context),articles=new Map(),sources=[];
  for(let i=0;i<queries.length;i++){
   signal?.throwIfAborted();const q=queries[i];onProgress(`检索相关消息 ${i+1}/${queries.length}`);
   try{
    const key=JSON.stringify(q);let value=cache.get(key);
    if(!value||now()-value.fetchedAt>300000){
     const params=new URLSearchParams({q:q.query,hl:q.language==='zh'?'zh-CN':'en-US',gl:q.language==='zh'?'CN':'US',ceid:q.language==='zh'?'CN:zh-Hans':'US:en'}),url=`https://news.google.com/rss/search?${params}`;
     const timeout=AbortSignal.timeout(12000),combined=signal?AbortSignal.any([signal,timeout]):timeout;
     let r;try{r=await fetcher(url,{headers:{Accept:'application/rss+xml, application/xml','User-Agent':'Mozilla/5.0'},redirect:'error',signal:combined});}catch{signal?.throwIfAborted();throw new NewsError('NEWS_NETWORK','新闻检索连接失败或超时');}
     if(!r.ok)throw new NewsError('NEWS_HTTP',`新闻接口返回 HTTP ${r.status}`);
     const reader=r.body.getReader(),chunks=[];let bytes=0;try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>2000000){await reader.cancel();throw new NewsError('NEWS_SIZE','新闻响应超过 2MB');}chunks.push(value);}}catch(e){if(e instanceof NewsError)throw e;signal?.throwIfAborted();throw new NewsError('NEWS_NETWORK','新闻响应读取失败');}
     value={articles:parseNewsFeed(await new Blob(chunks).text(),q),fetchedAt:now()};cache.set(key,value);if(cache.size>32)cache.delete(cache.keys().next().value);
    }
    for(const a of value.articles)articles.set(a.id,a);
    sources.push({provider:'Google News RSS',query:q.query,state:'ok',count:value.articles.length,fetchedAt:value.fetchedAt});
   }catch(e){signal?.throwIfAborted();sources.push({provider:'Google News RSS',query:q.query,state:'error',error:e instanceof NewsError?e.message:'新闻检索失败'});}
  }
  // Bound model input and distribute coverage across the selected interval.
  const sorted=[...articles.values()].sort((a,b)=>a.publishedAt-b.publishedAt),step=Math.max(1,sorted.length/40),selected=[];
  for(let i=0;i<sorted.length;i+=step)selected.push(sorted[Math.floor(i)]);
  return {articles:selected.slice(0,40),sources,total:sorted.length,limited:sorted.length>40,coverage:'新闻聚合返回的标题、摘要和报道发布时间；未抓取全文，报道时间不等于事件发生或首次公开时间。',retrievedAt:new Date(now()).toISOString()};
 }
 return {retrieve};
}
export const marketNews=createMarketNews();
