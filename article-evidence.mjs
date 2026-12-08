import {lookup} from 'node:dns/promises';
import {isIP} from 'node:net';
import https from 'node:https';
import http from 'node:http';
import {publicNewsURL,readArticleCandidates as readCandidates} from './article-core.mjs';
export {normalizedText,publicNewsURL,publicationTime,extractArticle} from './article-core.mjs';

export function publicAddress(ip){
 if(isIP(ip)===4){const [a,b]=ip.split('.').map(Number);return !(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&(b===168||b===0)||a===100&&b>=64&&b<=127||a===198&&(b===18||b===19));}
 return isIP(ip)===6&&/^[23][0-9a-f]{3}:/i.test(ip)&&!/^2001:(?:0:|db8:)/i.test(ip);
}
async function resolveNewsHost(host,options){
 const addresses=await lookup(host,options);
 // Some local VPNs return benchmark-range synthetic IPs. Resolve the public name independently,
 // then pin the real public address; never treat the synthetic/private address as public.
 if(addresses.length&&addresses.every(a=>a.family===4&&/^198\.(18|19)\./.test(a.address))){
  const r=await fetch('https://dns.google/resolve?'+new URLSearchParams({name:host,type:'A'}),{signal:AbortSignal.timeout(8000),redirect:'error',headers:{Accept:'application/dns-json'}});
  if(!r.ok)throw Error('无法核验新闻网站的公开地址');const text=await r.text();if(text.length>64000)throw Error('DNS 响应过大');const result=JSON.parse(text);return (result.Answer||[]).filter(a=>a.type===1).map(a=>({address:a.data,family:4}));
 }
 return addresses;
}
/** Each redirect is revalidated and DNS is pinned to its checked address. No cookies or account headers. */
export async function fetchNewsPage(raw,{signal,resolver=resolveNewsHost,maxBytes=2000000}={}){
 const bounded=signal?AbortSignal.any([signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000);let url=publicNewsURL(raw);
 for(let hop=0;hop<4;hop++){
  bounded.throwIfAborted();const u=new URL(url),addresses=await resolver(u.hostname,{all:true});bounded.throwIfAborted();if(!addresses.length||addresses.some(a=>!publicAddress(a.address)))throw Error('新闻网站解析到了非公开地址');
  const a=addresses[0],result=await new Promise((resolve,reject)=>{
   const req=(u.protocol==='https:'?https:http).get(u,{signal:bounded,agent:false,lookup:(host,opts,cb)=>opts?.all?cb(null,[a]):cb(null,a.address,a.family),headers:{Accept:'text/html,application/xhtml+xml','Accept-Encoding':'identity','User-Agent':'Mozilla/5.0 (compatible; GuanlanResearch/0.8)'}},res=>{
    if([301,302,303,307,308].includes(res.statusCode)){res.resume();resolve({redirect:res.headers.location});return;}
    if(res.statusCode!==200){res.resume();reject(Error(`原文网站返回 HTTP ${res.statusCode}`));return;}
    if(!/text\/html|application\/xhtml\+xml/i.test(res.headers['content-type']||'')){res.resume();reject(Error('原文不是可读取的 HTML 页面'));return;}
    const chunks=[];let size=0;res.on('data',chunk=>{size+=chunk.length;if(size>maxBytes){res.destroy();reject(Error('原文页面超过读取限制'));}else chunks.push(chunk);});res.on('error',reject);res.on('end',()=>resolve({html:Buffer.concat(chunks).toString('utf8'),url}));
   });req.on('error',reject);
  });
  if(result.redirect){url=publicNewsURL(new URL(result.redirect,url).href);continue;}if(!result.html)throw Error('原文重定向缺少目标');return result;
 }
 throw Error('原文重定向次数过多');
}
export function readArticleCandidates(candidates,options={}){return readCandidates(candidates,{...options,readPage:options.readPage||fetchNewsPage});}
