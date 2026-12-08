import {readProfileUser,parseUserProfile} from './prototype/tradingview-profile.js';
export {parseUserProfile} from './prototype/tradingview-profile.js';
import {TIMEFRAMES} from './prototype/timeframes.js';
import { isWorkspaceOrigin } from './request-access.mjs';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, access } from 'node:fs/promises';
import { constants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fetchTradingView } from './market-data/tradingview.mjs';
import { MarketError } from './market-data/common.mjs';
import { createTradingViewSessionStore } from './tradingview-session-store.mjs';
import { createRemoteControls, allowedVerificationRequest, REMOTE_VIEWPORT } from './tradingview-remote.mjs';

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 TVDesktop/3.4.1';
const names = new Set(['sessionid', 'sessionid_sign', 'device_t', 'csrftoken']);
const allowedHosts = new Set(['www.tradingview.com', 'cn.tradingview.com', 'auth.tradingview.com']);
class LoginError extends Error { constructor(message,code='TV_AUTH_ERROR'){super(message);this.code=code;} }
const loginError = (message,code) => new LoginError(message,code);
const publicError = error => error instanceof LoginError ? error.message : 'TradingView 登录请求失败，请重试';

export function callbackToken(value) {
  let u;
  try { u = new URL(value); } catch { throw loginError('请输入完整的 tradingview://browser-auth/?token=… 回调链接'); }
  if (u.protocol !== 'tradingview:' || u.hostname !== 'browser-auth' || u.pathname !== '/' || u.username || u.password || u.port || u.hash || u.searchParams.getAll('token').length !== 1 || [...u.searchParams.keys()].some(k => k !== 'token')) throw loginError('请输入完整的 tradingview://browser-auth/?token=… 回调链接');
  const token = u.searchParams.get('token');
  if (!token || token.length > 8192 || /[\s\x00-\x1f]/.test(token)) throw loginError('回调令牌格式无效');
  return token;
}

export function parseSessionCookies(lines, existing = [], origin = 'https://auth.tradingview.com/') {
  const cookieKey = c => `${c.name}:${c.domain?.replace(/^\./,'')}:${c.path || '/'}`;
  const jar = new Map(existing.map(c => [cookieKey(c), {...c}]));
  for (const line of lines) {
    const [pair, ...parts] = line.split(';'), i = pair.indexOf('='), name = pair.slice(0, i);
    if (!names.has(name)) continue;
    const value = pair.slice(i + 1);
    const attrs = Object.fromEntries(parts.map(p => { const [k, ...v] = p.trim().split('='); return [k.toLowerCase(), v.join('=')]; }));
    const domain = (attrs.domain || new URL(origin).hostname).toLowerCase();
    if (!['tradingview.com', '.tradingview.com', ...allowedHosts, ...[...allowedHosts].map(h => '.' + h)].includes(domain)) throw loginError('上游会话域无效');
    const cookiePath=attrs.path?.startsWith('/')?attrs.path:'/',key=cookieKey({name,domain,path:cookiePath});
    if (attrs['max-age'] !== undefined && Number(attrs['max-age']) <= 0 || attrs.expires && Date.parse(attrs.expires) <= Date.now()) { jar.delete(key); continue; }
    if (i < 1 || !value || value.length > 8192 || /[;\s\x00-\x1f]/.test(value)) throw loginError('上游会话格式无效');
    const expires=attrs['max-age']!==undefined&&Number.isFinite(Number(attrs['max-age']))?Date.now()/1000+Number(attrs['max-age']):Date.parse(attrs.expires)/1000;
    jar.set(key, { name, value, domain, path:cookiePath, secure: true, httpOnly: true,...(Number.isFinite(expires)?{expires}:{}) });
  }
  return [...jar.values()];
}


function sameSecret(a, b) { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && timingSafeEqual(x, y); }
function cookieHeader(cookies, url) {
  return cookies.filter(c => {
    if(Number.isFinite(c.expires)&&c.expires>0&&c.expires<=Date.now()/1000)return false;
    if (!c.domain) return true; // Browser helper already queried cookies for this exact homepage.
    const domain = c.domain.replace(/^\./, '');
    return (url.hostname === domain || (domain === 'tradingview.com' || c.domain.startsWith('.')) && url.hostname.endsWith('.' + domain)) && url.pathname.startsWith(c.path || '/');
  }).map(c => `${c.name}=${c.value}`).join('; ');
}
async function profile(fetcher, cookies, signal) {
  let url = 'https://www.tradingview.com/';
  for (let n = 0; n < 4; n++) {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !allowedHosts.has(u.hostname) || u.username || u.password || u.port) throw loginError('官方登录跳转无效');
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
    const res = await fetcher(url, { headers: { 'user-agent': UA, accept: 'text/html', cookie: cookieHeader(cookies, u) }, redirect: 'manual', signal: requestSignal });
    requestSignal.throwIfAborted();
    const cookieLines=res.headers.getSetCookie?.()||[];
    if(cookieLines.length)cookies.splice(0,cookies.length,...parseSessionCookies(cookieLines,cookies,url));
    if ([301, 302, 303, 307, 308].includes(res.status)) { const loc = res.headers.get('location'); await res.body?.cancel(); if (!loc) throw loginError('官方登录跳转无效'); url = new URL(loc, url).href; continue; }
    if(!res.ok){await res.body?.cancel();if(res.status===401)return null;throw loginError('TradingView 官方会话核验暂时不可用，请稍后重试','TV_PROFILE_UNAVAILABLE');}
    const html=await res.text();
    // The official sign-in endpoint can return rate_limit JSON with HTTP 200.
    // An outage/rate limit is neither successful authentication nor an expired account.
    if(html.trimStart().startsWith('{'))throw loginError('TradingView 官方页面返回限流或非页面响应，请稍后在官方浏览器重试','TV_PROFILE_UNAVAILABLE');
    if(!/\bvar\s+user\s*=\s*\{/.test(html))throw loginError('TradingView 官方页面暂时无法识别，请稍后重试','TV_PROFILE_UNAVAILABLE');
    const user = parseUserProfile(html),raw=readProfileUser(html);
    requestSignal.throwIfAborted();
    if(user)return user;
    const knownGuest=raw?.username==='Guest'&&raw.auth_token===undefined&&raw.id===undefined&&raw.following==='0'&&raw.followers==='0'&&Array.isArray(raw.ignore_list);
    if(raw&&(raw.username===''||typeof raw.auth_token==='string'&&raw.auth_token.startsWith('unauthorized')||raw.is_authenticated===false||knownGuest))return null;
    throw loginError('TradingView 官方身份字段暂时无法识别，请稍后重试','TV_PROFILE_UNAVAILABLE');
  }
  throw loginError('官方登录跳转次数过多');
}

/** Fresh temporary profile and private debugging pipe. The optional process injection is
 * only for local unit tests: tests never launch a browser or read an existing profile. */
export async function openIsolatedVerification({ cookies, factor, signal }, { spawnProcess = spawn, remote = process.env.GUANLAN_TV_WEB_VERIFICATION==='1', candidates = [process.env.TRADINGVIEW_BROWSER_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean) } = {}) {
  if (!/^[a-z][a-z0-9_-]{0,39}$/.test(factor)) throw loginError('不支持此验证方式');
  signal?.throwIfAborted();
  let executable;
  for (const candidate of candidates) { try { await access(candidate, constants.X_OK); executable = candidate; break; } catch {} }
  if (!executable) throw loginError('二次验证需要服务所在设备安装 Chromium、Chrome 或 Edge；可用 TRADINGVIEW_BROWSER_PATH 指定浏览器');
  signal?.throwIfAborted();
  const dir = await mkdtemp(path.join(os.tmpdir(), 'research-tv-auth-'));
  let child;
  try { signal?.throwIfAborted(); child = spawnProcess(executable, [`--user-data-dir=${dir}`, '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check', '--disable-sync', ...(remote?['--headless=new','--disable-dev-shm-usage',`--window-size=${REMOTE_VIEWPORT.width},${REMOTE_VIEWPORT.height}`]:['--new-window']), 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] }); }
  catch (error) { await rm(dir, { recursive: true, force: true }); throw error; }
  let sequence = 0, buffer = '', closed = false, exited = false, closeTask = null, cleanupTask=null, sessionId,targetId,verificationVersion=0,remoteControls;
  // Chrome subprocesses may finish writing just after the main process exits.
  // Share one removal task between the exit handler and close(), with retries.
  const cleanup=()=>cleanupTask??=rm(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  const verificationRequests=new Set();
  let resolveExit;
  const exitPromise = new Promise(resolve => { resolveExit = resolve; });
  const pending = new Map();
  const fail = () => { for (const item of pending.values()) { clearTimeout(item.timer); item.reject(loginError('验证窗口已关闭')); } pending.clear(); };
  const onExit = () => { exited = true; fail(); resolveExit(); void cleanup().catch(() => {}); };
  child.once('exit', onExit);
  child.once('error', onExit);
  child.stdio[4].on('error', fail);
  child.stdio[3].on('error', fail);
  child.stdio[4].on('data', chunk => {
    buffer += chunk.toString();
    let i;
    while ((i = buffer.indexOf('\0')) >= 0) {
      const raw = buffer.slice(0, i); buffer = buffer.slice(i + 1);
      try {
        const response = JSON.parse(raw), item = pending.get(response.id);
        if(item){pending.delete(response.id);clearTimeout(item.timer);response.error?item.reject(loginError('验证窗口操作失败')):item.resolve(response.result);}
        if(remote&&response.method==='Target.targetCreated'&&response.params?.targetInfo?.type==='page'&&response.params.targetInfo.targetId!==targetId)void call('Target.closeTarget',{targetId:response.params.targetInfo.targetId}).catch(()=>{});
        if(response.sessionId!==sessionId)continue;
        if(remote&&response.method==='Fetch.requestPaused'){
          const p=response.params,allowed=allowedVerificationRequest(p.request.url);
          void call(allowed?'Fetch.continueRequest':'Fetch.failRequest',{requestId:p.requestId,...(allowed?{}:{errorReason:'BlockedByClient'})},sessionId).catch(()=>{});
        }
        if(response.method==='Network.responseReceived'&&response.params?.response?.status===200){const url=new URL(response.params.response.url);if(url.protocol==='https:'&&allowedHosts.has(url.hostname)&&/^\/accounts\/two-factor\/signin\/[a-z0-9_-]+\/$/.test(url.pathname))verificationRequests.add(response.params.requestId);}
        if(response.method==='Network.loadingFinished'&&verificationRequests.delete(response.params?.requestId))verificationVersion++;
        if(response.method==='Page.frameNavigated'&&!response.params?.frame?.parentId){const url=new URL(response.params.frame.url);if(url.protocol==='https:'&&allowedHosts.has(url.hostname)&&url.pathname==='/')verificationVersion++;}
      } catch {}
    }
  });
  const call = (method, params = {}, session) => new Promise((resolve, reject) => {
    if (closed || exited || signal?.aborted) return reject(loginError('验证窗口已关闭'));
    const id = ++sequence, timer = setTimeout(() => { pending.delete(id); reject(loginError('验证窗口响应超时')); }, 12000);
    pending.set(id, { resolve, reject, timer });
    try { child.stdio[3].write(JSON.stringify({ id, method, params, ...(session ? { sessionId: session } : {}) }) + '\0'); }
    catch { clearTimeout(timer); pending.delete(id); reject(loginError('验证窗口已关闭')); }
  });
  const waitExit = ms => new Promise(resolve => { const timer = setTimeout(resolve, ms); exitPromise.then(() => { clearTimeout(timer); resolve(); }); });
  const close = () => {
    if (closeTask) return closeTask;
    closed = true; fail(); remoteControls?.clear(); signal?.removeEventListener('abort', onAbort);
    closeTask = (async () => {
      if (!exited) { child.kill('SIGTERM'); await waitExit(1500); }
      if (!exited) { child.kill('SIGKILL'); await waitExit(1500); }
      // Do not race a live Chrome process recreating its credential directory.
      if (exited) await cleanup();
      else throw loginError('验证窗口未能关闭，请关闭该独立窗口');
    })();
    return closeTask;
  };
  const onAbort = () => { void close().catch(() => {}); };
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) onAbort();
  const focus = async () => {
    if(remote){await call('Page.bringToFront',{},sessionId);return {focusRequested:true};}
    // Restore a minimized window before activating its exact tab. These commands
    // address only this helper's private CDP pipe, never an existing user profile.
    const errors=[];
    for (const step of [
      async()=>{const {windowId}=await call('Browser.getWindowForTarget',{targetId});await call('Browser.setWindowBounds',{windowId,bounds:{windowState:'normal'}});},
      ()=>call('Target.activateTarget',{targetId}),
      ()=>call('Page.bringToFront',{},sessionId)
    ]) { try { await step(); } catch(error) { errors.push(error); if(closed||exited||signal?.aborted)throw error; } }
    // A platform may reject one command while accepting another. Try all three,
    // but report partial failure honestly so users retain a manual fallback.
    if(errors.length)throw loginError('验证窗口已打开，但自动前置未完成。请重试“重新显示验证窗口”，或切换到独立 Chrome / Edge 窗口。');
    return {focusRequested:true};
  };
  try {
    const target = await call('Target.createTarget', { url: 'about:blank', background:false });
    targetId=target.targetId;
    sessionId = (await call('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    // Chromium treats 0 as unlimited. A one-byte cap omits actual authentication
    // form bodies; this helper never calls getRequestPostData/getResponseBody.
    await call('Network.enable', {maxPostDataSize:1}, sessionId);
    await call('Page.enable', {}, sessionId);
    if(remote){
      await call('Emulation.setDeviceMetricsOverride',{...REMOTE_VIEWPORT,deviceScaleFactor:1,mobile:false},sessionId);
      await call('Browser.setDownloadBehavior',{behavior:'deny'});
      await call('Target.setDiscoverTargets',{discover:true});
      await call('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]},sessionId);
      remoteControls=createRemoteControls(call,sessionId);
    }
    await call('Network.setUserAgentOverride', { userAgent: UA }, sessionId);
    await call('Network.setCookies', { cookies }, sessionId);
    await call('Page.navigate', { url: `https://www.tradingview.com/accounts/two-factor/complete/${factor}/` }, sessionId);
    let focusWarning;
    try { await focus(); } catch(error) { if(closed||exited||signal?.aborted)throw error;focusWarning=publicError(error); }
    signal?.throwIfAborted();
    return { close,focus,focusWarning,...(remote?{mode:'web',frame:remoteControls.frame,input:remoteControls.input}:{}),verificationVersion:()=>verificationVersion,isClosed:()=>closed||exited, async cookies() { const result = await call('Network.getCookies', { urls: ['https://www.tradingview.com/'] }, sessionId); return result.cookies.filter(c => names.has(c.name) && (allowedHosts.has(c.domain.replace(/^\./, '')) || c.domain.replace(/^\./, '') === 'tradingview.com')).map(({ name, value, domain, path: cookiePath, expires }) => ({ name, value, domain, path: cookiePath, ...(Number.isFinite(expires)?{expires}:{}) })); } };
  } catch (error) { await close().catch(() => {}); throw error; }
}

export function createTradingViewAuth({ fetcher = fetch, browserFactory = openIsolatedVerification, ttlMs = 300000, sessionTtlMs = 0, profileRefreshMs = 300000, marketVerifier = fetchTradingView, sessionStore = null } = {}) {
  const attempts = new Map();
  const sessionListeners=new Set();
  let storeQueue=Promise.resolve(),storeEpoch=0,lifecycle=0,restoreTask=null,restoreAttempted=!sessionStore,restoring=false,restoreController=null;
  const persistence={enabled:Boolean(sessionStore),saved:false,error:null};
  const storeWork=work=>{const task=storeQueue.catch(()=>{}).then(work);storeQueue=task.catch(()=>{});return task;};
  function clearSaved(){
    storeEpoch++;restoreAttempted=true;restoreController?.abort();
    if(!sessionStore)return Promise.resolve();
    return storeWork(async()=>{try{await sessionStore.clear();persistence.saved=false;persistence.error=null;}catch{persistence.error='本机保存的登录未能清除，请重试退出并检查文件权限';}});
  }
  function saveSession(s){
    if(!sessionStore)return Promise.resolve();
    const epoch=storeEpoch,record={version:1,username:s.username,cookies:s.cookies.map(c=>({...c,domain:c.domain||'www.tradingview.com',path:c.path||'/'})),savedAt:Date.now()};
    return storeWork(async()=>{if(epoch!==storeEpoch)return;try{await sessionStore.save(record);if(epoch===storeEpoch){persistence.saved=true;persistence.error=null;}}catch{if(epoch===storeEpoch)persistence.error='本机登录保存失败，关闭服务后可能需要重新登录';}});
  }
  let connected = null, closed = false, sessionExpiry=null, lastSessionState={state:'disconnected',message:'未连接 TradingView 账户'};
  function notifySessionChange(reason){for(const listener of sessionListeners)try{listener({reason,username:connected?.username||null,expiresAt:connected?.expiresAt||null});}catch{}}
  async function stopAttempt(a) {
    clearInterval(a.poll); clearTimeout(a.expiry);
    const browser = a.browser; a.browser = null;
    if (browser) a.stopTask = Promise.all([a.stopTask, Promise.resolve().then(() => browser.close()).catch(() => {})]).then(() => {});
    a.controller.abort();
    await a.stopTask;
  }
  function invalidate(a, status) { a.status = status; a.cookies = []; a.verifier = ''; a.controller.abort(); clearInterval(a.poll); clearTimeout(a.expiry); }
  function isActive(a, states = ['awaiting_login', 'exchanging', 'verification_required']) {
    if (closed || attempts.get(a.id) !== a || !states.includes(a.status)) return false;
    if (a.expiresAt <= Date.now()) { invalidate(a, 'expired'); void stopAttempt(a); return false; }
    return true;
  }
  function assertActive(a, states) { if (!isActive(a, states)) throw loginError(a.status === 'expired' ? '登录步骤已过期，请重新开始' : '登录步骤已取消或失效，请重新开始'); }
  function retireSession(state,message,{clearStored=true}={}){
    lifecycle++;restoreController?.abort();
    const clearing=clearStored?clearSaved():Promise.resolve();
    const old=connected;connected=null;clearTimeout(sessionExpiry);sessionExpiry=null;
    lastSessionState={state,message,changedAt:Date.now()};
    if(old){old.cookies=[];old.authToken='';old.controller.abort();const attempt=attempts.get(old.attemptId);if(attempt?.status==='connected'&&['expired','rejected'].includes(state)){attempt.status=state==='expired'?'expired':'failed';attempt.message=message;}}
    notifySessionChange(state);
    return clearing;
  }
  function recordMarketResult(sessionId,result,tokenVersion){
    const current=connected;if(!current||current.id!==sessionId||current.controller.signal.aborted||tokenVersion!==undefined&&tokenVersion!==current.tokenVersion)return;
    if(result.code==='TV_AUTH_REJECTED'&&sessionStore){
      // A chart token can be rejected while the saved website login remains
      // valid. Obtain a fresh token from that login before asking for 2FA again.
      current.controller.abort();current.controller=new AbortController();current.authToken=null;current.tokenVersion++;
      current.profileError='账户行情令牌需要重新核验；已保留本机登录，尚未改用匿名行情';current.nextProfileCheck=0;
      current.marketVerification={state:'error',symbol:result.symbol||null,timeframe:result.timeframe||null,error:{code:'TV_AUTH_REJECTED',message:current.profileError}};
      notifySessionChange('unverified');return;
    }
    if(['TV_AUTH_REJECTED','TV_SESSION_EXPIRED'].includes(result.code)){retireSession(result.code==='TV_SESSION_EXPIRED'?'expired':'rejected',result.code==='TV_SESSION_EXPIRED'?'TradingView 账户会话已过期，请重新登录':'TradingView 拒绝账户行情令牌，请重新登录');return;}
    const entry={state:result.ok?'verified':result.code==='TV_PERMISSION_DENIED'?'denied':'error',symbol:result.symbol||null,timeframe:result.timeframe||null,host:result.host||null,access:result.access||'account',checkedAt:result.checkedAt||Date.now(),profileVerifiedAt:current.profileVerifiedAt,confirmation:result.ok?'series_completed':null,delay:result.delay||null,upstreamStatus:result.upstreamStatus||null,error:result.ok?null:{code:result.code||'TV_UNAVAILABLE',message:result.message||'本次账户行情验证未完成'}};
    current.marketVerification=entry;
    current.marketChecks=[entry,...current.marketChecks.filter(item=>item.symbol!==entry.symbol||item.timeframe!==entry.timeframe)].slice(0,16);
  }
  function getSession() {
    if(connected&&connected.expiresAt&&connected.expiresAt<=Date.now())retireSession('expired','TradingView 本机会话已到期，请重新登录；未自动转为匿名账户');
    const s=connected,tokenVersion=s?.tokenVersion;
    return s&&!s.profileError&&s.authToken?{id:s.id,authToken:s.authToken,username:s.username,isPro:s.isPro,subscription:s.subscription,expiresAt:s.expiresAt,profileVerifiedAt:s.profileVerifiedAt,signal:s.controller.signal,reportMarketResult:result=>recordMarketResult(s.id,result,tokenVersion)}:null;
  }
  const publicSession = () => {
    const privateSession=getSession(),s=connected,storage={persistence:{...persistence},restored:Boolean(s?.restored),restoring};
    if(!s)return {connected:false,authenticated:false,sessionState:lastSessionState.state,message:lastSessionState.message,marketVerification:{state:'unverified'},marketChecks:[],...storage};
    return {connected:Boolean(privateSession),authenticated:true,sessionState:privateSession?'authenticated':'unverified',username:s.username,plan:s.profileVerifiedAt?(s.isPro?'Pro':'Free'):'未确认',subscription:s.subscription,profileVerifiedAt:s.profileVerifiedAt,expiresAt:s.expiresAt,expiresSoon:Boolean(s.expiresAt&&s.expiresAt-Date.now()<300000),expiryPolicy:s.expiresAt?'已配置本机会话期限；并非上游有效期保证':'无本机固定到期时间；重启和使用时重新核验官方会话',message:s.profileError||'账户身份已核验；行情权限以各标的验证结果为准',marketVerification:s.marketVerification,marketChecks:s.marketChecks,...storage};
  };
  function newSession(username,cookies,{attemptId=null,restored=false}={}){
    return {id:randomBytes(16).toString('hex'),tokenVersion:0,attemptId,authToken:null,username,isPro:false,subscription:null,expiresAt:sessionTtlMs>0?Date.now()+sessionTtlMs:null,profileVerifiedAt:0,profileError:'已读取本机登录，正在向 TradingView 重新核验',cookies:cookies.map(c=>({...c})),controller:new AbortController(),marketVerification:{state:'unverified'},marketChecks:[],restored};
  }
  function armExpiry(s){
    clearTimeout(sessionExpiry);sessionExpiry=null;
    if(s.expiresAt){sessionExpiry=setTimeout(()=>{if(connected===s)retireSession('expired','TradingView 本机会话已到期，请重新登录');},Math.max(0,s.expiresAt-Date.now()));sessionExpiry.unref();}
  }
  function setProfile(s,user){
    if(s.authToken!==user.auth_token)s.tokenVersion++;
    s.authToken=user.auth_token;s.isPro=user.is_pro===true||user.is_premium===true||typeof user.pro_plan==='string'&&!!user.pro_plan.trim();s.subscription=typeof user.pro_plan==='string'?user.pro_plan:null;s.profileVerifiedAt=Date.now();s.profileError=null;s.nextProfileCheck=0;
  }
  async function restore({force=false}={}){
    if(closed)throw loginError('登录服务已关闭');
    if(!sessionStore)return publicSession();
    if(restoreTask){await restoreTask;return publicSession();}
    const shouldRead=!restoreAttempted||force&&!connected&&Boolean(persistence.error);
    const shouldValidate=Boolean(connected&&(force||connected.profileError&&Date.now()>=(connected.nextProfileCheck||0)));
    if(!shouldRead&&!shouldValidate)return publicSession();
    const ticket=lifecycle;restoring=true;
    restoreTask=(async()=>{
      if(shouldRead){
        restoreAttempted=true;
        let record;
        try{record=await storeWork(()=>sessionStore.load());}catch{if(ticket===lifecycle&&!closed)persistence.error='本机登录暂时无法读取，请检查文件权限后重试恢复';return;}
        if(ticket!==lifecycle||closed)return;
        persistence.error=null;persistence.saved=Boolean(record);
        if(!record)return;
        if(record.version!==1||typeof record.username!=='string'||!record.username||!Array.isArray(record.cookies)||!record.cookies.length){await retireSession('expired','本机保存的登录格式无效，请重新登录');return;}
        const s=newSession(record.username,record.cookies,{restored:true});connected=s;restoreController=s.controller;armExpiry(s);notifySessionChange('restoring');
      }
      if(ticket!==lifecycle||closed)return;
      try{await getValidatedSession({force:true,skipRestore:true});}catch{/* Public status distinguishes offline, invalid, and storage errors. */}
    })().finally(()=>{restoreTask=null;restoreController=null;restoring=false;});
    await restoreTask;return publicSession();
  }
  async function getValidatedSession({force=false,skipRestore=false}={}){
    if(closed)throw loginError('登录服务已关闭','TV_CANCELLED');
    if(!skipRestore&&!restoreAttempted)await restore();
    else if(!skipRestore&&restoreTask)await restoreTask;
    const initial=getSession(),s=connected;
    if(!s){if(['expired','rejected'].includes(lastSessionState.state))throw loginError(lastSessionState.message,lastSessionState.state==='expired'?'TV_SESSION_EXPIRED':'TV_AUTH_REJECTED');if(persistence.error)throw loginError('本机登录暂时无法读取，请重试恢复；未改用匿名会话','TV_SESSION_UNVERIFIED');return null;}
    if(s.validationTask)return s.validationTask;
    if(!force&&!s.profileError&&Date.now()-s.profileVerifiedAt<profileRefreshMs)return initial;
    if(!force&&s.profileError&&Date.now()<(s.nextProfileCheck||0))throw loginError(s.profileError,'TV_SESSION_UNVERIFIED');
    const cookies=s.cookies.map(c=>({...c}));
    s.validationTask=(async()=>{
      try{
        const user=await profile(fetcher,cookies,s.controller.signal);
        if(connected!==s||s.controller.signal.aborted)throw loginError('账户已退出或替换，旧会话核验已取消','TV_CANCELLED');
        if(!user||user.username!==s.username){await retireSession('expired','TradingView 不再接受此登录会话，请重新登录');throw loginError('TradingView 不再接受此登录会话，请重新登录','TV_SESSION_EXPIRED');}
        const wasUnverified=Boolean(s.profileError),wasPro=s.isPro,previousToken=s.authToken;
        s.cookies=cookies;setProfile(s,user);await saveSession(s);
        if(connected!==s||s.controller.signal.aborted)throw loginError('账户已退出或替换，旧会话核验已取消','TV_CANCELLED');
        if(wasUnverified||wasPro!==s.isPro||previousToken!==s.authToken)notifySessionChange('refreshed');
        return getSession();
      }catch(error){
        if(connected===s){const changed=!s.profileError;s.cookies=cookies;s.profileError='账户身份暂时无法重新核验；已保留本机登录，请稍后重试，未使用旧令牌或改用匿名会话';s.nextProfileCheck=Date.now()+30000;
          // Keep cookies rotated on an official redirect even if the destination
          // was temporarily unavailable; do not discard a still-valid login.
          await saveSession(s);if(changed)notifySessionChange('unverified');throw loginError(s.profileError,'TV_SESSION_UNVERIFIED');}
        throw error instanceof LoginError?error:loginError('账户已退出或替换，旧会话核验已取消','TV_CANCELLED');
      }finally{s.validationTask=null;}
    })();
    return s.validationTask;
  }
  async function establish(a, cookies) {
    assertActive(a, ['exchanging', 'verification_required']);
    const user = await profile(fetcher, cookies, a.controller.signal);
    assertActive(a, ['exchanging', 'verification_required']);
    if (!user) return false;
    if(connected)retireSession('disconnected','账户已替换');
    connected=newSession(user.username,cookies,{attemptId:a.id});setProfile(connected,user);
    lastSessionState={state:'authenticated',message:'账户身份已核验，尚未验证行情权限'};
    const current=connected;armExpiry(current);notifySessionChange('authenticated');
    a.status = 'connected'; a.username = user.username; a.cookies = []; a.verifier = '';
    await Promise.all([saveSession(current),stopAttempt(a)]);
    return a.status === 'connected' && attempts.get(a.id) === a && connected===current;
  }
  async function check(a) {
    if (a.busy || !isActive(a, ['verification_required'])) return;
    if(a.browser?.isClosed?.()){invalidate(a,'cancelled');a.message='官方验证窗口已关闭，登录已取消';await stopAttempt(a);return;}
    a.busy = true;
    try {
      if(typeof a.browser?.verificationVersion==='function'){
        // Native windows live in another process. Query their current state;
        // a cached version only updated by cookies() would deadlock this gate.
        const version=await a.browser.verificationVersion();
        assertActive(a, ['verification_required']);
        if(a.browser.isClosed?.()){invalidate(a,'cancelled');a.message='官方验证窗口已关闭，登录已取消';await stopAttempt(a);return;}
        if(version<=0||version===a.profileVerificationVersion&&Date.now()<(a.nextProfileCheck||0))return;
        a.profileVerificationVersion=version;a.nextProfileCheck=Date.now()+10000;
      }
      const cookies = await a.browser.cookies();
      assertActive(a, ['verification_required']);
      await establish(a, cookies);
    } catch { if (isActive(a, ['verification_required'])) a.message = '请在官方验证窗口完成操作；若窗口已关闭可取消后重试。'; }
    finally { a.busy = false; }
  }
  async function operation(action, b = {}) {
    if (closed) throw loginError('登录服务已关闭');
    if (action === 'restore') return {ok:true,...await restore({force:true})};
    if (action === 'status' && !b.attemptId) return { ok: true, ...await restore() };
    if(action==='verify'){
      const symbol=String(b.symbol||'BINANCE:BTCUSDT'),timeframe=String(b.timeframe||'1m');
      if(!/^[A-Za-z0-9_.-]{1,30}:[A-Za-z0-9_.!/-]{1,64}$/.test(symbol)||!TIMEFRAMES.includes(timeframe))throw loginError('请输入有效的交易所:标的及支持的周期');
      const session=await getValidatedSession({force:true});if(!session)throw loginError('尚未登录或会话已失效，请先完成官方登录','TV_SESSION_REQUIRED');
      try{
        const result=await marketVerifier({mapping:{symbol,instrument:symbol},timeframe,limit:2,session,signal:session.signal});
        if(connected?.id!==session.id||session.signal.aborted)throw loginError('账户已退出或替换，本次验证已取消','TV_CANCELLED');
        const evidence=result.metadata?.accountEvidence;
        if(result.access!=='account'||evidence?.access!=='account'||evidence.confirmation!=='series_completed')throw loginError('未取得可证明的账户行情响应，不能标记验证通过','TV_ACCOUNT_EVIDENCE_MISSING');
        session.reportMarketResult({ok:true,...evidence,symbol,timeframe});
      }catch(error){if(connected?.id!==session.id||session.signal.aborted)return {ok:true,...publicSession(),verificationCancelled:true};session.reportMarketResult({ok:false,code:error.code,message:error instanceof MarketError||error instanceof LoginError?error.message:'账户行情验证未完成，请稍后重试',symbol,timeframe,host:session.isPro?'prodata.tradingview.com':'data.tradingview.com'});}
      return {ok:true,...publicSession()};
    }
    if (action === 'logout') {
      const clearing=retireSession('disconnected','已退出 TradingView 账户，并清除本机保存');
      const old = [...attempts.values()]; old.forEach(a => invalidate(a, 'cancelled')); attempts.clear();
      await Promise.all([clearing,...old.map(stopAttempt)]);
      if(persistence.error)lastSessionState.message='当前账户已停止，但本机保存未能清除；重启可能恢复，请重试退出';
      return { ok: true, ...publicSession() };
    }
    if (action === 'start') {
      const clearing=retireSession('disconnected','正在重新登录，旧账户会话已停止');
      const old = [...attempts.values()]; old.forEach(a => invalidate(a, 'cancelled')); attempts.clear();
      const verifier = randomBytes(24).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('hex');
      const a = { id: randomBytes(16).toString('hex'), proof: randomBytes(24).toString('base64url'), verifier, status: 'awaiting_login', expiresAt: Date.now() + ttlMs, controller: new AbortController() };
      a.expiry = setTimeout(() => { invalidate(a, 'expired'); void stopAttempt(a); }, ttlMs); a.expiry.unref(); attempts.set(a.id, a);
      await Promise.all([clearing,...old.map(stopAttempt)]);
      assertActive(a, ['awaiting_login']);
      if(persistence.error){invalidate(a,'failed');await stopAttempt(a);lastSessionState.message='旧的本机登录未能清除，尚未开始新登录；请重试退出后再登录';throw loginError(lastSessionState.message,'TV_SESSION_STORE_ERROR');}
      const authUrl = new URL('https://auth.tradingview.com/accounts/tvd/connect/'); authUrl.searchParams.set('locale', 'en'); authUrl.searchParams.set('key', challenge); authUrl.searchParams.set('redirect_url', 'tradingview://browser-auth/');
      return { ok: true, attemptId: a.id, proof: a.proof, authUrl: authUrl.href, expiresAt: a.expiresAt, status: a.status,callbackMode:'manual-link',instructions:'在 TradingView 官方登录页面完成登录，然后点击页面底部的 “copy the secret key” 复制 tradingview://browser-auth/ 链接，粘贴到本机工作台。密码和验证码只在官方页面输入。' };
    }
    const a = attempts.get(b.attemptId);
    if (!a || !sameSecret(a.proof, b.proof)) throw loginError('登录请求无效，请重新开始');
    if(action==='frame'||action==='input'){
      assertActive(a,['verification_required']);
      const browser=a.browser;
      if(browser?.mode!=='web'||typeof browser[action]!=='function')throw loginError('此登录步骤没有网页验证窗口');
      if(browser.isClosed?.())throw loginError('验证窗口已关闭，请重新登录');
      let result;
      try{result=await browser[action](b.event);}catch(error){throw loginError(error.message);}
      assertActive(a,['verification_required']);
      return {ok:true,...(action==='frame'?{frame:result}:result)};
    }
    if (action === 'cancel') { const clearing=connected?.attemptId === a.id?retireSession('disconnected','登录已取消'):Promise.resolve(); invalidate(a, 'cancelled'); attempts.delete(a.id); await Promise.all([clearing,stopAttempt(a)]); return { ok: true, status: 'cancelled' }; }
    if (action === 'focus') {
      assertActive(a,['verification_required']);
      const browser=a.browser;
      if(!browser||browser.isClosed?.()){invalidate(a,'cancelled');await stopAttempt(a);throw loginError('验证窗口已关闭，请重新开始登录');}
      if(typeof browser.focus!=='function')throw loginError('此服务暂不支持重新显示窗口，请切换到独立 Chrome / Edge 窗口。');
      await browser.focus();
      assertActive(a,['verification_required']);
      a.message='已请求显示独立验证窗口，请在 TradingView 官方页面输入验证码。';
      return {ok:true,status:a.status,focusRequested:true,message:a.message,expiresAt:a.expiresAt};
    }
    if (action === 'status') { await check(a);const sessionState=publicSession();return a.status==='connected'?{ok:true,status:sessionState.connected?'connected':sessionState.sessionState,...sessionState}:{ok:true,status:a.status,message:a.message,expiresAt:a.expiresAt,...(a.browser?.mode==='web'?{verificationMode:'web'}:{})}; }
    if (action !== 'complete') throw loginError('无效操作');
    assertActive(a, ['awaiting_login']);
    const token = callbackToken(b.link); a.status = 'exchanging';
    try {
      const url = new URL('https://auth.tradingview.com/accounts/tvd/complete/'); url.searchParams.set('token', token); url.searchParams.set('key_source', a.verifier);
      const requestSignal = AbortSignal.any([a.controller.signal, AbortSignal.timeout(20000)]);
      const response = await fetcher(url, { method: 'POST', redirect: 'error', signal: requestSignal, headers: { 'user-agent': UA, accept: 'application/json', referer: 'https://auth.tradingview.com/' } });
      requestSignal.throwIfAborted();
      assertActive(a, ['exchanging']);
      const data = await response.json();
      requestSignal.throwIfAborted();
      assertActive(a, ['exchanging']);
      a.cookies = parseSessionCookies(response.headers.getSetCookie());
      if (['2FA_required', '2FA_challenge_not_generated'].includes(data.error) || ['2FA_required', '2FA_challenge_not_generated'].includes(data.code)) {
        const factors = data.two_factor_types;
        if (!Array.isArray(factors) || !factors.length) throw loginError('服务器未返回可用的二次验证方式');
        const factor = factors.find(f => f?.name === b.factor)?.name || factors[0]?.name;
        if (!/^[a-z][a-z0-9_-]{0,39}$/.test(factor)) throw loginError('不支持此验证方式');
        const browser = await browserFactory({ cookies: a.cookies, factor, signal: a.controller.signal });
        if (!isActive(a, ['exchanging'])) { await browser.close().catch(() => {}); assertActive(a, ['exchanging']); }
        a.browser = browser; a.status = 'verification_required'; a.verifier = ''; a.cookies = [];
        a.message=browser.mode==='web'?'请在下方 TradingView 官方页面完成二次验证。':browser.focusWarning||'请在独立的 TradingView 官方窗口完成二次验证。若窗口未显示，点击“重新显示验证窗口”。';
        a.poll = setInterval(() => void check(a), 2000); a.poll.unref();
        return { ok: true, status: a.status, factor, message: a.message, expiresAt: a.expiresAt,...(browser.mode==='web'?{verificationMode:'web'}:{}) };
      }
      if (!response.ok || !(await establish(a, a.cookies))) throw loginError('登录尚未完成，未取得有效账户会话');
      return { ok: true, status: 'connected', ...publicSession() };
    } catch (error) {
      if (isActive(a)) invalidate(a, 'failed');
      await stopAttempt(a);
      throw loginError(publicError(error));
    }
  }
  async function handle(req, res, url) {
    if (!url.pathname.startsWith('/api/tradingview/auth/')) return false;
    const respond = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value)); };
    try {
      const match = /^\/api\/tradingview\/auth\/(start|complete|status|cancel|logout|verify|focus|restore|frame|input)$/.exec(url.pathname);
      if (!match) throw loginError('无效操作');
      const action = match[1];
      if (req.method === 'GET' && action === 'status') { respond(200, await operation('status')); return true; }
      if (req.method !== 'POST') throw loginError('无效操作');
      if (!isWorkspaceOrigin(req)) { respond(403, { ok: false, error: { message: '仅接受当前工作台操作' } }); return true; }
      // JSON POSTs require a browser CORS preflight; HTML forms cannot drive login/logout.
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) { respond(415, { ok: false, error: { message: '请求必须为 JSON' } }); return true; }
      let input = '';
      req.setEncoding?.('utf8');for await (const chunk of req) { input += chunk; if (Buffer.byteLength(input) > 16384) throw loginError('请求过大'); }
      let body; try { body = JSON.parse(input || '{}'); } catch { throw loginError('请求 JSON 无效'); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw loginError('请求 JSON 无效');
      respond(200, await operation(action, body));
    } catch (error) { respond(400, { ok: false, error: { code:error.code||'TV_AUTH_ERROR',message: publicError(error) } }); }
    return true;
  }
  return { handle, operation, getSession, getValidatedSession,restore,subscribe(listener){if(typeof listener!=='function')throw TypeError('会话监听器必须是函数');sessionListeners.add(listener);return()=>sessionListeners.delete(listener);}, async close() { if (closed) return; closed = true; retireSession('disconnected',sessionStore?'本机服务已关闭，保存的登录将在下次启动时重新核验':'本机服务已关闭',{clearStored:false}); const old = [...attempts.values()]; old.forEach(a => invalidate(a, 'cancelled')); attempts.clear(); await Promise.all([storeQueue,...old.map(stopAttempt)]);sessionListeners.clear(); } };
}
let verificationBrowserFactory=openIsolatedVerification;
export function setVerificationBrowserFactory(factory){if(typeof factory!=='function')throw TypeError('需要验证窗口工厂');verificationBrowserFactory=factory;}
export const tradingViewAuth = createTradingViewAuth({sessionStore:createTradingViewSessionStore(),browserFactory:options=>verificationBrowserFactory(options)});
export const getTradingViewSession = () => tradingViewAuth.getValidatedSession();
export const onTradingViewSessionChange = listener => tradingViewAuth.subscribe(listener);
