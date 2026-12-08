import {HttpsProxyAgent} from 'https-proxy-agent';
import {getProxyForUrl} from 'proxy-from-env';
// ws does not use Node's fetch proxy dispatcher. Keep the same NO_PROXY policy.
export function createProxyAgent(target){
 const url=new URL(target);url.protocol=url.protocol==='wss:'?'https:':url.protocol==='ws:'?'http:':url.protocol;
 const proxy=getProxyForUrl(url.href);if(!proxy)return undefined;
 if(!/^https?:\/\//i.test(proxy))throw Error('WebSocket 代理须使用 HTTP 或 HTTPS CONNECT');
 return new HttpsProxyAgent(proxy,{timeout:10000});
}
