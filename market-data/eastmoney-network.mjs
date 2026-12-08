import {MarketError} from './common.mjs';
const allowedHosts=new Set(['push2his.eastmoney.com','push2.eastmoney.com','push2delay.eastmoney.com']);
export function eastmoneyNetworkError(error){
  if(error instanceof MarketError)return error;
  const code=error?.cause?.code||error?.code;
  if(error?.name==='TimeoutError'||['ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'].includes(code))return new MarketError('EASTMONEY_TIMEOUT','Eastmoney 请求超时');
  if(['UND_ERR_SOCKET','ECONNRESET','EPIPE'].includes(code))return new MarketError('EASTMONEY_CONNECTION_CLOSED','Eastmoney 对端关闭了连接，可能触发访问频率限制');
  return new MarketError('EASTMONEY_NETWORK','Eastmoney 网络连接失败');
}
async function limitedBody(response){
  if(!response.body)return '';
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>8_000_000){await reader.cancel();throw new MarketError('EASTMONEY_SIZE','Eastmoney 响应过大');}chunks.push(value);}}finally{reader.releaseLock();}
  return new Blob(chunks).text();
}
// One serial queue for history, quotes, charts and background tasks. A rejected
// connection pauses the whole provider; polling does not extend the cooldown.
export function createEastmoneyRequester({fetcher=(...args)=>fetch(...args),sleep=ms=>new Promise(r=>setTimeout(r,ms)),now=Date.now,minInterval=3000}={}){
  let gate=Promise.resolve(),lastStart=-Infinity,waiting=0,blockedUntil=0,failures=0;
  const pending=new Map();
  const cooldownError=()=>{const seconds=Math.ceil((blockedUntil-now())/1000),e=new MarketError('EASTMONEY_COOLDOWN',`Eastmoney 暂停请求中，${seconds} 秒后再试`,429);e.retryAfterSeconds=seconds;return e;};
  function block(failure,minimum=0){failures++;const seconds=Math.max(minimum,Math.min(900,60*2**Math.min(failures-1,4)));blockedUntil=now()+seconds*1000;failure.retryAfterSeconds=Math.ceil(seconds);failure.message+=`；已暂停该来源请求 ${Math.ceil(seconds)} 秒`;return failure;}
  return async function request(input,{timeout=7000,headers={}}={}){
    const url=new URL(input);url.searchParams.sort();
    if(url.protocol!=='https:'||!allowedHosts.has(url.hostname)||url.port||url.username||url.password||!['/api/qt/stock/get','/api/qt/stock/kline/get'].includes(url.pathname))throw new MarketError('EASTMONEY_ENDPOINT','不支持的 Eastmoney 请求地址',400);
    const key=JSON.stringify([url.href,[...new Headers(headers)].sort()]);
    const existing=pending.get(key);if(existing)return (await existing).clone();
    if(blockedUntil>now())throw cooldownError();
    if(waiting>=8)throw new MarketError('EASTMONEY_BUSY','Eastmoney 请求队列已满，请稍后重试',429);
    waiting++;const queuedAt=now();
    const work=gate.then(async()=>{
      if(blockedUntil>now())throw cooldownError();
      if(now()-queuedAt>25000)throw new MarketError('EASTMONEY_BUSY','Eastmoney 请求排队较久，请稍后重试',429);
      const delay=lastStart+minInterval-now();if(delay>0)await sleep(delay);
      if(blockedUntil>now())throw cooldownError();lastStart=now();
      try{
        const response=await fetcher(url,{headers,redirect:'manual',signal:AbortSignal.timeout(timeout)});
        if([403,429,502,503,504].includes(response.status)){
          const value=response.headers.get('retry-after'),seconds=value===null?0:/^\d+$/.test(value)?Number(value):Math.max(0,(Date.parse(value)-now())/1000);
          await response.body?.cancel();
          throw block(new MarketError(response.status===429?'RATE_LIMIT':'EASTMONEY_HISTORY_HTTP',`Eastmoney 返回 HTTP ${response.status}`,response.status===429?429:502),Number.isFinite(seconds)?seconds:0);
        }
        const body=await limitedBody(response);if(response.ok)failures=0;
        return new Response([204,205,304].includes(response.status)?null:body,{status:response.status,headers:response.headers});
      }catch(error){
        if(error instanceof MarketError)throw error;
        throw block(eastmoneyNetworkError(error));
      }
    });
    gate=work.catch(()=>{});pending.set(key,work);
    try{return (await work).clone();}finally{waiting--;if(pending.get(key)===work)pending.delete(key);}
  };
}
export const eastmoneyRequest=createEastmoneyRequester();
