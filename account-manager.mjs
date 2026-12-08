import {mkdir,readFile,writeFile,readdir,rename,rm} from 'node:fs/promises';
import path from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {Worker} from 'node:worker_threads';
import {createAccount,unlockAccount,unlockWithMaster,unb64,recoverAccount,accountId,username} from './prototype/account-crypto.js';
import {privateEnvironmentKey} from './account-environment.mjs';
import {idleLockMinutes} from './prototype/idle-lock-policy.js';
export const IDLE_TIMEOUT=15*60*1000;
const digest=token=>createHash('sha256').update(token).digest('hex');
export async function createAccountManager({directory=path.resolve(process.env.GUANLAN_DATA_DIR||'data'),now=Date.now,timeout=IDLE_TIMEOUT,startWorker=true}={}){
  const base=path.join(directory,'accounts');await mkdir(base,{recursive:true,mode:0o700});
  const sessions=new Map(),runtimes=new Map(),pending=new Map(),stopping=new Map(),verification=new Map();let creating=Promise.resolve(),closed=false,closing;const actions=new Set();
  const checkOpen=()=>{if(closed)throw Error('账户服务已关闭');};
  const track=fn=>(...args)=>{if(closed)return Promise.reject(Error('账户服务已关闭'));const action=fn(...args);actions.add(action);action.then(()=>actions.delete(action),()=>actions.delete(action));return action;};
  const list=async()=>(await readdir(base,{withFileTypes:true})).filter(e=>e.isDirectory()&&/^[a-f0-9]{64}$/.test(e.name)).map(e=>e.name);
  const descriptor=async name=>JSON.parse(await readFile(path.join(base,await accountId(name),'account.json'),'utf8'));
  async function runtime(unlocked){
    checkOpen();const id=unlocked.descriptor.id;
    if(stopping.has(id))await stopping.get(id);checkOpen();
    if(runtimes.has(id))return runtimes.get(id);
    if(pending.has(id))return pending.get(id);
    const run=(async()=>{
      const folder=path.join(base,id),token=randomBytes(32).toString('base64url');
      if(!startWorker){const stub={port:0,token,close:async()=>{unlocked.master.fill(0);unlocked.dataKey.fill(0);}};runtimes.set(id,stub);return stub;}
      const worker=new Worker(new URL('./account-worker.mjs',import.meta.url),{env:Object.fromEntries(Object.entries(process.env).filter(([key])=>!privateEnvironmentKey(key))),workerData:{context:{...unlocked,directory:folder},desktop:!!process.parentPort,environment:{PORT:'0',GUANLAN_DATA_DIR:folder,GUANLAN_AI_CONFIG:path.join(folder,'ai.json'),GUANLAN_TV_DIR:path.join(folder,'tradingview'),SYNC_DATA_DIR:path.join(folder,'personal-sync'),GUANLAN_DESKTOP_TOKEN:token}}});
      const port=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('账户服务启动超时')),20000);worker.on('error',e=>{clearTimeout(timer);reject(e);});worker.on('exit',code=>{clearTimeout(timer);for(const [key,w]of verification)if(w===worker)verification.delete(key);if(runtimes.get(id)?.worker===worker)runtimes.delete(id);for(const [hash,s]of sessions)if(s.runtime.worker===worker){s.responses.forEach(r=>r.destroy());sessions.delete(hash);}reject(Error(`账户服务退出（${code}）`));});worker.on('message',m=>{if(m.type==='ready'){clearTimeout(timer);resolve(m.port);}if(m.type==='verification'){verification.set(m.id,worker);process.parentPort?.postMessage(m);}});}).catch(async e=>{await worker.terminate();throw e;});
      const value={port,token,worker,async close(){worker.postMessage({type:'shutdown'});await new Promise(resolve=>{const timer=setTimeout(()=>void worker.terminate().then(resolve),5000);worker.once('exit',()=>{clearTimeout(timer);resolve();});});}};
      runtimes.set(id,value);unlocked.master.fill(0);unlocked.dataKey.fill(0);return value;
    })().finally(()=>pending.delete(id));pending.set(id,run);return run;
  }
  const onParentMessage=event=>{const m=event.data;if(m?.type==='verification-result'){const w=verification.get(m.id);verification.delete(m.id);w?.postMessage(m);}};process.parentPort?.on('message',onParentMessage);
  async function issue(unlocked){
    try{checkOpen();const run=await runtime(unlocked);checkOpen();const token=randomBytes(32).toString('base64url');sessions.set(digest(token),{id:unlocked.descriptor.id,username:unlocked.descriptor.username,lastActivity:now(),timeout,responses:new Set(),runtime:run});return {ok:true,token,descriptor:unlocked.descriptor,idleTimeout:timeout};}
    finally{unlocked.master.fill(0);unlocked.dataKey.fill(0);}
  }
  async function register(name,password){
    const action=creating.catch(()=>{}).then(async()=>{name=username(name);const id=await accountId(name);if((await list()).includes(id))throw Error('账户已存在，请登录');
      const value=await createAccount(name,password),first=!(await list()).length,stage=path.join(base,'.new-'+randomBytes(16).toString('hex'));
      await mkdir(stage,{mode:0o700});
      try{
        await writeFile(path.join(stage,'account.json'),JSON.stringify(value.descriptor),{mode:0o600,flag:'wx'});
        await rename(stage,path.join(base,id));
      }catch(e){value.master.fill(0);value.dataKey.fill(0);await rm(stage,{recursive:true,force:true});throw e;}
      const result=await issue(value);return {...result,recoveryKey:value.recoveryKey,first};
    });creating=action;return action;
  }
  async function login(name,password){let header;try{header=await descriptor(username(name));}catch{throw Error('用户名或密码不正确');}let value;try{value=await unlockAccount(header,password);}catch{throw Error('用户名或密码不正确');}return issue(value);}
  async function recover(name,key,packageDescriptor){const header=await descriptor(name),value=await recoverAccount(header,key,packageDescriptor);return issue(value);}
  async function unlock(name,key){const header=await descriptor(name),bytes=unb64(key);if(bytes.length!==32)throw Error('账户密钥无效');return issue(await unlockWithMaster(header,bytes));}
  function session(token){if(closed||!token)return null;const s=sessions.get(digest(token));if(s&&(s.timeout===0||now()-s.lastActivity<s.timeout))return s;if(s)void lock(token);return null;}
  function touch(token,options={}){const minutes=options.idleTimeoutMinutes;if(minutes!==undefined)idleLockMinutes(minutes);const s=session(token);if(s){if(minutes!==undefined)s.timeout=minutes*60000;s.lastActivity=now();}return !!s;}
  async function stopRuntime(id){const run=runtimes.get(id);if(!run)return stopping.get(id);runtimes.delete(id);const work=run.close().finally(()=>{if(stopping.get(id)===work)stopping.delete(id);});stopping.set(id,work);return work;}
  async function lock(token){if(!token)return;const hash=digest(token),s=sessions.get(hash);if(!s)return;sessions.delete(hash);s.responses.forEach(r=>r.destroy());if(![...sessions.values()].some(x=>x.id===s.id)){await stopRuntime(s.id);}}
  const timer=setInterval(()=>{for(const [hash,s]of sessions)if(s.timeout!==0&&now()-s.lastActivity>=s.timeout){sessions.delete(hash);s.responses.forEach(r=>r.destroy());if(![...sessions.values()].some(x=>x.id===s.id)){void stopRuntime(s.id);}}},5000);timer.unref();
  return {list,register:track(register),login:track(login),recover:track(recover),unlock:track(unlock),session,touch,lock,close(){
    if(closing)return closing;closed=true;clearInterval(timer);
    closing=(async()=>{await Promise.allSettled([...actions]);for(const s of sessions.values())s.responses.forEach(r=>r.destroy());sessions.clear();await Promise.allSettled([...runtimes.keys()].map(stopRuntime));await Promise.allSettled([...stopping.values()]);runtimes.clear();verification.clear();process.parentPort?.off('message',onParentMessage);})();return closing;
  }};
}
