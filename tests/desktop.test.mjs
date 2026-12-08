import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {normalizeSyncURL} from '../prototype/personal-sync.js';
test('desktop origin can pair only with itself; remote webpage cannot choose internal scheme',()=>{assert.equal(normalizeSyncURL('guanlan://app',{origin:'guanlan://app'}),'guanlan://app');assert.throws(()=>normalizeSyncURL('guanlan://app',{origin:'https://example.com'}));assert.throws(()=>normalizeSyncURL('guanlan://elsewhere',{origin:'guanlan://app'}));});
test('desktop data paths and bridge are independent from installed program directory',async()=>{const main=await readFile('desktop/main.cjs','utf8'),stage=await readFile('scripts/stage-desktop.mjs','utf8');assert.match(main,/GUANLAN_TV_DIR:path.join\(directory,'data','tradingview'\)/);assert.match(main,/PORT:'0'/);assert.match(main,/x-guanlan-desktop/);assert.match(main,/contextIsolation:true,sandbox:true,webSecurity:true/);assert.doesNotMatch(stage,/cp\(['"]data/);});
test('desktop backend entry also serves HTTP under standalone Node without parentPort',{timeout:15000},async()=>{
 const directory=await mkdtemp(path.join(os.tmpdir(),'guanlan-backend-'));
 const child=spawn(process.execPath,[path.resolve('desktop/backend.mjs')],{cwd:directory,env:{...process.env,PORT:'0',GUANLAN_WEB_ORIGIN:'',GUANLAN_DESKTOP_TOKEN:'',GUANLAN_STATIC_DIR:path.resolve('prototype'),GUANLAN_DATA_DIR:directory,SYNC_DATA_DIR:path.join(directory,'sync'),GUANLAN_AI_CONFIG:path.join(directory,'ai.json'),GUANLAN_TV_DIR:path.join(directory,'tv')},stdio:['ignore','pipe','pipe']});
 let stderr='';child.stderr.on('data',d=>stderr+=d);
 try{
  const address=await new Promise((resolve,reject)=>{let out='';const timer=setTimeout(()=>{child.kill();reject(Error('Standalone startup timeout: '+stderr));},10000);child.stdout.on('data',data=>{out+=data;const match=out.match(/http:\/\/127\.0\.0\.1:\d+/);if(match){clearTimeout(timer);resolve(match[0]);}});child.once('error',e=>{clearTimeout(timer);reject(e);});child.once('exit',code=>{clearTimeout(timer);reject(Error(`Backend exited ${code}: ${stderr}`));});});
  const denied=await fetch(`${address}/api/health`);assert.equal(denied.status,401);
  const created=await fetch(`${address}/api/accounts/register`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'desktop-test',password:'desktop-test-password-2026'})});const account=await created.json();assert.equal(account.ok,true,account.error?.message);
  const response=await fetch(`${address}/api/health`,{headers:{'X-Guanlan-Session':account.token}});assert.equal(response.status,200);assert.equal((await response.json()).app,'guanlan-research-terminal');
 }finally{if(child.exitCode===null){const exited=once(child,'exit');child.kill();await exited;}await rm(directory,{recursive:true,force:true});}
});

test('Web offline cache preserves HTTP(S) requests; desktop does not register a redundant worker',async()=>{
 const app=await readFile('prototype/app.js','utf8');
 assert.match(app,/\['http:','https:'\]\.includes\(location\.protocol\)/);
 const {serviceWorkerSource}=await import('../build/service-worker.mjs');
 const {runInNewContext}=await import('node:vm');
 for(const origin of ['http://localhost:4173','https://research.example.com']){
  const handlers={},saved=new Map(),fetched=[];
  const absolute=v=>new URL(typeof v==='string'?v:v.url,origin+'/sw.js').href;
  const cache={async put(key,value){const url=absolute(key);assert.match(url,/^https?:\/\//);saved.set(url,value);},async match(key){return saved.get(absolute(key));}};
  const self={location:new URL(origin+'/sw.js'),addEventListener:(name,fn)=>handlers[name]=fn};
  runInNewContext(serviceWorkerSource('web-cache',['./index.html','./app.js']),{self,URL,Request:class{constructor(value){this.url=absolute(value);}},caches:{open:async()=>cache,delete:async()=>{}},fetch:async request=>{fetched.push(request.url);return{ok:true,headers:{get:()=> 'text/javascript'},text:async()=>request.url};}});
  await new Promise((resolve,reject)=>handlers.install({waitUntil:p=>p.then(resolve,reject)}));
  assert.deepEqual(fetched,[origin+'/index.html',origin+'/app.js']);
  const response=await new Promise((resolve,reject)=>handlers.fetch({request:{url:origin+'/app.js',method:'GET',mode:'cors'},respondWith:p=>p.then(resolve,reject)}));
  assert.equal(await response.text(),origin+'/app.js');assert.equal(fetched.length,2);
 }
});

test('distribution includes the isolated account worker used by the bundled backend',async()=>{
 const {default:config}=await import('../electron-builder.config.cjs');
 const stage=await readFile('scripts/stage-desktop.mjs','utf8');
 assert(config.files.includes('account-worker.mjs'),'packaged accounts require the separate worker entry');
 assert.match(stage,/outfile:path.join\(stage,'account-worker.mjs'\)/);
 assert.equal(config.nsis.deleteAppDataOnUninstall,false);
 assert.equal(config.appId,'app.guanlan.research');
});

test('Rosetta runtime tuning preserves native platforms and existing renderer flags',async()=>{
 const {configureRuntime}=await import('../desktop/runtime-options.cjs');
 for(const [platform,arch,translated,enabled] of [['darwin','x64',true,true],['darwin','x64',false,false],['darwin','arm64',false,false],['win32','x64',true,false],['linux','x64',false,false]]){
  const switches=new Map([['js-flags','--trace-gc']]);
  const app={runningUnderARM64Translation:translated,commandLine:{getSwitchValue:key=>switches.get(key)||'',appendSwitch:(key,value)=>switches.set(key,value)}};
  const mainFlags=[];const options=configureRuntime(app,{platform,arch,setV8Flags:value=>mainFlags.push(value)});
  assert.equal(options.translated,enabled);
  assert.deepEqual(options.execArgv,enabled?['--js-flags=--no-sparkplug']:[]);
  assert.deepEqual(mainFlags,enabled?['--no-sparkplug']:[]);
  assert.equal(switches.get('js-flags'),enabled?'--trace-gc --no-sparkplug':'--trace-gc');
 }
});

test('desktop smoke checks use the active UI session and report API failures',async()=>{
 const {accountJSON}=await import('../desktop/self-test.cjs'),{runInNewContext}=await import('node:vm');
 const calls=[];let fail=false;
 const window={webContents:{executeJavaScript:code=>runInNewContext(code,{AbortSignal,fetch:async(route,options)=>{calls.push({route,options});return {ok:!fail,status:502,json:async()=>fail?{ok:false,error:{message:'service lost'}}:{ok:true,saved:true}};}})}};
 assert.equal((await accountJSON(window,'/api/health')).ok,true);
 const body={text:'quoted " value',lines:'a\nb'};
 assert.equal((await accountJSON(window,'/api/sync/exchange',body)).saved,true);
 assert.equal(calls[0].options.method,'GET');
 assert.equal(calls[1].options.method,'POST');
 assert.deepEqual(JSON.parse(calls[1].options.body),body);
 assert(calls.every(c=>!c.route.includes('/accounts/login')&&!c.options.headers?.['X-Guanlan-Session']));
 fail=true;await assert.rejects(accountJSON(window,'/api/health'),/service lost/);
});
