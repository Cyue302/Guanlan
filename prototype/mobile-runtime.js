import {idleLockMinutes} from './idle-lock-policy.js';
import {configureMobileProviderKeys} from './mobile-source-settings.js';
import {accountId,username,createAccount,unlockAccount,unlockWithMaster,recoverAccount,b64,unb64} from './account-crypto.js';
import {vaultSession} from './vault-session.js';
import {accountStorage,flushAccountStorage} from './account-storage.js';
import {openLocalStore} from './local-store.js';
import {emptySyncState,executeSyncState} from './sync-state-engine.js';
import {createMobileWebDAV} from './mobile-webdav.js';
import {normalizeSyncURL} from './personal-sync.js';

const fail=(message,status=400)=>Object.assign(Error(message),{status});
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
const readSetting=(key,fallback)=>{try{return JSON.parse(accountStorage.getItem(key))??fallback;}catch{return fallback;}};
const saveSetting=async(key,value)=>{accountStorage.setItem(key,JSON.stringify(value));await flushAccountStorage();};
const wipe=value=>{value?.master?.fill(0);value?.dataKey?.fill(0);};
const STORAGE='guanlan.mobile.storage.v1',SERVER='guanlan.mobile.server.v1';

// The same encrypted account store and sync state machine are used in every host.
// Tokens are page-lifetime capabilities, never persisted in preferences or a bundle.
export function createMobileRuntime({registry,market,tv,ai,customSources,alerts,fetcher,localURL}){
 const tokens=new Map(),remoteTokens=new Map(),remoteLogins=new Map(),remoteRequests=new Set();let connectionEpoch=0;
 let storePromise,storeAccount,queue=Promise.resolve(),dav=null,davKey='',closed=false;
 function active(headers){const v=vaultSession();if(!v||tokens.get(headers.get('X-Guanlan-Session'))!==v.descriptor.id)throw fail('请先解锁账户',401);return v;}
 async function store(){const v=vaultSession();if(!v)throw fail('请先解锁账户',401);if(storeAccount!==v.descriptor.id){(await storePromise)?.close();storeAccount=v.descriptor.id;storePromise=openLocalStore('guanlan-mobile-runtime-v1');}return storePromise;}
 function serial(fn){const task=queue.catch(()=>{}).then(fn);queue=task;return task;}
 async function localSync(method,input){return serial(async()=>{const db=await store(),state=await db.read('meta','syncServer')||emptySyncState(),run=await executeSyncState(state,method,input);await db.write([{store:'meta',key:'syncServer',value:run.state}]);return run.result;});}
 async function accounts(action,input,headers){
  if(action==='status')return {ok:true,configured:(await registry.all()).some(v=>v?.username)};
  if(action==='lock'){tokens.delete(headers.get('X-Guanlan-Session'));await closeConnections();return {ok:true};}
  if(action==='activity'){active(headers);if(input.idleTimeoutMinutes!==undefined)idleLockMinutes(input.idleTimeoutMinutes);return {ok:true};}
  const name=username(input.username),id=await accountId(name);let descriptor=await registry.get(id),unlocked;
  try{
   if(action==='register'){if(descriptor)throw fail('此设备已存在同名账户');unlocked=await createAccount(name,input.password);descriptor=unlocked.descriptor;await registry.put(id,descriptor);}
   else if(action==='recover'){descriptor ||= input.descriptor;if(descriptor?.id!==id)throw fail('恢复文件不属于此账户');unlocked=await recoverAccount(descriptor,input.recoveryKey,input.descriptor);await registry.put(id,descriptor);}
   else{if(!descriptor)throw fail('此设备尚未创建该账户。使用与其他终端相同的用户名和密码创建后，可连接同步。');if(action==='login')unlocked=await unlockAccount(descriptor,input.password);else if(action==='unlock')unlocked=await unlockWithMaster(descriptor,unb64(input.master));else throw fail('账户操作不存在',404);}
   const token=crypto.randomUUID();tokens.set(token,id);return {ok:true,descriptor,token,...(unlocked.recoveryKey?{recoveryKey:unlocked.recoveryKey}:{})};
  }finally{wipe(unlocked);}
 }
 function destination(url,allowHTTP=false){return normalizeSyncURL(url,{allowHTTP,origin:null});}
 async function remote(url,path,options={},retry=true){
  const controller=new AbortController(),epoch=connectionEpoch;remoteRequests.add(controller);options={...options,signal:AbortSignal.any([controller.signal,options.signal||AbortSignal.timeout(45000)])};
  try{return await remoteRequest(url,path,options,retry,epoch);}finally{remoteRequests.delete(controller);}
 }
 async function remoteRequest(url,path,options,retry,epoch){
  const session=vaultSession();if(!session)throw fail('请先解锁账户',401);const key=session.descriptor.id+'|'+url;
  async function performLogin(){const response=await fetcher(url+'/api/accounts/unlock',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:session.descriptor.username,master:b64(session.master)}),redirect:'error',signal:options.signal||AbortSignal.timeout(25000)}),value=await response.json();if(!response.ok||!value.ok||value.descriptor?.id!==session.descriptor.id)throw fail(value.error?.message||'个人服务器账户验证失败',response.status===200?401:response.status);if(vaultSession()!==session||closed||epoch!==connectionEpoch)throw fail('账户已锁定',401);remoteTokens.set(key,{url,token:value.token});return value.token;}
  async function login(){if(remoteLogins.has(key))return remoteLogins.get(key);const task=performLogin();remoteLogins.set(key,task);try{return await task;}finally{if(remoteLogins.get(key)===task)remoteLogins.delete(key);}}
  const token=remoteTokens.get(key)?.token||await login(),headers=new Headers(options.headers);headers.set('X-Guanlan-Session',token);headers.delete('Authorization');
  const response=await fetcher(url+path,{...options,headers,redirect:'error'});
  if(epoch!==connectionEpoch){await response.body?.cancel();throw fail('连接已切换，请重新请求',409);}
  if(response.status===401&&retry){await response.body?.cancel();remoteTokens.delete(key);return remote(url,path,options,false);}return response;
 }
 async function closeConnections(){
  await Promise.allSettled([tv?.close(),ai?.close(),alerts?.close()]);
  customSources?.close();market.invalidate?.();
  connectionEpoch++;for(const c of remoteRequests)c.abort();remoteRequests.clear();remoteLogins.clear();
  await dav?.close();dav=null;davKey='';await queue.catch(()=>{});(await storePromise)?.close();storePromise=null;storeAccount=null;
  const sessions=[...remoteTokens.values()];remoteTokens.clear();await Promise.allSettled(sessions.map(s=>fetcher(s.url+'/api/accounts/lock',{method:'POST',headers:{'Content-Type':'application/json','X-Guanlan-Session':s.token},body:'{}',redirect:'error',signal:AbortSignal.timeout(2000)})));
 }
 function publicStorage(config){const {password,...rest}=config;return {...rest,hasPassword:!!password};}
 async function storageSettings(input){
  const current=readSetting(STORAGE,{kind:'local'});
  if(!input)return {ok:true,editable:true,supportedKinds:['local','webdav'],config:publicStorage(current)};
  if(!['test','save'].includes(input.action))throw fail('未知存储操作');
  const c=input.config;if(!c||!['local','webdav'].includes(c.kind))throw fail('移动端支持本机、个人服务器和 WebDAV');
  let config={kind:'local'},test;
  if(c.kind==='webdav'){
   const same=current.kind==='webdav'&&c.url===current.url;config={kind:'webdav',url:String(c.url||''),username:String(c.username||(same?current.username:'')||''),password:String(c.password||(same?current.password:'')||'')};
   test=createMobileWebDAV({...config,accountSession:vaultSession(),fetcher});try{await test.request('status');}finally{await test.close();}
  }
  if(input.action==='save'){await dav?.close();dav=null;davKey='';await saveSetting(STORAGE,config);}
  return {ok:true,editable:true,supportedKinds:['local','webdav'],config:publicStorage(config)};
 }
 async function sync(method,input){const c=readSetting(STORAGE,{kind:'local'});if(c.kind==='local')return localSync(method,input);const key=JSON.stringify(c);if(!dav||davKey!==key){await dav?.close();dav=createMobileWebDAV({...c,accountSession:vaultSession(),fetcher});davKey=key;}return dav.request(method,input);}
 async function handle(input,options={}){
  if(closed)throw fail('移动运行环境已关闭',503);
  const url=new URL(typeof input==='string'?input:input.url,localURL+'/'),headers=new Headers(options.headers||(input instanceof Request?input.headers:undefined));
  if(!url.pathname.startsWith('/api/')||url.host!==new URL(localURL).host||url.protocol!==new URL(localURL).protocol)return fetcher(input,options);
  try{
   options.signal?.throwIfAborted();const method=(options.method||'GET').toUpperCase();const body=options.body?JSON.parse(options.body):undefined,path=url.pathname;
   if(path.startsWith('/api/accounts/'))return json(await accounts(path.split('/').at(-1),body||{},headers));
   active(headers);
   if(/^\/api\/alerts(?:\/|$)/.test(path)&&alerts){const result=await alerts.request(path,method,body);return json(result.data,result.status);}
   if((path==='/api/data-sources'||path.startsWith('/api/data-sources/'))&&customSources)return json(await customSources.request(path,method,body,options.signal));
   if(path==='/api/mobile/provider-keys'){const value=await configureMobileProviderKeys(method==='POST'?body:undefined);if(method==='POST')market.invalidate();return json(value);}
   if(path.startsWith('/api/ai/')&&ai)return json(await ai.request(path,method,body));
   if(path.startsWith('/api/tradingview/auth/')&&tv)return json(await tv.operation(path.split('/').at(-1),body));
   if(path==='/api/mobile/server'){
    const current=readSetting(SERVER,{url:''});if(method==='GET')return json({ok:true,config:current});
    if(!body?.url){await saveSetting(SERVER,{url:''});await closeConnections();return json({ok:true,config:{url:''}});}
    const target=destination(body.url,body.allowHTTP===true),r=await remote(target,'/api/sync/status',{signal:options.signal});const value=await r.json();if(!r.ok||!value.ok)throw fail(value.error?.message||'服务器连接失败');const config={url:target,allowHTTP:body.allowHTTP===true};if(body.action==='save')await saveSetting(SERVER,config);return json({ok:true,config});
   }
   if(path==='/api/sync/storage-settings')return json(await storageSettings(body));
   if(path.startsWith('/api/sync/'))return json(await sync(path.split('/').at(-1),body));
   if(path.startsWith('/api/account-sync/')){
    const action=path.split('/').at(-1);if(!['status','exchange','resolve'].includes(action))throw fail('同步操作不存在',404);const target=destination(body.url,body.allowHTTP===true);
    return remote(target,'/api/sync/'+action,{method:body.input?'POST':'GET',headers:{'Content-Type':'application/json'},...(body.input?{body:JSON.stringify(body.input)}:{}),signal:options.signal});
   }
   if(path==='/api/market/bars'&&url.searchParams.get('source')==='tradingview')return json(await market.request(path,url.searchParams,{signal:options.signal}));
   const server=readSetting(SERVER,{url:''});if(server.url)return remote(server.url,path+url.search,{...options,headers});
   if(path.startsWith('/api/market/')||path==='/api/embed/x-post')return json(await market.request(path,url.searchParams,{signal:options.signal}));
   if(path==='/api/settings/refresh'){
    if(body){const n=Number(body.refreshSeconds);if(!Number.isInteger(n)||n<0||n>3600)throw fail('刷新间隔无效');await saveSetting('guanlan.mobile.refresh',n);}
    return json({ok:true,refreshSeconds:readSetting('guanlan.mobile.refresh',15)});
   }
   throw fail('此功能需要个人服务器。请在菜单 → 同步服务器详情 → 行情与研究服务器中连接；绘图、笔记和公共行情可在本机使用。',503);
  }catch(error){if(error.name==='AbortError'||error.name==='TimeoutError')throw error;return json({ok:false,error:{message:error.message,...(error.code?{code:error.code}:{}),...(error.attempts?{attempts:error.attempts}:{})}},error.status||400);}
 }
 return {fetch:handle,async close(){closed=true;tokens.clear();await closeConnections();await alerts?.dispose();market.dispose?.();}};
}
