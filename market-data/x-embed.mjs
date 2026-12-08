import { MarketError, nowSeconds } from './common.mjs';
export function normalizeXPostURL(input) {
  if(typeof input!=='string'||input.length>2048)throw new MarketError('INVALID_POST_URL','请输入有效的 X/Twitter 帖子链接',400);
  let url;try{url=new URL(input);}catch{throw new MarketError('INVALID_POST_URL','帖子链接无效',400);}
  if(url.protocol!=='https:'||!['x.com','www.x.com','twitter.com','www.twitter.com'].includes(url.hostname)||url.username||url.password||url.port)throw new MarketError('INVALID_POST_URL','仅支持 https://x.com 或 twitter.com 的公开帖子链接',400);
  const match=/^\/(?:([A-Za-z0-9_]{1,15})\/status|i\/web\/status)\/([1-9]\d{0,24})\/?$/.exec(url.pathname);
  if(!match)throw new MarketError('INVALID_POST_URL','链接必须指向数字 ID 的单条公开帖子',400);
  return `https://twitter.com/${match[1]||'i/web'}/status/${match[2]}`;
}
export async function fetchXPost(input,{fetcher=fetch,signal}={}) {
  const url=normalizeXPostURL(input);
  const params=new URLSearchParams({url,omit_script:'1',dnt:'1',theme:'dark',lang:'zh-cn'});
  let endpoint=new URL(`https://publish.twitter.com/oembed?${params}`),data;
  // Twitter currently redirects its official endpoint to publish.x.com. Follow
  // only those two fixed HTTPS oEmbed hosts; never follow an arbitrary location.
  for(let redirects=0;redirects<3;redirects++){
    let response;try{response=await fetcher(endpoint,{redirect:'manual',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(12000)]):AbortSignal.timeout(12000),maxBytes:200000,headers:{Accept:'application/json','User-Agent':'Mozilla/5.0'}});}catch{throw new MarketError('POST_NETWORK','X 官方引用接口连接失败或超时');}
    if([301,302,303,307,308].includes(response.status)){
      const target=new URL(response.headers.get('location')||'',endpoint);
      if(target.protocol!=='https:'||!['publish.twitter.com','publish.x.com'].includes(target.hostname)||target.pathname!=='/oembed'||target.username||target.password||target.port)throw new MarketError('POST_REDIRECT','X 引用接口重定向到不受支持的地址');
      target.search=params.toString();endpoint=target;continue;
    }
    if(!response.ok)throw new MarketError('POST_UNAVAILABLE',`X 官方引用接口返回 HTTP ${response.status}；帖子可能不存在、受保护或暂不可用`,response.status===429?429:502);
    const raw=await response.text();if(raw.length>200000)throw new MarketError('POST_SIZE','X 引用接口响应过大');
    try{data=JSON.parse(raw);}catch{throw new MarketError('POST_FORMAT','X 官方引用接口返回无效数据');}break;
  }
  if(!data)throw new MarketError('POST_REDIRECT','X 官方引用接口重定向次数过多');
  // Returned as quoted source text; the UI must parse blockquote text, never execute HTML.
  const html=String(data.html||'').replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi,'').slice(0,100000);
  if(!/<blockquote\b/i.test(html))throw new MarketError('POST_UNAVAILABLE','官方 oEmbed 未返回帖子正文，帖子可能已删除、受保护或暂不可用');
  return {ok:true,url,html,authorName:String(data.author_name||''),authorUrl:String(data.author_url||''),provider:'X',fetchedAt:nowSeconds()};
}
