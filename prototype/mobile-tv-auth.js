import {uiLanguage} from './i18n.js';
import {accountStorage,flushAccountStorage} from './account-storage.js';
import {vaultSession} from './vault-session.js';
import {parseUserProfile,readProfileUser} from './tradingview-profile.js';
const KEY='guanlan.mobile.tradingview.v1';
const failure=(message,code='TV_AUTH_ERROR')=>Object.assign(Error(message),{code});
const allowedCookies=new Set(['sessionid','sessionid_sign','device_t','csrftoken']);
export function cleanTVCookies(header){
 if(typeof header!=='string'||header.length>40000)throw failure('官方登录会话格式无效');
 return header.split(';').map(s=>s.trim()).filter(pair=>{const i=pair.indexOf('=');return i>0&&allowedCookies.has(pair.slice(0,i))&&pair.length<8500&&!/[\r\n\x00]/.test(pair);}).join('; ');
}
// The native login view uses an isolated profile, removed after the attempt.
// Restored sessions are read only from this account's encrypted preferences.
export function createMobileTVAuth({bridge,fetcher,verifyMarket,onChanged=()=>{}}){
 let session=null,attempt=null,epoch=0,checking=null,message='',checks=[],retryAfter=0;const requests=new Set();
 const stored=()=>{try{return JSON.parse(accountStorage.getItem(KEY));}catch{return null;}};
 const owner=()=>vaultSession();
 function guard(ticket,user){if(ticket!==epoch||!user||owner()!==user)throw failure('登录已取消或账户已锁定','TV_CANCELLED');}
 function publicState(){const saved=stored();return {ok:true,connected:!!session?.authToken,authenticated:!!saved?.cookie,username:session?.username||saved?.username||'',subscription:session?.subscription||'',sessionState:session?'authenticated':saved?'unverified':'disconnected',profileVerifiedAt:session?.profileVerifiedAt||null,persistence:{enabled:true,saved:!!saved?.cookie,error:null},message,marketChecks:checks};}
 function retire(){session?.controller.abort();session=null;onChanged();}
 async function profile(cookie,ticket,user){
  const controller=new AbortController();requests.add(controller);
  try {
  const r=await fetcher('https://www.tradingview.com/',{headers:{Accept:'text/html',Cookie:cookie},signal:AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]),maxBytes:8000000});guard(ticket,user);
  if(!r.ok)throw failure('官方身份核验暂不可用，请稍后重试','TV_PROFILE_UNAVAILABLE');
  const html=await r.text(),found=parseUserProfile(html);guard(ticket,user);
  if(!found){const raw=readProfileUser(html);if(raw&&(raw.is_authenticated===false||raw.username===''||typeof raw.auth_token==='string'&&raw.auth_token.startsWith('unauthorized')))throw failure('官方登录尚未完成或会话已失效','TV_SESSION_EXPIRED');throw failure('官方身份未核验，请完成二次验证后重试','TV_PROFILE_UNAVAILABLE');}
  return found;
  }finally{requests.delete(controller);}
 }
 async function establish(cookie,{save=true}={}){
  const ticket=epoch,user=owner(),found=await profile(cookie,ticket,user);guard(ticket,user);
  if(save){accountStorage.setItem(KEY,JSON.stringify({cookie,username:found.username}));await flushAccountStorage();guard(ticket,user);}
  retryAfter=0;retire();const controller=new AbortController();session={id:crypto.randomUUID(),authToken:found.auth_token,username:found.username,subscription:found.pro_plan||'',isPro:found.is_pro===true||found.is_premium===true||!!found.pro_plan,profileVerifiedAt:Date.now(),controller,signal:controller.signal,reportMarketResult(result){if(session?.controller!==controller)return;if(!result.ok&&result.code==='TV_AUTH_REJECTED'){retire();message='账户行情令牌已失效，请重试核验';}checks=[...checks.filter(c=>c.symbol!==result.symbol),{...result,state:result.ok?'verified':result.code==='TV_PERMISSION_DENIED'?'denied':'error'}].slice(-16);}};message='账户身份已通过官方核验';onChanged();return session;
 }
 async function getSession({force=false}={}){
  if(session&&!force&&Date.now()-session.profileVerifiedAt<300000)return session;
  if(checking)return checking;if(!force&&Date.now()<retryAfter)throw failure(message||'官方身份核验暂不可用，请稍后重试','TV_PROFILE_UNAVAILABLE');const saved=stored();if(!saved?.cookie)return null;
  const ticket=epoch;checking=establish(cleanTVCookies(saved.cookie),{save:false}).catch(async e=>{if(ticket!==epoch)throw e;retire();retryAfter=Date.now()+30000;message=e.message;if(e.code==='TV_SESSION_EXPIRED'){accountStorage.removeItem(KEY);await flushAccountStorage();}throw e;}).finally(()=>{if(ticket===epoch)checking=null;});return checking;
 }
 async function cancel(){const previous=attempt;attempt=null;epoch++;checking=null;retryAfter=0;for(const controller of requests)controller.abort();requests.clear();if(previous)await bridge.tvClose({id:previous.id}).catch(()=>{});}
 async function operation(action,body={}){
  if(!owner())throw failure('请先解锁账户');
  if(action==='start'){await cancel();attempt={id:crypto.randomUUID(),expiresAt:Date.now()+300000};const pending=attempt;await bridge.tvOpen({id:pending.id,language:uiLanguage()});if(attempt!==pending){await bridge.tvClose({id:pending.id});throw failure('登录已取消');}return {ok:true,status:'awaiting_login',attemptId:pending.id};}
  if(action==='cancel'){if(body.attemptId&&body.attemptId!==attempt?.id)return publicState();await cancel();return publicState();}
  if(action==='logout'){await cancel();retire();checks=[];accountStorage.removeItem(KEY);await flushAccountStorage();message='已清除本机保存的 TradingView 会话';return publicState();}
  if(action==='status'&&attempt){
   const pending=attempt;if(Date.now()>pending.expiresAt){await cancel();message='登录已超时，请重试';return publicState();}
   const native=await bridge.tvState({id:pending.id});if(attempt!==pending)return publicState();
   if(native.state==='complete'){attempt=null;const cookie=cleanTVCookies(native.cookie||'');if(!cookie.includes('sessionid=')){message='未取得官方登录会话，请完成登录及二次验证';return publicState();}try{await establish(cookie);}catch(e){message=e.message;}}
   else if(native.state==='cancelled'){attempt=null;message='已取消登录';}
   else return {...publicState(),status:'awaiting_login'};
  }
  if(action==='verify'){const s=await getSession({force:true});if(!s)throw failure('请先登录 TradingView');const result=await verifyMarket(body.symbol||'NASDAQ:AAPL',s);if(result?.access!=='account'||result.metadata?.accountEvidence?.confirmation!=='series_completed')throw failure('未取得账户行情证据');}
  if(action==='restore'||action==='status'&&!attempt){try{await getSession({force:action==='restore'});}catch(e){message=e.message;}}
  if(!['status','restore','verify'].includes(action))throw failure('移动端登录操作不存在');return publicState();
 }
 return {operation,getSession,async close(){await cancel();retire();checks=[];message='';}};
}
