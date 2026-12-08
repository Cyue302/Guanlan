import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,access} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createTradingViewAuth,parseSessionCookies} from '../tradingview-auth.mjs';
import {createTradingViewSessionStore} from '../tradingview-session-store.mjs';

const defer=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const copy=value=>value==null?value:structuredClone(value);
const cookie={name:'sessionid',value:'saved-login',domain:'.tradingview.com',path:'/',secure:true,httpOnly:true};
const record=()=>({version:1,username:'tester',cookies:[{...cookie}],savedAt:Date.now()});
const profile=(username='tester',token='fresh-token',headers={})=>new Response(`var user=${JSON.stringify({username,auth_token:token,is_pro:false})};`,{headers});
const exchange=()=>new Response('{}',{headers:{'set-cookie':'sessionid=login; Domain=.tradingview.com; Path=/'}});
const login=async auth=>{const start=await auth.operation('start');return auth.operation('complete',{...start,link:'tradingview://browser-auth/?token=callback'});};
function memoryStore(value=null){
  const state={value:copy(value),calls:[],active:0,maxActive:0,before:null};
  const call=async(action,input)=>{state.calls.push(action);state.active++;state.maxActive=Math.max(state.maxActive,state.active);try{await state.before?.(action,input);if(action==='load')return copy(state.value);if(action==='save')state.value=copy(input);else state.value=null;}finally{state.active--;}};
  state.store={load:()=>call('load'),save:value=>call('save',value),clear:()=>call('clear')};return state;
}

test('real temporary encrypted store: login, close, fresh instance restore, logout, next instance stays logged out',async()=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'tv-lifecycle-test-'));
  let first,second,third;
  try{
    first=createTradingViewAuth({sessionStore:createTradingViewSessionStore({directory}),fetcher:async url=>String(url).includes('/complete/')?exchange():profile()});
    const logged=await login(first);assert.equal(logged.connected,true);assert.equal(logged.persistence.saved,true);assert.equal(logged.expiresAt,null);
    await first.close();await access(path.join(directory,'session.enc.json'));
    let requests=0;
    second=createTradingViewAuth({sessionStore:createTradingViewSessionStore({directory}),fetcher:async(url,options)=>{requests++;assert.equal(String(url),'https://www.tradingview.com/');assert.match(options.headers.cookie,/sessionid=login/);return profile('tester','after-restart');}});
    const restored=await second.restore();assert.equal(restored.restored,true);assert.equal(restored.connected,true);assert.equal(restored.persistence.saved,true);assert.equal(second.getSession().authToken,'after-restart');assert.equal(requests,1);
    const stored=await createTradingViewSessionStore({directory}).load();assert.deepEqual(Object.keys(stored).sort(),['cookies','savedAt','username','version']);assert.doesNotMatch(JSON.stringify(stored),/after-restart|authToken|auth_token/);
    const logout=await second.operation('logout');assert.equal(logout.persistence.saved,false);assert.equal(logout.connected,false);await assert.rejects(access(path.join(directory,'session.enc.json')));await second.close();
    third=createTradingViewAuth({sessionStore:createTradingViewSessionStore({directory}),fetcher:async()=>{throw Error('must not request');}});
    assert.equal((await third.restore()).authenticated,false);assert.equal(await third.getValidatedSession(),null);
  }finally{await Promise.all([first?.close(),second?.close(),third?.close()]);await rm(directory,{recursive:true,force:true});}
});

test('restore is single flight and never exposes saved cookies or short-lived tokens',async()=>{
  const store=memoryStore(record()),entered=defer(),reply=defer();let requests=0;
  const auth=createTradingViewAuth({sessionStore:store.store,fetcher:async()=>{requests++;entered.resolve();return reply.promise;}});
  try{const a=auth.restore(),b=auth.operation('status'),c=auth.getValidatedSession();await entered.promise;assert.equal(auth.getSession(),null);reply.resolve(profile());const [one,two,privateSession]=await Promise.all([a,b,c]);assert(one.connected&&two.connected);assert(privateSession.authToken);assert.equal(requests,1);assert.equal(store.calls.filter(x=>x==='load').length,1);assert.equal(one.restoring,false);assert.doesNotMatch(JSON.stringify(one),/saved-login|fresh-token|authToken|auth_token|cookies/);}finally{reply.resolve(profile());await auth.close();}
});

for(const action of ['logout','start','close'])test(`${action} during restore prevents a late profile from reviving or saving the old account`,async()=>{
  const store=memoryStore(record()),entered=defer(),reply=defer();
  const auth=createTradingViewAuth({sessionStore:store.store,fetcher:async()=>{entered.resolve();return reply.promise;}});
  try{const pending=auth.restore();await entered.promise;if(action==='close')await auth.close();else await auth.operation(action);reply.resolve(profile());await pending;assert.equal(auth.getSession(),null);assert.equal(store.calls.filter(x=>x==='save').length,0);assert.equal(Boolean(store.value),action==='close');}finally{reply.resolve(profile());await auth.close();}
});

test('logout while storage load is pending queues clear and does not request the old profile',async()=>{
  const store=memoryStore(record()),entered=defer(),release=defer();store.before=async action=>{if(action==='load'){entered.resolve();await release.promise;}};
  const auth=createTradingViewAuth({sessionStore:store.store,fetcher:async()=>{throw Error('must not request');}});
  try{const pending=auth.restore();await entered.promise;const logout=auth.operation('logout');release.resolve();await Promise.all([pending,logout]);assert.equal(store.value,null);assert.equal(auth.getSession(),null);assert.equal(store.maxActive,1);assert.deepEqual(store.calls,['load','clear']);}finally{release.resolve();await auth.close();}
});

test('logout waits for an already-started save and its queued clear wins',async()=>{
  const store=memoryStore(),entered=defer(),release=defer();store.before=async action=>{if(action==='save'){entered.resolve();await release.promise;}};
  const auth=createTradingViewAuth({sessionStore:store.store,fetcher:async url=>String(url).includes('/complete/')?exchange():profile()});
  try{const loggingIn=login(auth).catch(e=>e);await entered.promise;let done=false;const logout=auth.operation('logout').then(r=>{done=true;return r;});await Promise.resolve();assert.equal(done,false);release.resolve();await logout;assert(await loggingIn instanceof Error);assert.equal(store.value,null);assert.equal(store.maxActive,1);assert.equal(store.calls.at(-1),'clear');}finally{release.resolve();await auth.close();}
});

for(const [label,reply] of [
  ['network',()=>{throw Error('private network detail');}],
  ['403 challenge',()=>new Response('<html>Challenge</html>',{status:403})],
  ['HTTP-200 rate limit',()=>new Response('{"code":"rate_limit"}')],
  ['unknown HTML',()=>new Response('<html>Temporary gateway</html>')],
  ['missing auth field',()=>new Response('var user={"username":"tester"};')],
  ['malformed bootstrap',()=>new Response('var user={broken()};')]
])test(`restore preserves the login on ${label} and explicit retry recovers`,async()=>{
  const store=memoryStore(record());let fail=true,requests=0;
  const auth=createTradingViewAuth({sessionStore:store.store,fetcher:async()=>{requests++;return fail?reply():profile();}});
  try{const pending=await auth.restore();assert.equal(pending.connected,false);assert.equal(pending.authenticated,true);assert.equal(pending.sessionState,'unverified');assert.equal(pending.persistence.saved,true);assert.equal(store.calls.includes('clear'),false);assert.equal(auth.getSession(),null);await assert.rejects(auth.getValidatedSession(),e=>e.code==='TV_SESSION_UNVERIFIED');assert.equal(requests,1);assert.doesNotMatch(JSON.stringify(pending),/private network detail|saved-login/);
    fail=false;const recovered=await auth.operation('restore');assert.equal(recovered.connected,true);assert.equal(recovered.restored,true);assert.equal(requests,2);
  }finally{await auth.close();}
});

for(const [label,reply] of [
  ['401',()=>new Response('',{status:401})],
  ['explicit anonymous',()=>new Response('var user={"username":"","auth_token":"unauthorized_user_token"};')],
  ['known Guest bootstrap',()=>new Response('var user={"username":"Guest","following":"0","followers":"0","ignore_list":[],"available_offers":{}};')],
  ['different account',()=>profile('someone-else')]
])test(`confirmed ${label} clears the stored login and blocks anonymous fallback`,async()=>{
  const store=memoryStore(record()),auth=createTradingViewAuth({sessionStore:store.store,fetcher:async()=>reply()});
  try{const status=await auth.restore();assert.equal(status.sessionState,'expired');assert.equal(status.persistence.saved,false);assert.equal(store.value,null);await assert.rejects(auth.getValidatedSession(),e=>e.code==='TV_SESSION_EXPIRED');}finally{await auth.close();}
});

test('official redirects merge rotated cookies, delete old cookies and preserve unrelated paths',async()=>{
  const initial=record();initial.cookies.push({...cookie,name:'sessionid_sign',value:'old-sign'},{...cookie,path:'/other',value:'other-path'});const store=memoryStore(initial);let n=0;
  const auth=createTradingViewAuth({sessionStore:store.store,fetcher:async(_url,options)=>{n++;if(n===1)return new Response('',{status:302,headers:[['location','/chart/'],['set-cookie','sessionid=rotated; Domain=tradingview.com; Path=/'],['set-cookie','sessionid_sign=; Domain=.tradingview.com; Path=/; Max-Age=0']]});assert.match(options.headers.cookie,/sessionid=rotated/);assert.doesNotMatch(options.headers.cookie,/old-sign|saved-login/);return profile('tester','token',{ 'set-cookie':'csrftoken=csrf; Path=/' });}});
  try{assert.equal((await auth.restore()).connected,true);assert.equal(store.value.cookies.filter(c=>c.name==='sessionid'&&c.path==='/').length,1);assert.equal(store.value.cookies.find(c=>c.name==='sessionid'&&c.path==='/').value,'rotated');assert(store.value.cookies.some(c=>c.path==='/other'));assert(!store.value.cookies.some(c=>c.name==='sessionid_sign'));assert.equal(store.value.cookies.find(c=>c.name==='csrftoken').domain,'www.tradingview.com');}finally{await auth.close();}
});

test('cookie deletion treats a leading domain dot equivalently and respects expiry',()=>{
  const result=parseSessionCookies(['sessionid=; Domain=tradingview.com; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT'],[cookie]);assert.deepEqual(result,[]);
});

test('load and save errors are safe and retryable; logout clear failure never claims removal',async()=>{
  const store=memoryStore(record());let failure='load';store.before=async action=>{if(action===failure)throw Error('secret filesystem path');};
  const auth=createTradingViewAuth({sessionStore:store.store,fetcher:async()=>profile()});
  try{let state=await auth.restore();assert(state.persistence.error);assert.equal(state.connected,false);await assert.rejects(auth.getValidatedSession(),e=>e.code==='TV_SESSION_UNVERIFIED');assert.doesNotMatch(JSON.stringify(state),/secret filesystem path/);
    failure='save';state=await auth.operation('restore');assert.equal(state.connected,true);assert(state.persistence.error);assert.equal(state.persistence.saved,true);
    failure='clear';state=await auth.operation('logout');assert.equal(state.connected,false);assert.equal(state.persistence.saved,true);assert.match(state.message,/未能清除/);assert(state.persistence.error);assert(store.value);
    await assert.rejects(auth.operation('start'),e=>e.code==='TV_SESSION_STORE_ERROR');assert.equal(auth.getSession(),null);
    failure=null;state=await auth.operation('logout');assert.equal(state.persistence.saved,false);assert.equal(state.persistence.error,null);assert.equal(store.value,null);
  }finally{await auth.close();}
});

test('rejected chart token revalidates a still-valid saved login instead of deleting it',async()=>{
  const store=memoryStore(record());let token='first';const auth=createTradingViewAuth({sessionStore:store.store,fetcher:async()=>profile('tester',token)});
  try{await auth.restore();const session=auth.getSession();session.reportMarketResult({ok:false,code:'TV_AUTH_REJECTED',symbol:'NASDAQ:AAPL'});assert(session.signal.aborted);assert.equal(auth.getSession(),null);assert(store.value);token='fresh-after-rejection';const current=await auth.getValidatedSession();assert.equal(current.authToken,token);assert.equal(store.calls.includes('clear'),false);}finally{await auth.close();}
});
