import test from 'node:test';
import assert from 'node:assert/strict';
import {createRemoteControls,allowedVerificationRequest} from '../tradingview-remote.mjs';
import {createTradingViewAuth,openIsolatedVerification} from '../tradingview-auth.mjs';
import {PassThrough} from 'node:stream';
import {EventEmitter} from 'node:events';
import {access} from 'node:fs/promises';
const deferred=()=>{let resolve;return {promise:new Promise(r=>{resolve=r;}),resolve:value=>resolve(value)};};
function controls(){const calls=[];let url='https://www.tradingview.com/accounts/two-factor/complete/totp/?secret=hidden';const c=createRemoteControls(async(method,params,session)=>{calls.push({method,params,session});if(method==='Page.getFrameTree')return {frameTree:{frame:{url}}};if(method==='Page.captureScreenshot')return {data:'aW1hZ2U='};return {};},'only-this-session');return {c,calls,url:v=>url=v};}
test('remote browser restricts requests to official HTTPS sites and verification assets',()=>{
  for(const url of ['https://www.tradingview.com/','https://static.tradingview.com/a.js','https://challenges.cloudflare.com/'])assert(allowedVerificationRequest(url));
  for(const url of ['http://www.tradingview.com/','https://tradingview.com.evil.com/','https://eviltradingview.com/','http://127.0.0.1:4173/','file:///etc/passwd','https://user:password@www.tradingview.com/','https://www.tradingview.com:8443/'])assert.equal(allowedVerificationRequest(url),false);
});
test('frames are bounded, cached in memory, omit URL secrets and never expose cookies',async()=>{
  const {c,calls}=controls();const [a,b]=await Promise.all([c.frame(),c.frame()]);assert.deepEqual(a,b);assert.equal(calls.filter(x=>x.method==='Page.captureScreenshot').length,1);assert.equal(a.width,480);assert.equal(a.height,640);assert(!a.pageUrl.includes('?'));assert(!JSON.stringify(a).includes('hidden'));await c.frame();assert.equal(calls.length,2);
});
test('remote input only sends validated events into the selected official page',async()=>{
  const {c,calls}=controls();await c.input({type:'text',text:'123456'});await c.input({type:'key',key:'Tab',shift:true});await c.input({type:'click',x:479,y:639});await c.input({type:'wheel',x:0,y:0,deltaY:-400});
  assert(calls.every(x=>x.session==='only-this-session'));assert.equal(calls.find(x=>x.method==='Input.insertText').params.text,'123456');assert.equal(calls.find(x=>x.method==='Input.dispatchKeyEvent').params.modifiers,8);
  assert.deepEqual(calls.filter(x=>x.method==='Input.dispatchMouseEvent').map(x=>x.params.type),['mousePressed','mouseReleased','mouseWheel']);
  const count=calls.length;for(const event of [{type:'navigate',url:'http://localhost/'},{type:'key',key:'F12'},{type:'key',key:'constructor'},{type:'click',x:480,y:1},{type:'click',x:1,y:NaN},{type:'wheel',x:1,y:1,deltaY:1e9},{type:'text',text:'a\n'},{type:'text',text:'x'.repeat(2049)}])await assert.rejects(c.input(event));assert.equal(calls.length,count);
});
test('no screenshots or input are allowed outside the official top-level page',async()=>{
  const {c,calls,url}=controls();url('https://evil.example/');await assert.rejects(c.frame());await assert.rejects(c.input({type:'text',text:'secret'}));assert(calls.every(x=>x.method==='Page.getFrameTree'));
});
test('overlapping input is rejected instead of reordering OTP keystrokes',async()=>{
  const entered=deferred(),done=deferred();const c=createRemoteControls(async(method)=>{if(method==='Page.getFrameTree')return {frameTree:{frame:{url:'https://www.tradingview.com/'}}};entered.resolve();await done.promise;return {};},'s');
  const first=c.input({type:'text',text:'a'});await entered.promise;await assert.rejects(c.input({type:'text',text:'b'}),/过快/);done.resolve();await first;
});
async function service(browser={}){
  let verified=false,closed=0;
  const auth=createTradingViewAuth({fetcher:async url=>String(url).includes('/tvd/complete/')?new Response(JSON.stringify({error:'2FA_required',two_factor_types:[{name:'totp'}]}),{headers:{'set-cookie':'sessionid=test; Domain=.tradingview.com'}}):new Response(verified?'var user={"username":"tester","auth_token":"secret"};':'var user={};'),browserFactory:async()=>({mode:'web',verificationVersion:()=>verified?1:0,close:async()=>{closed++;},isClosed:()=>false,cookies:async()=>[{name:'sessionid',value:'secret'}],frame:async()=>({image:'aW1hZ2U=',mime:'image/jpeg',width:480,height:640}),input:async()=>({accepted:true}),...browser})});
  const start=await auth.operation('start');const complete=await auth.operation('complete',{...start,link:'tradingview://browser-auth/?token=test'});
  return {auth,start,complete,verify:()=>{verified=true;},closed:()=>closed};
}
test('web frame/input require the matching attempt proof and a pending verification',async()=>{
  const {auth,start,complete,verify,closed}=await service();try{
    assert.equal(complete.verificationMode,'web');assert.equal((await auth.operation('status',start)).verificationMode,'web');
    await assert.rejects(auth.operation('frame',{...start,proof:'wrong'}));
    assert.equal((await auth.operation('frame',start)).frame.width,480);assert.equal((await auth.operation('input',{...start,event:{type:'key',key:'Enter'}})).accepted,true);
    verify();assert.equal((await auth.operation('status',start)).status,'connected');assert.equal(closed(),1);await assert.rejects(auth.operation('frame',start));assert.equal(auth.getSession().username,'tester');
  }finally{await auth.close();}
});
test('cancel suppresses a screenshot which finishes late and closes the remote browser',async()=>{
  const entered=deferred(),frame=deferred();const {auth,start,closed}=await service({frame:async()=>{entered.resolve();return frame.promise;}});try{
    const pending=auth.operation('frame',start);await entered.promise;await auth.operation('cancel',start);frame.resolve({image:'private'});await assert.rejects(pending);assert.equal(closed(),1);assert.equal(auth.getSession(),null);
  }finally{await auth.close();}
});
test('remote Chromium uses headless sandboxed private pipe and deletes its temporary profile',async()=>{
  const commands=[];let args,dir,child;
  const spawnProcess=(_binary,a)=>{args=a;dir=a.find(x=>x.startsWith('--user-data-dir=')).split('=')[1];child=new EventEmitter();child.stdio=[null,null,null,new PassThrough(),new PassThrough()];child.kill=()=>{queueMicrotask(()=>child.emit('exit'));};child.stdio[3].on('data',chunk=>{const m=JSON.parse(chunk.toString().replace(/\0$/,''));commands.push(m);const result=m.method==='Target.createTarget'?{targetId:'t'}:m.method==='Target.attachToTarget'?{sessionId:'s'}:m.method==='Page.getFrameTree'?{frameTree:{frame:{url:'https://www.tradingview.com/accounts/two-factor/complete/totp/'}}}:m.method==='Page.captureScreenshot'?{data:'aW1hZ2U='}:{};queueMicrotask(()=>child.stdio[4].write(JSON.stringify({id:m.id,result})+'\0'));});return child;};
  const helper=await openIsolatedVerification({cookies:[],factor:'totp',signal:new AbortController().signal},{remote:true,spawnProcess,candidates:[process.execPath]});
  try{
    assert.equal(helper.mode,'web');assert(args.includes('--headless=new'));assert(args.includes('--remote-debugging-pipe'));assert(!args.includes('--no-sandbox'));assert(!args.some(x=>x.includes('--remote-debugging-port')));assert(commands.some(x=>x.method==='Fetch.enable'));assert(commands.some(x=>x.method==='Browser.setDownloadBehavior'&&x.params.behavior==='deny'));assert.equal((await helper.frame()).width,480);
    child.stdio[4].write(JSON.stringify({sessionId:'s',method:'Fetch.requestPaused',params:{requestId:'bad',request:{url:'http://localhost:4173/'}}})+'\0');await new Promise(r=>setImmediate(r));assert(commands.some(x=>x.method==='Fetch.failRequest'&&x.params.requestId==='bad'));
  }finally{await helper.close();}await assert.rejects(access(dir));await assert.rejects(helper.frame());
});

for(const completion of ['network','navigation'])test(`Web verification observes ${completion} completion before cookie polling and connects with unchanged cookies`,async()=>{
  let child,dir,cookieReads=0,profileReads=0;
  const emit=message=>child.stdio[4].write(JSON.stringify({sessionId:'web-session',...message})+'\0');
  const spawnProcess=(_binary,args)=>{
    assert(args.includes('--headless=new'));
    dir=args.find(x=>x.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
    child=new EventEmitter();child.stdio=[null,null,null,new PassThrough(),new PassThrough()];
    child.kill=()=>queueMicrotask(()=>child.emit('exit'));
    child.stdio[3].on('data',chunk=>{
      const message=JSON.parse(chunk.toString().replace(/\0$/,''));let result={};
      if(message.method==='Target.createTarget')result={targetId:'web-target'};
      if(message.method==='Target.attachToTarget')result={sessionId:'web-session'};
      if(message.method==='Network.getCookies'){cookieReads++;result={cookies:[{name:'sessionid',value:'unchanged',domain:'.tradingview.com',path:'/'}]};}
      queueMicrotask(()=>emit({id:message.id,result}));
    });return child;
  };
  const auth=createTradingViewAuth({
    browserFactory:options=>openIsolatedVerification(options,{remote:true,spawnProcess,candidates:[process.execPath]}),
    fetcher:async url=>{
      if(String(url).includes('/tvd/complete/'))return new Response(JSON.stringify({error:'2FA_required',two_factor_types:[{name:'totp'}]}),{headers:{'set-cookie':'sessionid=unchanged; Domain=.tradingview.com'}});
      profileReads++;return new Response('var user={"username":"web-tester","auth_token":"verified-test-token"};');
    }
  });
  try{
    const start=await auth.operation('start');
    const pending=await auth.operation('complete',{...start,link:'tradingview://browser-auth/?token=test'});
    assert.equal(pending.verificationMode,'web');
    assert.equal((await auth.operation('status',start)).status,'verification_required');
    assert.equal(cookieReads,0);assert.equal(profileReads,0);
    if(completion==='network'){
      emit({method:'Network.responseReceived',params:{requestId:'verify',response:{url:'https://www.tradingview.com/accounts/two-factor/signin/totp/',status:200}}});
      emit({method:'Network.loadingFinished',params:{requestId:'verify'}});
    }else emit({method:'Page.frameNavigated',params:{frame:{url:'https://www.tradingview.com/'}}});
    const connected=await auth.operation('status',start);
    assert.equal(connected.status,'connected');assert.equal(cookieReads,1);assert.equal(profileReads,1);
    assert.equal((await auth.operation('status')).connected,true);
    assert.doesNotMatch(JSON.stringify(connected),/verified-test-token|unchanged/);
    await assert.rejects(access(dir));
  }finally{await auth.close();}
});
