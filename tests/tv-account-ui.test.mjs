import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../prototype/tv-account.js',import.meta.url),'utf8').replace(/import \{mountMobileTVAccount\} from '\.\/mobile-tv-account.js';/, '').replace(/import \{mountTVVerification\} from '\.\/tv-verification.js';/, '').replace(/export (?=(?:async )?function)/g,'');
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
class TVElement extends EventTarget{
  constructor(root=null){super();this.root=root||this;if(!root)this.nodes=new Map();this.children=[];this.isConnected=true;this.value='';this.textContent='';this.disabled=false;this.hidden=false;this._html='';}
  set innerHTML(html){this.replaceChildren();this._html=html;for(const match of html.matchAll(/<([a-z]+)\b[^>]*\b(data-tv-[a-z-]+)(?=\s|>|=)[^>]*>/g)){const node=new TVElement(this.root);node.key='['+match[2]+']';node.value=/\bvalue="([^"]*)"/.exec(match[0])?.[1]||'';node.hidden=/\bhidden(?:\s|>)/.test(match[0]);node.disabled=/\bdisabled(?:\s|>)/.test(match[0]);this.root.nodes.set(node.key,node);this.children.push(node);}}
  get innerHTML(){return this._html;}
  querySelector(selector){return this.root.nodes.get(selector)||null;}
  replaceChildren(){for(const child of this.children){child.replaceChildren();child.isConnected=false;if(this.root.nodes.get(child.key)===child)this.root.nodes.delete(child.key);}this.children=[];this._html='';}
}
const connected={ok:true,connected:true,authenticated:true,sessionState:'authenticated',username:'alice',plan:'Pro',expiresAt:null,restoring:false,restored:false,persistence:{enabled:true,saved:true,error:null},marketVerification:{state:'unverified'}};
function harness(initial=connected){
  const container=new TVElement(),calls=[],changes=[],timers=new Map();let id=0,attempts=0;
  const h={container,calls,changes,timers,account:{...initial},handler:null};
  const context={mountTVVerification:(node)=>{h.remoteMounted=(h.remoteMounted||0)+1;return {destroy(){h.remoteDestroyed=(h.remoteDestroyed||0)+1;}};},AbortController,AbortSignal,Date,Promise,console,setTimeout(fn){const key=++id;timers.set(key,fn);return key;},clearTimeout(key){timers.delete(key);},
    fetch:async(url,options)=>{const action=url.split('/').at(-1),body=options.body?JSON.parse(options.body):undefined;const call={action,body,signal:options.signal};calls.push(call);
      const special=await h.handler?.(call);if(special)return special;
      let value;
      if(action==='start'){attempts++;value={ok:true,status:'awaiting_login',attemptId:'attempt-'+attempts,proof:'proof-'+attempts,authUrl:'https://auth.tradingview.com/login?attempt='+attempts};}
      else if(action==='cancel')value={ok:true,status:'cancelled'};
      else if(action==='logout'){h.account={ok:true,connected:false,authenticated:false,sessionState:'disconnected',message:'已退出账户',restored:false,restoring:false,persistence:{enabled:true,saved:false,error:null}};value=h.account;}
      else if(action==='status'&&body?.attemptId)value={ok:true,status:'awaiting_login'};
      else value=h.account;
      return {ok:true,json:async()=>value};}};
  vm.runInNewContext(source+';globalThis.mount=mountTVAccount;',context);
  h.mounted=context.mount(container,{onChanged:data=>changes.push(data)});
  h.find=key=>container.querySelector('[data-tv-'+key+']');
  h.runTimer=()=>{const [key,fn]=timers.entries().next().value||[];if(!fn)throw Error('no timer');timers.delete(key);return fn();};
  return h;
}
const response=value=>({ok:true,json:async()=>value});

test('temporarily unverified retained sessions can still logout and retry validation',async()=>{
  const h=harness({...connected,connected:false,sessionState:'unverified',message:'身份暂时无法核验'});await tick();
  assert.equal(h.find('logout').hidden,false);assert.equal(h.find('verify').disabled,false);assert.equal(h.find('restore').hidden,false);assert.equal(h.find('restore').disabled,false);assert.match(h.find('status').textContent,/暂未重新核验/);h.mounted.destroy();
});

test('saved restored accounts show persistence without an invented eight-hour expiry',async()=>{
  const h=harness({...connected,restored:true});await tick();
  assert.match(h.find('status').textContent,/已恢复已保存会话/);assert.match(h.find('persistence').textContent,/已保存在服务所在设备/);
  assert.doesNotMatch(h.find('status').textContent,/截止|8 小时|八小时/);assert.doesNotMatch(h.container.innerHTML,/会话仅在本机服务内存|重启后需重新登录/);h.mounted.destroy();
});

test('successful authentication never masks an unsuccessful save',async()=>{
  const h=harness({...connected,persistence:{enabled:true,saved:false,error:'磁盘空间不足'}});await tick();
  assert.match(h.find('status').textContent,/身份已核验/);assert.match(h.find('persistence').textContent,/未保存.*磁盘空间不足/);
  assert.doesNotMatch(h.find('persistence').textContent,/已保存在服务所在设备|自动恢复/);assert.equal(h.find('logout').hidden,false);assert.equal(h.find('verify').disabled,false);h.mounted.destroy();
});

test('a disk-read failure without an in-memory session permits restore retry and local cleanup',async()=>{
  const h=harness({ok:true,connected:false,authenticated:false,persistence:{enabled:true,saved:false,error:'无法读取已保存会话'}});await tick();
  assert.equal(h.find('restore').hidden,false);assert.equal(h.find('restore').disabled,false);assert.equal(h.find('logout').hidden,false);assert.equal(h.find('verify').disabled,true);
  assert.match(h.find('persistence').textContent,/无法读取已保存会话/);h.mounted.destroy();
});

test('restore retry uses the stored session endpoint without starting a browser login',async()=>{
  const h=harness({...connected,connected:false,authenticated:false,sessionState:'unverified'});await tick();
  h.handler=async({action})=>action==='restore'?response({...connected,restored:true}):undefined;
  await h.find('restore').onclick();assert.deepEqual(h.calls.find(c=>c.action==='restore').body,{});
  assert(!h.calls.some(c=>['start','verify','complete'].includes(c.action)));assert.match(h.find('status').textContent,/已恢复已保存会话/);assert.equal(h.find('verify').disabled,false);h.mounted.destroy();
});

test('startup restoration polls status until finished and then stops polling',async()=>{
  const h=harness({...connected,connected:false,authenticated:false,restoring:true});await tick();
  assert.match(h.find('status').textContent,/正在恢复/);assert.equal(h.find('start').disabled,true);assert.equal(h.find('restore').disabled,true);assert.equal(h.find('logout').hidden,false);assert.equal(h.timers.size,1);
  h.account={...connected,restored:true};h.runTimer();await tick();
  assert.match(h.find('status').textContent,/已恢复已保存会话/);assert.equal(h.find('start').disabled,false);assert.equal(h.timers.size,0);h.mounted.destroy();
});

test('logout during restore cannot be undone by a late successful restore response',async()=>{
  const h=harness({...connected,connected:false,sessionState:'unverified'});await tick();const entered=deferred(),reply=deferred();
  h.handler=async({action})=>{if(action==='restore'){entered.resolve();return reply.promise;}};
  const restoring=h.find('restore').onclick();await entered.promise;await h.find('logout').onclick();reply.resolve(response({...connected,restored:true}));await restoring;
  assert.equal(h.find('logout').hidden,true);assert.equal(h.find('restore').hidden,true);assert.equal(h.find('verify').disabled,true);assert.equal(h.changes.at(-1).connected,false);assert.match(h.find('persistence').textContent,/没有已保存/);h.mounted.destroy();
});

test('failed local cleanup remains visible and can be retried after identity logout',async()=>{
  const h=harness();await tick();h.handler=async({action})=>action==='logout'?response({ok:true,connected:false,authenticated:false,sessionState:'disconnected',persistence:{enabled:true,saved:true,error:'清理保存的会话失败'}}):undefined;
  await h.find('logout').onclick();assert.equal(h.find('logout').hidden,false);assert.equal(h.find('logout').disabled,false);assert.match(h.find('persistence').textContent,/仍有会话存档.*清理保存的会话失败/);assert.equal(h.find('verify').disabled,true);h.mounted.destroy();
});

test('unmount cancels scheduled restoration status checks',async()=>{
  const h=harness({...connected,connected:false,restoring:true});await tick();assert.equal(h.timers.size,1);h.mounted.destroy();assert.equal(h.timers.size,0);
});

test('a transport failure during startup restoration leaves retry and cleanup available',async()=>{
  const h=harness({...connected,connected:false,restoring:true});await tick();h.handler=async()=>{throw Error('暂时离线');};h.runTimer();await tick();
  assert.match(h.find('status').textContent,/暂时离线/);assert.equal(h.find('restore').hidden,false);assert.equal(h.find('restore').disabled,false);assert.equal(h.find('logout').hidden,false);assert.equal(h.find('start').disabled,false);h.mounted.destroy();
});

test('verification failure refreshes rejected account state and does not re-enable an invalid session',async()=>{
  const h=harness();await tick();h.handler=async({action})=>{if(action==='verify'){h.account={ok:true,connected:false,authenticated:false,sessionState:'rejected',message:'令牌被拒绝'};return {ok:false,json:async()=>({ok:false,error:{code:'TV_AUTH_REJECTED',message:'请重新登录'}})};}};
  await h.find('verify').onclick();assert.equal(h.find('verify').disabled,true);assert.equal(h.find('logout').hidden,true);assert.equal(h.find('checks').textContent,'请重新登录');assert.match(h.find('status').textContent,/令牌被拒绝/);h.mounted.destroy();
});

test('an old attempt poll cannot cancel a newer login after user cancellation',async()=>{
  const h=harness({ok:true,connected:false});await tick();await h.find('start').onclick();
  const entered=deferred(),reply=deferred();h.handler=async({action,body})=>{if(action==='status'&&body?.attemptId==='attempt-1'){entered.resolve();return reply.promise;}};
  const polling=h.runTimer();await entered.promise;await h.find('cancel').onclick();await h.find('start').onclick();
  reply.resolve(response({ok:true,status:'cancelled',message:'old cancelled'}));await polling;
  assert(h.find('callback'));assert.match(h.find('steps').innerHTML,/attempt=2/);assert.doesNotMatch(h.find('status').textContent,/old cancelled/);h.mounted.destroy();
});

test('a late callback exchange cannot repaint or clear a replacement login',async()=>{
  const h=harness({ok:true,connected:false});await tick();await h.find('start').onclick();h.find('callback').value='tradingview://browser-auth/?token=test';
  const entered=deferred(),reply=deferred();h.handler=async({action})=>{if(action==='complete'){entered.resolve();return reply.promise;}};
  const completing=h.find('submit').onclick();await entered.promise;await h.find('cancel').onclick();await h.find('start').onclick();reply.resolve(response({...connected,status:'connected',username:'old-user'}));await completing;
  assert(h.find('callback'));assert.match(h.find('steps').innerHTML,/attempt=2/);assert(!h.changes.some(data=>data.username==='old-user'));h.mounted.destroy();
});

test('a verification response arriving after logout cannot mark the old account connected again',async()=>{
  const h=harness();await tick();const entered=deferred(),reply=deferred();h.handler=async({action})=>{if(action==='verify'){entered.resolve();return reply.promise;}};
  const verifying=h.find('verify').onclick();await entered.promise;await h.find('logout').onclick();reply.resolve(response({...connected,marketVerification:{state:'verified',access:'account'}}));await verifying;
  assert.equal(h.find('verify').disabled,true);assert.equal(h.find('logout').hidden,true);assert.equal(h.changes.at(-1).connected,false);h.mounted.destroy();
});

test('unmount during start still cancels the late-created server attempt by its returned ID',async()=>{
  const h=harness({ok:true,connected:false});await tick();const entered=deferred(),reply=deferred();h.handler=async({action})=>{if(action==='start'){entered.resolve();return reply.promise;}};
  const starting=h.find('start').onclick();await entered.promise;h.mounted.destroy();reply.resolve(response({ok:true,status:'awaiting_login',attemptId:'late',proof:'late-proof',authUrl:'https://auth.tradingview.com/login'}));await starting;await tick();
  assert(h.calls.some(call=>call.action==='cancel'&&call.body.attemptId==='late'));assert.equal(h.timers.size,0);
});

test('structured market errors render their message rather than an object placeholder',async()=>{
  const h=harness({...connected,marketChecks:[{state:'denied',symbol:'NASDAQ:AAPL',error:{code:'TV_PERMISSION_DENIED',message:'该市场未订阅'}}]});await tick();assert.match(h.find('checks').innerHTML,/该市场未订阅/);assert.doesNotMatch(h.find('checks').innerHTML,/\[object Object\]/);h.mounted.destroy();
});


test('2FA shows the focus action and hides callback resubmission; focus uses the existing attempt',async()=>{
  const h=harness({ok:true,connected:false});await tick();await h.find('start').onclick();assert.equal(h.find('focus').hidden,true);
  h.handler=async({action})=>['complete','focus'].includes(action)?response({ok:true,status:'verification_required',message:action==='focus'?'已请求显示验证窗口':'需要二次验证'}):undefined;
  h.find('callback').value='tradingview://browser-auth/?token=test';await h.find('submit').onclick();
  assert.equal(h.find('callback').value,'');assert.equal(h.find('callback-field').hidden,true);assert.equal(h.find('submit').hidden,true);assert.equal(h.find('focus').hidden,false);
  await h.find('focus').onclick();const focus=h.calls.find(c=>c.action==='focus');assert.deepEqual(focus.body,{attemptId:'attempt-1',proof:'proof-1'});assert.match(h.find('status').textContent,/已请求显示/);assert.equal(h.calls.filter(c=>c.action==='start').length,1);h.mounted.destroy();
});

test('a late focus response cannot overwrite a replacement login',async()=>{
  const h=harness({ok:true,connected:false});await tick();await h.find('start').onclick();const entered=deferred(),reply=deferred();
  h.handler=async({action})=>{if(action==='complete')return response({ok:true,status:'verification_required'});if(action==='focus'){entered.resolve();return reply.promise;}};
  await h.find('submit').onclick();const focusing=h.find('focus').onclick();await entered.promise;await h.find('cancel').onclick();await h.find('start').onclick();reply.resolve(response({ok:true,status:'verification_required',message:'old focus'}));await focusing;
  assert.equal(h.find('focus').hidden,true);assert.equal(h.find('submit').hidden,false);assert.doesNotMatch(h.find('status').textContent,/old focus/);h.mounted.destroy();
});

test('focus failure shows an error and re-enables only the existing focus action',async()=>{
  const h=harness({ok:true,connected:false});await tick();await h.find('start').onclick();h.handler=async({action})=>action==='complete'?response({ok:true,status:'verification_required'}):action==='focus'?{ok:false,json:async()=>({ok:false,error:{message:'请手动切换独立窗口'}})}:undefined;
  await h.find('submit').onclick();await h.find('focus').onclick();assert.equal(h.find('focus').disabled,false);assert.equal(h.find('focus').hidden,false);assert.equal(h.find('submit').hidden,true);assert.match(h.find('status').textContent,/手动切换/);assert.equal(h.calls.filter(c=>c.action==='start').length,1);h.mounted.destroy();
});

test('web verification mounts once, hides desktop focus and tears down on cancel',async()=>{
  const h=harness({ok:true,connected:false});await tick();
  h.handler=async({action,body})=>action==='complete'||action==='status'&&body?.attemptId?response({ok:true,status:'verification_required',verificationMode:'web'}):undefined;
  await h.find('start').onclick();h.find('callback').value='tradingview://browser-auth/?token=test';await h.find('submit').onclick();
  assert.equal(h.remoteMounted,1);assert.equal(h.find('focus').hidden,true);assert.equal(h.find('callback').value,'');
  await h.runTimer();await tick();assert.equal(h.remoteMounted,1);await h.find('cancel').onclick();assert.equal(h.remoteDestroyed,1);h.mounted.destroy();
});
test('web verification closes when identity is verified and when settings unmount',async()=>{
  for(const finish of ['connected','unmount']){
    const h=harness({ok:true,connected:false});await tick();h.handler=async({action})=>action==='complete'?response({ok:true,status:'verification_required',verificationMode:'web'}):undefined;
    await h.find('start').onclick();h.find('callback').value='tradingview://browser-auth/?token=test';await h.find('submit').onclick();assert.equal(h.remoteMounted,1);
    if(finish==='connected'){h.handler=async({action,body})=>action==='status'&&body?.attemptId?response({...connected,status:'connected'}):undefined;await h.runTimer();await tick();}
    else h.mounted.destroy();
    assert.equal(h.remoteDestroyed,1);h.mounted.destroy();
  }
});
