import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
test('closing the native verification window releases its session hook and closed polling is idempotent',async()=>{
 let window,hook,clears=0;
 const ses={setUserAgent(){},setPermissionRequestHandler(){},cookies:{set:async()=>{},get:async()=>[]},webRequest:{onCompleted(...args){hook=args.at(-1);}},async clearStorageData(){clears++;}};
 class Window extends EventEmitter{constructor(){super();window=this;this.webContents=new EventEmitter();this.webContents.setWindowOpenHandler=()=>{};}isDestroyed(){return !!this.closed;}isMinimized(){return false;}show(){}focus(){}async loadURL(){}close(){this.closed=true;this.emit('closed');}}
 const module={exports:{}};vm.runInNewContext(readFileSync(new URL('../desktop/verification.cjs',import.meta.url),'utf8'),{module,URL,console,require:name=>name==='electron'?{BrowserWindow:Window,session:{fromPartition:()=>ses},app:{focus(){}}}:{randomUUID}});
 const owner=module.exports.createVerificationWindows(()=>null),opened=await owner.handle('open',{factor:'totp',cookies:[]});assert.equal(typeof hook,'function');window.close();await owner.closeAll();assert.equal(hook,null);assert.equal(clears,1);
 const result=await owner.handle('cookies',opened);assert.equal(result.closed,true);assert.equal(result.cookies.length,0);await owner.handle('close',opened);assert.equal(clears,1);
});

test('real desktop IPC bridge observes completed 2FA before reading cookies and authenticates once',async()=>{
 const {createTradingViewAuth}=await import('../tradingview-auth.mjs');
 let window,hook,cookieReads=0,profileReads=0,factory;
 const ses={setUserAgent(){},setPermissionRequestHandler(){},cookies:{set:async()=>{},get:async()=>{cookieReads++;return [{name:'sessionid',value:'same',domain:'.tradingview.com',path:'/'}];}},webRequest:{onCompleted(...args){hook=args.at(-1);}},async clearStorageData(){}};
 class Window extends EventEmitter{constructor(){super();window=this;this.webContents=new EventEmitter();this.webContents.setWindowOpenHandler=()=>{};}isDestroyed(){return !!this.closed;}isMinimized(){return false;}show(){}focus(){}async loadURL(){}close(){this.closed=true;this.emit('closed');}}
 const module={exports:{}};vm.runInNewContext(readFileSync(new URL('../desktop/verification.cjs',import.meta.url),'utf8'),{module,URL,console,require:name=>name==='electron'?{BrowserWindow:Window,session:{fromPartition:()=>ses},app:{focus(){}}}:{randomUUID}});
 const owner=module.exports.createVerificationWindows(()=>null),messages=new EventEmitter(),actions=[];
 const port={on:(event,fn)=>messages.on(event,fn),postMessage:async m=>{actions.push(m.action);try{const result=await owner.handle(m.action,m.input);messages.emit('message',{data:{type:'verification-result',id:m.id,result}});}catch(e){messages.emit('message',{data:{type:'verification-result',id:m.id,error:e.message}});}}};
 const source=readFileSync(new URL('../desktop/verification-client.mjs',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 vm.runInNewContext(source,{process:{parentPort:port},setVerificationBrowserFactory:f=>{factory=f;},randomUUID,setTimeout,clearTimeout,Error});
 const auth=createTradingViewAuth({browserFactory:factory,fetcher:async url=>{if(String(url).includes('/complete/'))return new Response(JSON.stringify({error:'2FA_required',two_factor_types:[{name:'totp'}]}),{headers:{'set-cookie':'sessionid=same; Domain=.tradingview.com'}});profileReads++;return new Response('var user={"username":"tester","auth_token":"verified"};');}});
 try{
  const start=await auth.operation('start');await auth.operation('complete',{...start,link:'tradingview://browser-auth/?token=test'});
  await auth.operation('status',start);assert.equal(cookieReads,0);assert.equal(profileReads,0);assert(actions.includes('status'));
  hook({statusCode:200});const reply=await auth.operation('status',start);
  assert.equal(reply.status,'connected');assert.equal(cookieReads,1);assert.equal(profileReads,1);assert(window.closed);assert.equal((await auth.operation('status')).connected,true);
 }finally{await auth.close();await owner.closeAll();}
});
