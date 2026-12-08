import test from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {callbackToken,parseSessionCookies,parseUserProfile,createTradingViewAuth} from '../tradingview-auth.mjs';
import {openIsolatedVerification} from '../tradingview-auth.mjs';
import {Readable,PassThrough} from 'node:stream';
import {EventEmitter} from 'node:events';
import {access} from 'node:fs/promises';
import {MarketError} from '../market-data/common.mjs';

const authDeferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
const authProfile=()=>new Response('var user={"username":"tester","auth_token":"private-token","pro_plan":"pro"};');
const authExchange=()=>new Response('{}',{headers:{'set-cookie':'sessionid=test; Domain=tradingview.com'}});
const auth2FA=()=>new Response(JSON.stringify({error:'2FA_required',two_factor_types:[{name:'totp'}]}),{headers:{'set-cookie':'sessionid=test; Domain=.tradingview.com'}});
const authComplete=(auth,start)=>auth.operation('complete',{...start,link:'tradingview://browser-auth/?token=test'});

for(const action of ['cancel','logout','start','close'])test(`${action} during pending profile cannot reconnect when the old request finishes`,async()=>{
  const entered=authDeferred(),response=authDeferred();
  const auth=createTradingViewAuth({fetcher:async url=>{if(String(url).includes('/complete/'))return authExchange();entered.resolve();return response.promise;}});
  try{const start=await auth.operation('start');const pending=authComplete(auth,start).catch(e=>e);await entered.promise;
    if(action==='close')await auth.close();else await auth.operation(action,action==='cancel'?start:{});
    response.resolve(authProfile());assert(await pending instanceof Error);assert.equal(auth.getSession(),null);
  }finally{await auth.close();}
});

test('expiry aborts a pending exchange and never opens a late 2FA browser',async()=>{
  const entered=authDeferred(),response=authDeferred();let browsers=0,signal;
  const auth=createTradingViewAuth({ttlMs:20,fetcher:async(_url,options)=>{signal=options.signal;entered.resolve();return response.promise;},browserFactory:async()=>{browsers++;return{close:async()=>{}};}});
  try{const start=await auth.operation('start');const pending=authComplete(auth,start).catch(e=>e);await entered.promise;await new Promise(r=>setTimeout(r,35));
    assert(signal.aborted);response.resolve(auth2FA());assert(await pending instanceof Error);assert.equal(browsers,0);assert.equal(auth.getSession(),null);assert.equal((await auth.operation('status',start)).status,'expired');
  }finally{await auth.close();}
});

test('a browser factory finishing after cancellation is closed and cannot start polling',async()=>{
  const entered=authDeferred(),browser=authDeferred();let closes=0,reads=0;
  const auth=createTradingViewAuth({fetcher:async()=>auth2FA(),browserFactory:async()=>{entered.resolve();return browser.promise;}});
  try{const start=await auth.operation('start');const pending=authComplete(auth,start).catch(e=>e);await entered.promise;await auth.operation('cancel',start);
    browser.resolve({close:async()=>{closes++;},cookies:async()=>{reads++;return[];}});assert(await pending instanceof Error);assert.equal(closes,1);assert.equal(reads,0);assert.equal(auth.getSession(),null);
  }finally{await auth.close();}
});

test('cancellation during a 2FA cookie read cannot establish an authenticated session',async()=>{
  const entered=authDeferred(),cookies=authDeferred();let profiles=0;
  const auth=createTradingViewAuth({fetcher:async url=>{if(String(url).includes('/complete/'))return auth2FA();profiles++;return authProfile();},browserFactory:async()=>({close:async()=>{},cookies:async()=>{entered.resolve();return cookies.promise;}})});
  try{const start=await auth.operation('start');await authComplete(auth,start);const pending=auth.operation('status',start);await entered.promise;await auth.operation('cancel',start);cookies.resolve([{name:'sessionid',value:'test'}]);
    assert.equal((await pending).status,'cancelled');assert.equal(profiles,0);assert.equal(auth.getSession(),null);
  }finally{await auth.close();}
});

test('cancelling while the verified helper closes revokes that attempt and waits for its cleanup',async()=>{
  const closing=authDeferred(),closed=authDeferred();
  const auth=createTradingViewAuth({fetcher:async url=>String(url).includes('/complete/')?auth2FA():authProfile(),browserFactory:async()=>({cookies:async()=>[{name:'sessionid',value:'test'}],close:async()=>{closing.resolve();await closed.promise;}})});
  try{const start=await auth.operation('start');await authComplete(auth,start);const checking=auth.operation('status',start);await closing.promise;
    assert(auth.getSession());let cancelReturned=false;const cancelling=auth.operation('cancel',start).then(()=>{cancelReturned=true;});
    await Promise.resolve();assert.equal(auth.getSession(),null);assert.equal(cancelReturned,false);closed.resolve();await cancelling;
    assert.equal((await checking).status,'cancelled');assert.equal(auth.getSession(),null);
  }finally{closed.resolve();await auth.close();}
});

test('pro_plan is recognized and host-only auth cookies are not broadened to www',async()=>{
  const auth=createTradingViewAuth({fetcher:async(url,options)=>{if(String(url).includes('/complete/'))return new Response('{}',{headers:[['set-cookie','sessionid=shared; Domain=tradingview.com'],['set-cookie','device_t=auth-only']]});assert.equal(options.headers.cookie,'sessionid=shared');return authProfile();}});
  try{const start=await auth.operation('start');const result=await authComplete(auth,start);assert.equal(result.plan,'Pro');assert.equal(auth.getSession().isPro,true);}finally{await auth.close();}
});

test('upstream error text cannot leak callback tokens through public error messages',async()=>{
  const auth=createTradingViewAuth({fetcher:async()=>{throw Error('验证 failed secret-callback-token');}});
  try{const start=await auth.operation('start');await assert.rejects(authComplete(auth,start),e=>!e.message.includes('secret-callback-token'));assert.equal((await auth.operation('status',start)).status,'failed');}finally{await auth.close();}
});

test('auth HTTP handler rejects cross-origin JSON and HTML-form CSRF requests',async()=>{
  const auth=createTradingViewAuth({fetcher:async()=>{throw Error('must not fetch');}});
  const request=async headers=>{const req=Readable.from(['{}']);req.method='POST';req.headers={host:'localhost:4173',...headers};let result;const res={writeHead(status){this.status=status;},end(body){result={status:this.status,...JSON.parse(body)};}};await auth.handle(req,res,new URL('http://localhost:4173/api/tradingview/auth/start'));return result;};
  try{assert.equal((await request({'content-type':'application/json',origin:'https://evil.test'})).status,403);assert.equal((await request({'content-type':'text/plain'})).status,415);assert.equal((await request({'content-type':'application/json',origin:'http://localhost:4173'})).status,'awaiting_login');}finally{await auth.close();}
});

test('isolated helper uses a temporary profile, private pipe, and cleans it on abort (mock process)',async()=>{
  const signal=new AbortController();let directory,args,child;const commands=[];
  const spawnProcess=(_executable,argv,options)=>{
    args=argv;directory=argv.find(a=>a.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);assert.deepEqual(options.stdio,['ignore','ignore','ignore','pipe','pipe']);
    child=new EventEmitter();child.stdio=[null,null,null,new PassThrough(),new PassThrough()];child.kill=()=>{queueMicrotask(()=>child.emit('exit',null,'SIGTERM'));return true;};
    child.stdio[3].on('data',chunk=>{const message=JSON.parse(chunk.toString().replace(/\0$/,''));commands.push(message);const result=message.method==='Target.createTarget'?{targetId:'t'}:message.method==='Target.attachToTarget'?{sessionId:'s'}:message.method==='Browser.getWindowForTarget'?{windowId:42}:message.method==='Network.getCookies'?{cookies:[{name:'sessionid',value:'test',domain:'.tradingview.com',path:'/'}]}:{};queueMicrotask(()=>child.stdio[4].write(JSON.stringify({id:message.id,result})+'\0'));});return child;
  };
  const helper=await openIsolatedVerification({cookies:[{name:'sessionid',value:'test',domain:'.tradingview.com',path:'/'}],factor:'totp',signal:signal.signal},{spawnProcess,candidates:[process.execPath]});
  assert(args.includes('--remote-debugging-pipe'));assert(!args.some(a=>a.startsWith('--remote-debugging-port')));assert.match(directory,/research-tv-auth-/);assert.equal(commands.find(c=>c.method==='Page.navigate').params.url,'https://www.tradingview.com/accounts/two-factor/complete/totp/');
  assert.equal(commands.find(c=>c.method==='Network.enable').params.maxPostDataSize,1);
  assert(args.includes('--new-window'));
  assert.deepEqual(commands.slice(-4).map(c=>[c.method,c.params,c.sessionId]),[
    ['Browser.getWindowForTarget',{targetId:'t'},undefined],
    ['Browser.setWindowBounds',{windowId:42,bounds:{windowState:'normal'}},undefined],
    ['Target.activateTarget',{targetId:'t'},undefined],
    ['Page.bringToFront',{},'s']
  ]);
  assert.equal(helper.focusWarning,undefined);
  const beforeFocus=commands.length;assert.deepEqual(await helper.focus(),{focusRequested:true});
  assert.equal(commands.length-beforeFocus,4);assert.equal(commands.filter(c=>c.method==='Page.navigate').length,1);
  assert.equal(commands.filter(c=>c.method==='Target.createTarget').length,1);
  assert(!commands.some(c=>['Network.getRequestPostData','Network.getResponseBody'].includes(c.method)));
  assert.equal(helper.verificationVersion(),0);
  child.stdio[4].write(JSON.stringify({sessionId:'s',method:'Network.responseReceived',params:{requestId:'verify-1',response:{url:'https://www.tradingview.com/accounts/two-factor/signin/totp/',status:200}}})+'\0');
  child.stdio[4].write(JSON.stringify({sessionId:'s',method:'Network.loadingFinished',params:{requestId:'verify-1'}})+'\0');
  assert.equal(helper.verificationVersion(),1);
  assert.equal((await helper.cookies())[0].value,'test');signal.abort();await helper.close();await assert.rejects(access(directory));await assert.rejects(helper.cookies(),/关闭/);assert.equal(helper.isClosed(),true);await assert.rejects(helper.focus(),/关闭/);
});
test('desktop callback and cookies accept only exact intended destinations',()=>{assert.equal(callbackToken('tradingview://browser-auth/?token=test'),'test');for(const url of ['https://example.com/?token=t','tradingview://browser-auth/?token=a&token=b','tradingview://browser-auth/?token=a&url=https://e.com','tradingview://browser-auth/?token=a#extra'])assert.throws(()=>callbackToken(url));assert.throws(()=>parseSessionCookies(['sessionid=a; Domain=evil.com']));assert.equal(parseSessionCookies(['sessionid=a; Domain=.tradingview.com'])[0].name,'sessionid');});
test('a profile needs both a real username and auth token; JSON is parsed without execution',()=>{assert.equal(parseUserProfile('var user={"username":"a"};'),null);assert.equal(parseUserProfile('var user={"username":"a","auth_token":"unauthorized_user_token"};'),null);assert.equal(parseUserProfile('var user = {\n"username":"a","auth_token":"token"\n};').username,'a');assert.equal(parseUserProfile('var user={evil()};'),null);});
test('PKCE callback exchange verifies complete authenticated profile and keeps tokens server-side',async()=>{let challenge;const auth=createTradingViewAuth({fetcher:async(url)=>{if(String(url).includes('/complete/')){const u=new URL(url);assert.equal(createHash('sha256').update(u.searchParams.get('key_source')).digest('hex'),challenge);return new Response('{}',{headers:{'set-cookie':'sessionid=test; Domain=.tradingview.com'}});}return new Response('var user={"username":"tester","auth_token":"private-token"};');}});try{const start=await auth.operation('start');challenge=new URL(start.authUrl).searchParams.get('key');await assert.rejects(auth.operation('complete',{attemptId:start.attemptId,proof:'wrong',link:'tradingview://browser-auth/?token=t'}));const result=await auth.operation('complete',{...start,link:'tradingview://browser-auth/?token=t'});assert.equal(result.status,'connected');assert.doesNotMatch(JSON.stringify(result),/private-token|sessionid/);assert.equal(auth.getSession().authToken,'private-token');await auth.operation('logout');assert.equal(auth.getSession(),null);}finally{await auth.close();}});
test('2FA is not considered authenticated on HTTP 200; unchanged cookies can complete after official verification',async()=>{let verified=false,closed=false;const auth=createTradingViewAuth({browserFactory:async()=>({cookies:async()=>[{name:'sessionid',value:'same'}],close:async()=>{closed=true;}}),fetcher:async url=>String(url).includes('/complete/')?new Response(JSON.stringify({error:'2FA_challenge_not_generated',two_factor_types:[{name:'totp'}]}),{headers:{'set-cookie':'sessionid=same; Domain=.tradingview.com'}}):new Response(verified?'var user={"username":"tester","auth_token":"verified"};':'var user={};')});try{const start=await auth.operation('start'),reply=await auth.operation('complete',{...start,link:'tradingview://browser-auth/?token=test'});assert.equal(reply.status,'verification_required');assert.equal(auth.getSession(),null);assert.equal((await auth.operation('status',start)).status,'verification_required');verified=true;assert.equal((await auth.operation('status',start)).status,'connected');assert.equal(closed,true);}finally{await auth.close();}});

async function authenticatedService(options={}){
  const auth=createTradingViewAuth({fetcher:async url=>String(url).includes('/complete/')?authExchange():authProfile(),...options});
  const start=await auth.operation('start');await authComplete(auth,start);return {auth,start};
}
const accountEvidence=({session,mapping,timeframe})=>({access:'account',metadata:{accountEvidence:{state:'verified',access:'account',symbol:mapping.symbol,timeframe,host:session.isPro?'prodata.tradingview.com':'data.tradingview.com',checkedAt:Date.now(),confirmation:'series_completed',upstreamStatus:'delayed_streaming_900',delay:{status:'delayed',seconds:900,label:'延迟 15 分钟'}}}});

test('a completed profile login is explicitly unverified for market permissions until a concrete account series succeeds',async()=>{
  let calls=0;const {auth}=await authenticatedService({marketVerifier:async request=>{calls++;assert.equal(request.session.authToken,'private-token');return accountEvidence(request);}});
  try{let status=await auth.operation('status');assert.equal(status.sessionState,'authenticated');assert.equal(status.marketVerification.state,'unverified');assert.equal(calls,0);
    status=await auth.operation('verify',{symbol:'NASDAQ:AAPL',timeframe:'1m'});assert.equal(status.marketVerification.state,'verified');assert.equal(status.marketVerification.access,'account');assert.equal(status.marketVerification.delay.seconds,900);assert.equal(status.marketVerification.symbol,'NASDAQ:AAPL');assert.equal(status.marketChecks.length,1);assert.equal(status.subscription,'pro');assert.doesNotMatch(JSON.stringify(status),/private-token|sessionid|authToken|cookies/);
  }finally{await auth.close();}
});

test('a public fallback cannot satisfy explicit account market verification',async()=>{
  const {auth}=await authenticatedService({marketVerifier:async()=>({access:'public',metadata:{accountEvidence:{access:'public',confirmation:'series_completed'}}})});
  try{const status=await auth.operation('verify');assert.equal(status.marketVerification.state,'error');assert.equal(status.marketVerification.error.code,'TV_ACCOUNT_EVIDENCE_MISSING');assert.equal(status.connected,true);}finally{await auth.close();}
});

test('exchange permission denial keeps account identity but reports the exact failed market',async()=>{
  const {auth}=await authenticatedService({marketVerifier:async()=>{throw new MarketError('TV_PERMISSION_DENIED','此账户无该市场权限',403);}});
  try{const status=await auth.operation('verify',{symbol:'NASDAQ:AAPL',timeframe:'1m'});assert.equal(status.connected,true);assert.equal(status.marketVerification.state,'denied');assert.equal(status.marketVerification.error.message,'此账户无该市场权限');assert(auth.getSession());}finally{await auth.close();}
});

test('rejected account token retires the session and never silently becomes anonymous',async()=>{
  const {auth}=await authenticatedService({marketVerifier:async({session,mapping,timeframe})=>{session.reportMarketResult({ok:false,code:'TV_AUTH_REJECTED',symbol:mapping.symbol,timeframe});throw new MarketError('TV_AUTH_REJECTED','重新登录',401);}});
  try{const status=await auth.operation('verify');assert.equal(status.connected,false);assert.equal(status.sessionState,'rejected');assert.equal(auth.getSession(),null);await assert.rejects(auth.getValidatedSession(),e=>e.code==='TV_AUTH_REJECTED');await auth.operation('logout');assert.equal(await auth.getValidatedSession(),null);}finally{await auth.close();}
});

test('expired official profile produces an expiry warning and blocks anonymous fallback',async()=>{
  let valid=true;const {auth}=await authenticatedService({profileRefreshMs:0,fetcher:async url=>String(url).includes('/complete/')?authExchange():valid?authProfile():new Response('var user={"username":"","auth_token":"unauthorized_user_token"};')});
  try{valid=false;await assert.rejects(auth.getValidatedSession(),e=>e.code==='TV_SESSION_EXPIRED');const status=await auth.operation('status');assert.equal(status.connected,false);assert.equal(status.sessionState,'expired');await assert.rejects(auth.getValidatedSession(),e=>e.code==='TV_SESSION_EXPIRED');}finally{await auth.close();}
});

test('temporary profile failure or HTTP-200 rate limit remains unverified and can recover without fabricating logout',async()=>{
  let mode='valid';const {auth}=await authenticatedService({profileRefreshMs:0,fetcher:async url=>{if(String(url).includes('/complete/'))return authExchange();if(mode==='rate')return new Response('{"error":"busy","code":"rate_limit"}');if(mode==='network')throw Error('network secret');return authProfile();}});
  try{for(const value of ['rate','network']){mode=value;await assert.rejects(auth.getValidatedSession(),e=>e.code==='TV_SESSION_UNVERIFIED');const status=await auth.operation('status');assert.equal(status.connected,false);assert.equal(status.authenticated,true);assert.equal(status.sessionState,'unverified');assert.doesNotMatch(JSON.stringify(status),/network secret/);}
    mode='valid';assert(await auth.getValidatedSession({force:true}));assert.equal((await auth.operation('status')).connected,true);
  }finally{await auth.close();}
});

test('local expiry aborts active account work and remains visible until deliberate logout or relogin',async()=>{
  const {auth}=await authenticatedService({sessionTtlMs:20});
  try{const session=auth.getSession();await new Promise(resolve=>setTimeout(resolve,35));assert(session.signal.aborted);const status=await auth.operation('status');assert.equal(status.sessionState,'expired');assert.equal(status.connected,false);await assert.rejects(auth.getValidatedSession(),e=>e.code==='TV_SESSION_EXPIRED');}finally{await auth.close();}
});

test('late profile refresh after logout cannot revive the account',async()=>{
  const entered=authDeferred(),reply=authDeferred();let refresh=false;
  const {auth}=await authenticatedService({fetcher:async url=>{if(String(url).includes('/complete/'))return authExchange();if(refresh){entered.resolve();return reply.promise;}return authProfile();}});
  try{refresh=true;const pending=auth.getValidatedSession({force:true}).catch(e=>e);await entered.promise;await auth.operation('logout');reply.resolve(authProfile());assert(await pending instanceof Error);assert.equal(auth.getSession(),null);assert.equal((await auth.operation('status')).sessionState,'disconnected');}finally{await auth.close();}
});

test('old-token failures cannot revoke a newly refreshed token and old sessions cannot alter a replacement login',async()=>{
  let token='one';const {auth}=await authenticatedService({fetcher:async url=>String(url).includes('/complete/')?authExchange():new Response(`var user={"username":"tester","auth_token":"${token}"};`)});
  try{const old=auth.getSession();token='two';await auth.getValidatedSession({force:true});old.reportMarketResult({ok:false,code:'TV_AUTH_REJECTED'});assert.equal(auth.getSession().authToken,'two');
    const current=auth.getSession();const next=await auth.operation('start');token='three';await authComplete(auth,next);assert(current.signal.aborted);current.reportMarketResult({ok:false,code:'TV_AUTH_REJECTED'});assert.equal(auth.getSession().authToken,'three');
  }finally{await auth.close();}
});

test('2FA waits for official verification activity and succeeds with unchanged cookies',async()=>{
  let version=0,profiles=0;const auth=createTradingViewAuth({fetcher:async url=>{if(String(url).includes('/complete/'))return auth2FA();profiles++;return authProfile();},browserFactory:async()=>({close:async()=>{},verificationVersion:()=>version,isClosed:()=>false,cookies:async()=>[{name:'sessionid',value:'unchanged'}]})});
  try{const start=await auth.operation('start');await authComplete(auth,start);await auth.operation('status',start);await auth.operation('status',start);assert.equal(profiles,0);version=1;assert.equal((await auth.operation('status',start)).status,'connected');assert.equal(profiles,1);}finally{await auth.close();}
});

test('closing the official verification window cancels the pending attempt',async()=>{
  let closed=false;const auth=createTradingViewAuth({fetcher:async()=>auth2FA(),browserFactory:async()=>({close:async()=>{},isClosed:()=>closed,cookies:async()=>[]})});
  try{const start=await auth.operation('start');await authComplete(auth,start);closed=true;assert.equal((await auth.operation('status',start)).status,'cancelled');assert.equal(auth.getSession(),null);}finally{await auth.close();}
});

test('in-memory authentication does not survive service recreation',async()=>{
  const {auth}=await authenticatedService();await auth.close();const fresh=createTradingViewAuth();try{const status=await fresh.operation('status');assert.equal(status.connected,false);assert.equal(status.sessionState,'disconnected');assert.equal(await fresh.getValidatedSession(),null);}finally{await fresh.close();}
});

test('a failed relogin cannot keep the previous account active behind the new login UI',async()=>{
  let fail=false;const {auth}=await authenticatedService({fetcher:async url=>{if(fail)throw Error('unavailable');return String(url).includes('/complete/')?authExchange():authProfile();}});
  try{const previous=auth.getSession();const start=await auth.operation('start');assert(previous.signal.aborted);assert.equal(auth.getSession(),null);fail=true;await assert.rejects(authComplete(auth,start));assert.equal((await auth.operation('status')).connected,false);assert.equal(await auth.getValidatedSession(),null);}finally{await auth.close();}
});

test('automatic expiry notifies cache invalidation subscribers without exposing credentials',async()=>{
  const auth=createTradingViewAuth({sessionTtlMs:20,fetcher:async url=>String(url).includes('/complete/')?authExchange():authProfile()}),changes=[];
  const unsubscribe=auth.subscribe(change=>changes.push(change));
  try{const start=await auth.operation('start');await authComplete(auth,start);await new Promise(resolve=>setTimeout(resolve,35));assert.deepEqual(changes.map(c=>c.reason),['disconnected','authenticated','expired']);assert.doesNotMatch(JSON.stringify(changes),/private-token|authToken|sessionid|cookies/);unsubscribe();await auth.operation('logout');assert.equal(changes.length,3);}finally{await auth.close();}
});


test('focus requires the current verification attempt proof and never creates or reads a login',async()=>{
  let focuses=0,browsers=0,reads=0;
  const auth=createTradingViewAuth({fetcher:async()=>auth2FA(),browserFactory:async()=>{browsers++;return {focus:async()=>{focuses++;},close:async()=>{},verificationVersion:()=>0,cookies:async()=>{reads++;return[];}};}});
  try{const start=await auth.operation('start');await assert.rejects(auth.operation('focus',start));await authComplete(auth,start);
    await assert.rejects(auth.operation('focus',{...start,proof:'wrong'}));assert.equal(focuses,0);
    const result=await auth.operation('focus',start);assert.equal(result.focusRequested,true);assert.equal(result.status,'verification_required');assert.equal(auth.getSession(),null);assert.equal(browsers,1);assert.equal(reads,0);
    assert.doesNotMatch(JSON.stringify(result),/proof|sessionid|authToken|cookies/);
    await auth.operation('cancel',start);await assert.rejects(auth.operation('focus',start));assert.equal(focuses,1);
  }finally{await auth.close();}
});

test('a late focus completion after cancellation cannot revive the verification attempt',async()=>{
  const entered=authDeferred(),reply=authDeferred();
  const auth=createTradingViewAuth({fetcher:async()=>auth2FA(),browserFactory:async()=>({focus:async()=>{entered.resolve();await reply.promise;},close:async()=>{},verificationVersion:()=>0,cookies:async()=>[]})});
  try{const start=await auth.operation('start');await authComplete(auth,start);const pending=auth.operation('focus',start).catch(e=>e);await entered.promise;
    await auth.operation('cancel',start);reply.resolve();assert(await pending instanceof Error);assert.equal(auth.getSession(),null);
  }finally{reply.resolve();await auth.close();}
});

test('focus after expiry cannot reopen the helper',async()=>{
  let focuses=0;const auth=createTradingViewAuth({ttlMs:20,fetcher:async()=>auth2FA(),browserFactory:async()=>({focus:async()=>{focuses++;},close:async()=>{},verificationVersion:()=>0,cookies:async()=>[]})});
  try{const start=await auth.operation('start');await authComplete(auth,start);await new Promise(resolve=>setTimeout(resolve,35));await assert.rejects(auth.operation('focus',start));assert.equal(focuses,0);assert.equal((await auth.operation('status',start)).status,'expired');}finally{await auth.close();}
});

test('window activation failure remains retryable without failing 2FA or reading cookies',async()=>{
  let fail=true;const auth=createTradingViewAuth({fetcher:async()=>auth2FA(),browserFactory:async()=>({focusWarning:'自动前置未完成',focus:async()=>{if(fail)throw Error('focus failed');},close:async()=>{},verificationVersion:()=>0,cookies:async()=>{throw Error('must not read');}})});
  try{const start=await auth.operation('start');const result=await authComplete(auth,start);assert.equal(result.message,'自动前置未完成');await assert.rejects(auth.operation('focus',start));assert.equal((await auth.operation('status',start)).status,'verification_required');fail=false;assert.equal((await auth.operation('focus',start)).focusRequested,true);}finally{await auth.close();}
});

test('focus HTTP route rejects cross-origin calls and requires POST plus the attempt proof',async()=>{
  let focuses=0;const auth=createTradingViewAuth({fetcher:async()=>auth2FA(),browserFactory:async()=>({focus:async()=>{focuses++;},close:async()=>{},verificationVersion:()=>0,cookies:async()=>[]})});
  async function invoke(body,headers={},method='POST'){const req=Readable.from([JSON.stringify(body)]);req.method=method;req.headers={host:'localhost:4173','content-type':'application/json',...headers};let result;const res={writeHead(status){this.httpStatus=status;},end(body){result={httpStatus:this.httpStatus,...JSON.parse(body)};}};await auth.handle(req,res,new URL('http://localhost:4173/api/tradingview/auth/focus'));return result;}
  try{const start=await auth.operation('start');await authComplete(auth,start);assert.equal((await invoke(start,{origin:'https://evil.test'})).httpStatus,403);assert.equal((await invoke(start,{},'GET')).httpStatus,400);assert.equal((await invoke({...start,proof:'wrong'})).httpStatus,400);assert.equal(focuses,0);assert.equal((await invoke(start,{origin:'http://localhost:4173'})).focusRequested,true);assert.equal(focuses,1);}finally{await auth.close();}
});

test('a window restore failure still attempts tab activation and permits a later focus retry (mock process)',async()=>{
  let child,fail=true;const commands=[];
  const spawnProcess=()=>{child=new EventEmitter();child.stdio=[null,null,null,new PassThrough(),new PassThrough()];child.kill=()=>{queueMicrotask(()=>child.emit('exit'));return true;};
    child.stdio[3].on('data',chunk=>{const m=JSON.parse(chunk.toString().replace(/\0$/,''));commands.push(m.method);const result=m.method==='Target.createTarget'?{targetId:'t'}:m.method==='Target.attachToTarget'?{sessionId:'s'}:m.method==='Browser.getWindowForTarget'?{windowId:7}:{};const response=fail&&m.method==='Browser.setWindowBounds'?{id:m.id,error:{message:'unsupported'}}:{id:m.id,result};queueMicrotask(()=>child.stdio[4].write(JSON.stringify(response)+'\0'));});return child;};
  const helper=await openIsolatedVerification({cookies:[],factor:'totp'},{spawnProcess,candidates:[process.execPath]});
  try{assert.match(helper.focusWarning,/自动前置未完成/);assert.equal(helper.isClosed(),false);assert.deepEqual(commands.slice(-2),['Target.activateTarget','Page.bringToFront']);fail=false;assert.equal((await helper.focus()).focusRequested,true);}finally{await helper.close();}
});
