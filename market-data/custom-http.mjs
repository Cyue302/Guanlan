import {MarketError} from './common.mjs';

const fail=message=>{throw new MarketError('CUSTOM_CONFIG',message,400);};
const localHost=h=>h==='localhost'||h==='[::1]'||(/^\d+\.\d+\.\d+\.\d+$/.test(h)&&(/^(127|10)\./.test(h)||/^192\.168\./.test(h)||/^172\.(1[6-9]|2\d|3[01])\./.test(h)))||(/^\[(?:fc|fd)[a-f0-9:]+\]$/i.test(h))||h.endsWith('.local');
export function normalizeCustomEndpoint(baseURL,path,allowInsecureLocal){
  let base;try{base=new URL(baseURL);}catch{fail('baseURL 必须是完整 HTTP(S) 地址');}
  if(!['http:','https:'].includes(base.protocol)||base.username||base.password||base.search||base.hash||base.pathname!=='/')fail('baseURL 只能包含协议、主机与端口；路径另填，禁止 URL 内含密钥');
  if(/^169\.254\./.test(base.hostname)||base.hostname==='metadata.google.internal'||base.hostname==='[::]')fail('不支持此主机');
  if(base.protocol==='http:'&&!(allowInsecureLocal===true&&localHost(base.hostname)))fail('远端接口必须 HTTPS；本机/私有局域网 HTTP 需明确勾选允许');
  if(typeof path!=='string'||path.length>300||/[\x00-\x1f?#\\]/.test(path)||!path.startsWith('/')||path.startsWith('//'))fail('path 必须是同一主机下的绝对路径，不含查询或片段');
  const endpoint=new URL(path,base);if(endpoint.origin!==base.origin)fail('接口路径不得更改主机');
  return {baseURL:base.origin,path:endpoint.pathname};
}
async function boundedJSON(response){
  if(Number(response.headers.get('content-length'))>4_000_000)throw new MarketError('CUSTOM_SIZE','第三方响应超出 4MB 限制');
  const reader=response.body?.getReader();if(!reader)throw new MarketError('CUSTOM_FORMAT','第三方没有返回 JSON 正文');let size=0;const chunks=[];
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4_000_000){await reader.cancel();throw new MarketError('CUSTOM_SIZE','第三方响应超出 4MB 限制');}chunks.push(value);}}catch(e){if(e instanceof MarketError)throw e;throw new MarketError('CUSTOM_NETWORK','第三方响应中断或超时');}
  try{return JSON.parse(await new Blob(chunks).text());}catch{throw new MarketError('CUSTOM_FORMAT','第三方没有返回有效 JSON');}
}
export async function requestCustomJSON(config,url,{signal,secret='',fetcher=fetch,authenticate=true}={}){
  const headers={Accept:'application/json'};
  if(authenticate&&config.auth.type!=='none'){
    if(new URL(url).origin!==new URL(config.baseURL).origin)throw new MarketError('CUSTOM_AUTH_ORIGIN','搜索认证只能用于行情接口的同一主机',400);
    if(!secret)throw new MarketError('CUSTOM_AUTH_MISSING','此来源尚未设置认证密钥',400);
    headers[config.auth.headerName]=config.auth.type==='bearer'?`Bearer ${secret}`:secret;
  }
  const timeout=AbortSignal.timeout(config.timeoutMs),requestSignal=signal?AbortSignal.any([signal,timeout]):timeout;
  let response;try{response=await fetcher(url,{method:'GET',headers,redirect:'manual',signal:requestSignal});}catch{throw new MarketError(requestSignal.aborted?'CUSTOM_TIMEOUT':'CUSTOM_NETWORK',requestSignal.aborted?'第三方请求超时或已取消':'第三方连接失败，未返回上游错误正文');}
  if(response.status>=300&&response.status<400)throw new MarketError('CUSTOM_REDIRECT','第三方接口重定向被拒绝；请配置最终地址，密钥不会发送到新地址');
  if(!response.ok)throw new MarketError('CUSTOM_HTTP',`第三方接口返回 HTTP ${response.status}；请检查地址、权限和配额`);
  return boundedJSON(response);
}
