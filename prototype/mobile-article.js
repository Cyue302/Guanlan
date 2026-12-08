import {publicNewsURL,readArticleCandidates as readCandidates} from '../article-core.mjs';
export {normalizedText,extractArticle,publicationTime,publicNewsURL} from '../article-core.mjs';
export async function fetchNewsPage(raw,{signal,fetcher=globalThis.fetch,maxBytes=2000000}={}){
 let url=publicNewsURL(raw);const bounded=AbortSignal.any([signal||new AbortController().signal,AbortSignal.timeout(15000)]);
 for(let n=0;n<4;n++){
  const r=await fetcher(url,{redirect:'manual',headers:{Accept:'text/html,application/xhtml+xml'},signal:bounded,maxBytes});
  if([301,302,303,307,308].includes(r.status)){const next=r.headers.get('location');await r.body?.cancel();if(!next)throw Error('原文重定向缺少目标');url=publicNewsURL(new URL(next,url).href);continue;}
  if(!r.ok||!/text\/html|application\/xhtml\+xml/i.test(r.headers.get('content-type')||''))throw Error('原文网站未返回有效 HTML');
  const html=await r.text();if(new TextEncoder().encode(html).length>maxBytes)throw Error('原文页面超过读取限制');return {html,url};
 }
 throw Error('原文重定向次数过多');
}
export const readArticleCandidates=(candidates,options={})=>readCandidates(candidates,{...options,readPage:options.readPage||fetchNewsPage});
