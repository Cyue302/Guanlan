import {installMobileSelects} from './mobile-select.js';
import {DeviceProfile,Filesystem,Share,LocalNotifications,SystemBars} from './mobile-native.js';
import {mobileChromeInsets} from './mobile-policy.js';
import {configureNativeStore,createNativeStoreFactory} from './native-store.js';
import {accountRegistry} from './account-registry.js';
import {createMobileAlerts} from './mobile-alerts.js';
import {createMobileRuntime} from './mobile-runtime.js';
import {createMobileMarket} from './mobile-market.js';
import {createMobileCustomSources} from './mobile-custom-sources.js';
import {createMobileTVAuth} from './mobile-tv-auth.js';
import {createMobileChatGPT} from './mobile-chatgpt.js';
import {createMobileAI} from './mobile-ai.js';

const closeSelects=installMobileSelects();
const browserFetch=globalThis.fetch.bind(globalThis);
const localURL=location.origin==='null'?`${location.protocol}//${location.host}`:location.origin;
const profile=await DeviceProfile.getProfile();
globalThis.GuanlanMobile={localURL,profile};
function applyProfile(value){
 globalThis.GuanlanMobile.profile=value;
 const root=document.documentElement,insets=mobileChromeInsets(value);
 root.dataset.nativePlatform=value.platform;
 root.dataset.mobileForm=value.foldable?(value.expanded?'expanded':'folded'):value.tablet?'tablet':'phone';
 for(const edge of ['top','right','bottom','left'])root.style.setProperty('--mobile-safe-'+edge,`${insets[edge]}px`);
 root.style.setProperty('--mobile-tab-bottom',`${insets.tabBottom}px`);
}
applyProfile(profile);
const syncSystemTheme=()=>{void SystemBars.setStyle({style:document.documentElement.dataset.theme==='light'?'LIGHT':'DARK'}).catch(()=>{});};
const themeObserver=new MutationObserver(syncSystemTheme);themeObserver.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});syncSystemTheme();
if(!crypto.subtle)throw Error('此 WebView 不支持安全账户加密，请更新系统');
// Requests carry credentials only to the original host. Native code enforces
// bounded response sizes and rejects redirects, including WebDAV redirects.
async function nativeFetch(input,options={}){
 const url=new URL(typeof input==='string'?input:input.url,localURL+'/');
 if(!['http:','https:'].includes(url.protocol)||url.origin===localURL)return browserFetch(input,options);
 const signal=options.signal,headers=Object.fromEntries(new Headers(options.headers||(input instanceof Request?input.headers:undefined)));signal?.throwIfAborted();
 const deadline=Math.min(900000,Math.max(1000,options.nativeTimeout||45000));
 const requestId=crypto.randomUUID();let removeAbort=()=>{},timer;
 const cancel=()=>{void DeviceProfile.cancelRequest({requestId}).catch(()=>{});};
 try{
  const operation=DeviceProfile.request({requestId,url:url.href,method:options.method||'GET',headers,...(options.body!=null?{data:String(options.body)}:{}),connectTimeout:15000,readTimeout:deadline,maxBytes:Math.min(64*1024*1024,options.maxBytes||64*1024*1024)});
  const cancelled=new Promise((_,reject)=>{const abort=()=>{cancel();reject(signal.reason||new DOMException('请求已取消','AbortError'));};if(signal){signal.addEventListener('abort',abort,{once:true});removeAbort=()=>signal.removeEventListener('abort',abort);}timer=setTimeout(()=>{cancel();reject(new DOMException('网络请求超时','TimeoutError'));},deadline);});
  const result=await Promise.race([operation,cancelled]);signal?.throwIfAborted();
  if(result.status>=300&&result.status<400&&options.redirect!=='manual')throw Error('服务器重定向已拒绝，请填写最终地址');
  const body=result.data==null?'':typeof result.data==='string'?result.data:JSON.stringify(result.data);
  if(new TextEncoder().encode(body).length>64*1024*1024)throw Error('响应超过 64 MiB');
  return new Response([204,205,304].includes(result.status)?null:body,{status:result.status,headers:result.headers});
 }finally{clearTimeout(timer);removeAbort();}
}
configureNativeStore(createNativeStoreFactory(DeviceProfile));
const registry=await accountRegistry();
let tv,market;
const customSources=createMobileCustomSources({fetcher:nativeFetch,onChange:()=>market?.invalidate()});
market=createMobileMarket({fetcher:nativeFetch,customSources,getTVSession:()=>tv.getSession()});
tv=createMobileTVAuth({bridge:DeviceProfile,fetcher:nativeFetch,verifyMarket:(symbol,session)=>market.verifyTV(symbol,session),onChanged:()=>market.invalidate()});
const chatgpt=createMobileChatGPT({bridge:DeviceProfile,fetcher:nativeFetch});
const ai=createMobileAI({fetcher:nativeFetch,chatgpt});
const alerts=createMobileAlerts({market,notifications:LocalNotifications});
const runtime=createMobileRuntime({registry,market,tv,ai,customSources,alerts,fetcher:nativeFetch,localURL});
globalThis.fetch=runtime.fetch;
const profileListener=await DeviceProfile.addListener('profileChanged',next=>{applyProfile(next);dispatchEvent(new Event('resize'));});
// WKWebView cannot use HTML's download attribute. Share only files the user
// explicitly exports; the cache copy is removed after the native sheet closes.
const click=HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click=function(){
 if(!this.download||!this.href.startsWith('blob:'))return click.call(this);
 const href=this.href,name=this.download.replace(/[^\p{L}\p{N}._-]/gu,'_');
 void (async()=>{const response=await browserFetch(href),bytes=new Uint8Array(await response.arrayBuffer());let raw='';for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));const path=`exports/${crypto.randomUUID()}-${name}`;try{const file=await Filesystem.writeFile({path,data:btoa(raw),directory:'CACHE',recursive:true});await Share.share({title:name,url:file.uri});}finally{await Filesystem.deleteFile({path,directory:'CACHE'}).catch(()=>{});}})().catch(e=>alert('导出未完成：'+e.message));
};
addEventListener('pagehide',()=>{closeSelects();themeObserver.disconnect();void profileListener.remove();void runtime.close();registry.close();},{once:true});
await import('./account-bootstrap.js');
