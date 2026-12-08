import {createHash} from 'node:crypto';
export const normalizedText=value=>String(value||'').normalize('NFKC').replace(/[\u2018\u2019]/g,"'").replace(/[\u201c\u201d]/g,'"').replace(/\s+/g,' ').trim();
const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',ndash:'–',mdash:'—',rsquo:'’',lsquo:'‘',ldquo:'“',rdquo:'”'};
const decode=s=>s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi,(raw,x)=>{if(x[0]!=='#')return entities[x]??raw;const n=x[1].toLowerCase()==='x'?parseInt(x.slice(2),16):Number(x.slice(1));return n>0&&n<=0x10ffff?String.fromCodePoint(n):' ';});
const plain=s=>normalizedText(decode(s.replace(/<!--[^]*?-->/g,' ').replace(/<(script|style|nav|footer|header|aside)\b[^>]*>[^]*?<\/\1\s*>/gi,' ').replace(/<[^>]*>/g,' ')));
const attrs=tag=>Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)].map(m=>[m[1].toLowerCase(),decode(m[2]??m[3]??m[4])]));
export function publicNewsURL(raw){let u;try{u=new URL(raw);}catch{throw Error('新闻链接无效');}const host=u.hostname.replace(/^\[|\]$/g,'').toLowerCase();if(!['https:','http:'].includes(u.protocol)||u.username||u.password||u.port||!host.includes('.')||host==='localhost'||host.endsWith('.local')||host.endsWith('.localhost')||/^[\d.]+$/.test(host)||host.includes(':'))throw Error('新闻来源必须是公开网站链接');u.hash='';return u.href;}
export function publicationTime(value){
 if(typeof value!=='string')return null;const raw=value.trim();const m=/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?$/.exec(raw);if(!m)return null;
 const [year,month,day]=m.slice(1,4).map(Number),check=new Date(Date.UTC(year,month-1,day));if(check.getUTCFullYear()!==year||check.getUTCMonth()!==month-1||check.getUTCDate()!==day||m[4]&&(+m[4]>23||+m[5]>59||+(m[6]||0)>59))return null;
 const time=Date.parse(m[4]?raw:raw+'T00:00:00Z')/1000;return Number.isFinite(time)?{publishedAt:time,precision:m[4]?'second':'date',raw}:null;
}
const englishDate=text=>{const m=/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(20\d{2})\b/i.exec(text);if(!m)return null;const month=['january','february','march','april','may','june','july','august','september','october','november','december'].indexOf(m[1].toLowerCase())+1;return publicationTime(`${m[3]}-${String(month).padStart(2,'0')}-${m[2].padStart(2,'0')}`);};
export function extractArticle(html,url,{fetchedAt=new Date().toISOString()}={}){
 url=publicNewsURL(url);const metadata=[];let title='';
 for(const m of html.matchAll(/<meta\b[^>]*>/gi)){const a=attrs(m[0]),key=(a.property||a.name||a.itemprop||'').toLowerCase();if(key==='og:title')title=a.content||'';if(['article:published_time','datepublished','pubdate','publishdate','date','parsely-pub-date','dc.date.issued'].includes(key)){const t=publicationTime(a.content);if(t)metadata.push({...t,field:key});}}
 for(const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([^]*?)<\/script>/gi)){try{
  const walk=(v,depth=0)=>{if(!v||typeof v!=='object'||depth>12)return;if(Array.isArray(v)){v.slice(0,100).forEach(x=>walk(x,depth+1));return;}const types=[].concat(v['@type']||[]);if(types.some(t=>/Article|NewsArticle|Report|BlogPosting/.test(t))){const t=publicationTime(v.datePublished);if(t)metadata.push({...t,field:'JSON-LD datePublished'});title=title||v.headline||'';}if(v['@graph'])walk(v['@graph'],depth+1);};walk(JSON.parse(m[1]));
 }catch{}}
 // Only publication-labelled time elements qualify; never use dateModified or arbitrary dates in paragraphs.
 for(const m of html.matchAll(/<time\b([^>]*)>([^]*?)<\/time>/gi)){const a=attrs(m[1]);if(/modif|updat/i.test(m[1]))continue;if(!/publish|pubdate|datepublished/i.test(m[1]))continue;const t=publicationTime(a.datetime)||englishDate(plain(m[2]));if(t)metadata.push({...t,field:'publication time element'});}
 let body=html.match(/<article\b[^>]*>([^]*?)<\/article>/i)?.[1]||html.match(/<main\b[^>]*>([^]*?)<\/main>/i)?.[1]||html.match(/<body\b[^>]*>([^]*?)<\/body>/i)?.[1]||html;
 title=plain(String(title||html.match(/<h1\b[^>]*>([^]*?)<\/h1>/i)?.[1]||html.match(/<title\b[^>]*>([^]*?)<\/title>/i)?.[1]||''));
 // Federal Reserve releases publish date and embargo/release time separately. EDT/EST is explicit, never inferred from the host timezone.
 if(new URL(url).hostname==='www.federalreserve.gov'){
  const date=englishDate(plain(html.match(/<p\b[^>]*class=["']article__time["'][^>]*>([^]*?)<\/p>/i)?.[1]||'')),release=plain(html.match(/<p\b[^>]*class=["']releaseTime["'][^>]*>([^]*?)<\/p>/i)?.[1]||'');
  if(date){const tm=/For release at (\d{1,2}):(\d{2})\s*([ap])\.?m\.?\s+(EDT|EST)/i.exec(release);const t=tm?publicationTime(`${date.raw}T${String(+tm[1]%12+(tm[3].toLowerCase()==='p'?12:0)).padStart(2,'0')}:${tm[2]}:00${tm[4].toUpperCase()==='EDT'?'-04:00':'-05:00'}`):date;if(t)metadata.push({...t,field:'Federal Reserve article__time + releaseTime'});}
 }
 const text=plain(body);if(!title||text.length<250||/^(just a moment|access denied|robot check|please verify)/i.test(title))throw Error('未读取到新闻正文');
 const seconds=metadata.filter(t=>t.precision==='second'),dates=metadata.filter(t=>t.precision==='date'),valid=seconds.length?seconds:dates;
 if(!valid.length)throw Error('原文缺少可独立核验的发布时间');
 if(new Set(valid.map(t=>t.publishedAt)).size>1)throw Error('原网页发布时间字段相互冲突');const published=valid[0];
 // A date-only field may use the source's local date; it must agree with the explicit offset's calendar date.
 if(seconds.length&&dates.some(d=>!seconds.some(s=>s.raw.slice(0,10)===d.raw)))throw Error('原网页日期与发布时间不一致');
 return {id:'article_'+createHash('sha256').update(url).digest('hex').slice(0,24),url,title,publisher:new URL(url).hostname,...published,publicationEvidence:metadata.map(t=>({field:t.field,raw:t.raw})),body:text.slice(0,24000),bodyTruncated:text.length>24000,bodyLength:text.length,contentHash:createHash('sha256').update(text).digest('hex'),fetchedAt,evidence:'article-body',timeBasis:'source-publication-field'};
}
export async function readArticleCandidates(candidates,{signal,readPage,selection,onProgress=()=>{}}={}){
 const articles=[],failures=[],seen=new Set();const urls=candidates.slice(0,10).flatMap(c=>{try{const url=publicNewsURL(c.url);if(seen.has(url))return [];seen.add(url);return [url];}catch{return [];}});
 // Bound concurrent reads so cancellation and rate limits remain predictable.
 for(let i=0;i<urls.length;i+=3){const batch=await Promise.all(urls.slice(i,i+3).map(async url=>{try{signal?.throwIfAborted();const page=await readPage(url,{signal});const article=extractArticle(page.html,page.url);if(article.publishedAt<selection.from||article.publishedAt>selection.to)throw Error('原文发布时间位于所选区间之外');return {article};}catch(e){signal?.throwIfAborted();return {failure:{url,reason:e.message}};}}));for(const r of batch){if(r.article&&!articles.some(a=>a.id===r.article.id))articles.push(r.article);else if(r.failure)failures.push(r.failure);}onProgress(`已读取并核对 ${articles.length} 篇新闻原文`);}
 return {articles,failures,attempted:urls.length};
}
