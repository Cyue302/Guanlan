import {accountStorage,flushAccountStorage} from './account-storage.js';
import {vaultSession} from './vault-session.js';
const KEY='guanlan.mobile.chatgpt.v1',HOST='guanlan.mobile.chatgpt.host.v1',ISSUER='https://auth.openai.com',RESOURCE='https://api.openai.com/v1';
const encode=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const decode=value=>Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
const random=()=>encode(crypto.getRandomValues(new Uint8Array(32)));
const fail=message=>Error(message);
export async function verifyChatGPTIdentity(jwt,{fetcher,clientId,nonce,subject}){
 const parts=String(jwt||'').split('.');if(parts.length!==3)throw fail('未取得可核验的身份令牌');
 let header,claims;try{header=JSON.parse(new TextDecoder().decode(decode(parts[0])));claims=JSON.parse(new TextDecoder().decode(decode(parts[1])));}catch{throw fail('身份令牌格式无效');}
 if(!['RS256','ES256'].includes(header.alg)||typeof header.kid!=='string')throw fail('身份签名算法不受支持');
 const discovery=await fetcher(ISSUER+'/.well-known/openid-configuration',{signal:AbortSignal.timeout(15000)});if(!discovery.ok)throw fail('无法读取官方身份配置');const config=await discovery.json();
 const url=new URL(config.jwks_uri);if(config.issuer!==ISSUER||url.origin!==ISSUER||url.username||url.password)throw fail('身份签名来源不匹配');
 const r=await fetcher(url.href,{signal:AbortSignal.timeout(15000)});if(!r.ok)throw fail('无法读取官方签名公钥');const keys=(await r.json()).keys;
 const candidates=Array.isArray(keys)?keys.filter(k=>k.kid===header.kid&&(!k.use||k.use==='sig')&&(!k.alg||k.alg===header.alg)):[];if(candidates.length!==1)throw fail('身份签名公钥不匹配');
 const algorithm=header.alg==='RS256'?{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'}:{name:'ECDSA',namedCurve:'P-256',hash:'SHA-256'};
 const key=await crypto.subtle.importKey('jwk',candidates[0],algorithm,false,['verify']);
 if(!await crypto.subtle.verify(algorithm,key,decode(parts[2]),new TextEncoder().encode(parts[0]+'.'+parts[1])))throw fail('身份签名校验失败');
 const audiences=Array.isArray(claims.aud)?claims.aud:[claims.aud];
 if(claims.iss!==ISSUER||!audiences.includes(clientId)||audiences.length>1&&claims.azp!==clientId||!Number.isFinite(claims.exp)||claims.exp<=Date.now()/1000||claims.nbf>Date.now()/1000+60||typeof claims.sub!=='string'||!claims.sub||nonce!==undefined&&claims.nonce!==nonce||subject&&claims.sub!==subject)throw fail('身份、授权对象或有效期校验失败');
 return {subject:claims.sub,email:typeof claims.email==='string'?claims.email:'',name:typeof claims.name==='string'?claims.name:''};
}
export function createMobileChatGPT({bridge,fetcher,storage=accountStorage,flush=flushAccountStorage,owner=vaultSession,hostStorage=globalThis.localStorage}){
 let pending=null,epoch=0,refreshing=null,polling=null;const requests=new Set();
 const read=()=>{try{return JSON.parse(storage.getItem(KEY))||{};}catch{return {};}};
 const save=async value=>{storage.setItem(KEY,JSON.stringify(value));await flush();};
 const current=(ticket,user)=>{if(ticket!==epoch||!user||owner()!==user)throw fail('授权已取消或账户已锁定');};
 async function request(url,options={}){const c=new AbortController();requests.add(c);try{return await fetcher(url,{...options,signal:AbortSignal.any([c.signal,options.signal||AbortSignal.timeout(25000)])});}finally{requests.delete(c);}}
 async function token(body){const r=await request(ISSUER+'/api/accounts/oauth/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(body).toString()});if(!r.ok)throw Object.assign(fail(r.status===400||r.status===401?'授权无效或已撤销，请重新登录':'官方授权服务暂不可用'),{status:r.status});const data=await r.json();if(typeof data.access_token!=='string'||!Number.isFinite(data.expires_in)||data.expires_in<=0||String(data.token_type).toLowerCase()!=='bearer')throw fail('授权服务返回无效令牌');return data;}
 function status(){const c=read();return {connected:!!c.access_token,sharing:!!c.access_token&&c.scopes?.includes('chatgpt.tokens.use.direct'),email:c.email||'',name:c.name||'',pending:!!pending||!!polling,expiresAt:c.expiresAt||null};}
 async function cancel(){epoch++;pending=null;refreshing=null;polling=null;for(const c of requests)c.abort();requests.clear();await bridge.oauthClose().catch(()=>{});}
 async function start(){
  await cancel();const user=owner();if(!user)throw fail('请先解锁账户');const ticket=epoch;
  let host=hostStorage.getItem(HOST);if(!/^urn:uuid:[0-9a-f-]{36}$/.test(host||'')){host='urn:uuid:'+crypto.randomUUID();hostStorage.setItem(HOST,host);}
  await flush();const saved=read(),state=random(),nonce=random(),verifier=random(),challenge=encode(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));current(ticket,user);
  try {
  const {redirectUri}=await bridge.oauthListen({state});current(ticket,user);const callback=new URL(redirectUri);if(callback.hostname!=='127.0.0.1'||callback.protocol!=='http:'||callback.pathname!=='/auth/callback')throw fail('设备回调地址无效');
  const clientId=saved.client_id||'dynamic_agent_client';pending={state,nonce,verifier,redirectUri,clientId,ticket,user,expiresAt:Date.now()+600000};
  const params=new URLSearchParams({client_id:clientId,ext_agent_host_id:host,response_type:'code',redirect_uri:redirectUri,scope:'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',resource:RESOURCE,state,nonce,code_challenge_method:'S256',code_challenge:challenge});
  if(clientId==='dynamic_agent_client')params.set('agent_name_hint','Guanlan');else{if(saved.id_token)params.set('id_token_hint',saved.id_token);if(saved.email)params.set('login_hint',saved.email);}
  await bridge.openExternal({url:ISSUER+'/api/accounts/authorize?'+params});current(ticket,user);return status();
  }catch(e){if(ticket===epoch)await cancel();throw e;}
 }
 async function completePoll(){
  const p=pending;if(!p)return status();if(Date.now()>p.expiresAt){await cancel();throw fail('授权已超时，请重试');}
  const result=await bridge.oauthState({state:p.state});current(p.ticket,p.user);if(pending!==p)return status();if(result.state==='expired'){await cancel();throw fail('设备授权窗口已关闭');}if(result.state!=='complete')return status();
  // Consume before awaiting exchange so overlapping polls never reuse a code.
  pending=null;await bridge.oauthClose();current(p.ticket,p.user);const url=new URL(result.callback);
  if(url.origin+url.pathname!==p.redirectUri||url.searchParams.getAll('state').length!==1||url.searchParams.get('state')!==p.state)throw fail('授权回调校验失败');
  if(url.searchParams.has('error'))throw fail('授权未获批准');
  const clientId=url.searchParams.get('client_id')||p.clientId;
  if(!clientId||clientId==='dynamic_agent_client'||p.clientId!=='dynamic_agent_client'&&clientId!==p.clientId||url.searchParams.getAll('code').length!==1)throw fail('授权应用标识或回调无效');
  const previous=read();await save({...previous,client_id:clientId});current(p.ticket,p.user);
  const data=await token({grant_type:'authorization_code',client_id:clientId,code:url.searchParams.get('code'),code_verifier:p.verifier,redirect_uri:p.redirectUri,resource:RESOURCE});
  const identity=await verifyChatGPTIdentity(data.id_token,{fetcher:request,clientId,nonce:p.nonce,...(previous.subject?{subject:previous.subject}:{})});current(p.ticket,p.user);
  const scopes=String(data.scope||'').split(/\s+/);await save({...identity,client_id:clientId,access_token:data.access_token,refresh_token:data.refresh_token||'',id_token:data.id_token,scopes,expiresAt:Date.now()+data.expires_in*1000});current(p.ticket,p.user);return status();
 }
 function poll(){
  if(polling)return polling;
  const task=completePoll().then(value=>({...value,pending:!!pending})).finally(()=>{if(polling===task)polling=null;});polling=task;return task;
 }
 async function access(){
  let saved=read();if(!saved.access_token||!saved.scopes?.includes('chatgpt.tokens.use.direct'))throw fail('请登录 ChatGPT 并允许使用订阅额度');
  if(saved.expiresAt>Date.now()+60000)return saved.access_token;
  if(refreshing)return refreshing;const ticket=epoch,user=owner();
  const task=(async()=>{try{if(!saved.refresh_token)throw fail('授权已过期，请重新登录');const data=await token({grant_type:'refresh_token',client_id:saved.client_id,refresh_token:saved.refresh_token,resource:RESOURCE});let identity={subject:saved.subject,email:saved.email,name:saved.name};if(data.id_token)identity=await verifyChatGPTIdentity(data.id_token,{fetcher:request,clientId:saved.client_id,subject:saved.subject});current(ticket,user);const next={...saved,...identity,access_token:data.access_token,refresh_token:data.refresh_token||saved.refresh_token,id_token:data.id_token||saved.id_token,scopes:data.scope?data.scope.split(/\s+/):saved.scopes,expiresAt:Date.now()+data.expires_in*1000};await save(next);current(ticket,user);if(!next.scopes.includes('chatgpt.tokens.use.direct'))throw fail('未获得订阅调用权限');return next.access_token;}catch(e){if(ticket===epoch&&(e.status===400||e.status===401)){await save({client_id:saved.client_id});}throw e;}finally{if(refreshing===task)refreshing=null;}})();refreshing=task;return task;
 }
 return {status,start,poll,access,cancel,async logout(){await cancel();storage.removeItem(KEY);await flush();},close:cancel};
}
