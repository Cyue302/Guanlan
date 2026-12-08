import {DatabaseSync} from 'node:sqlite';
import {mkdir,readFile,writeFile,chmod} from './vault-files.mjs';
import {randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import path from 'node:path';
import {configuredStorage,createStorageSettings,publicStorageSettings,storageFromSettings,validateStorageSettings} from './sync-storage-settings.mjs';
import {emptySyncState,executeSyncState,syncStateStatus,SYNC_TABLE_COLUMNS} from './prototype/sync-state-engine.js';
import {accountContext} from './account-context.mjs';
import {encryptedWorkspace,localVaultWorkspace} from './encrypted-workspace.mjs';

const fail=(message,status=400)=>Object.assign(Error(message),{status});
const exact=(a,b)=>{const x=Buffer.from(a||''),y=Buffer.from(b||'');return x.length===y.length&&timingSafeEqual(x,y);};
export async function createConfiguredSyncService(options){
  const {kind,store}=await configuredStorage();
  return createSyncService({...options,cloudWorkspace:store,storageKind:kind,enableStorageSettings:kind==='local'&&options?.allowLocalPairing});
}
export async function createSyncService({directory=path.resolve('data/personal-sync'),allowLocalPairing=false,pairingFile=process.env.GUANLAN_PAIRING_FILE,authorizeSession=()=>false,cloudWorkspace=null,storageKind='local',enableStorageSettings=false}={}){
  await mkdir(directory,{recursive:true,mode:0o700});await chmod(directory,0o700);
  const authPath=path.join(directory,'access.json');let auth;
  try{auth=JSON.parse(await readFile(authPath,'utf8'));}catch(e){if(e.code!=='ENOENT')throw Error('同步服务配置无法读取');auth={serverId:randomUUID(),token:randomBytes(32).toString('base64url')};await writeFile(authPath,JSON.stringify(auth),{flag:'wx',mode:0o600});}
  if(!auth.serverId||!auth.token)throw Error('同步服务配置无效');await chmod(authPath,0o600);
  const settings=enableStorageSettings&&!pairingFile?createStorageSettings(directory):null;
  let storageConfig=settings?await settings.read():{kind:storageKind};
  if(settings)cloudWorkspace=(await storageFromSettings(storageConfig)).store;
  const context=accountContext();
  const protect=store=>context?(store?encryptedWorkspace(store,context):localVaultWorkspace(directory)):store;
  cloudWorkspace=protect(cloudWorkspace);
  const localDbPath=path.join(directory,'workspace.sqlite');
  let localDb,local,changingStorage=false;
  async function openLocal(){
    if(local)return;
    localDb=new DatabaseSync(localDbPath);
    await chmod(localDbPath,0o600);
    local=openWorkspace(localDb,auth.serverId);
  }
  if(!cloudWorkspace)await openLocal();
  const readers=new Map(),tasks=new Set();let closing;
  function retire(store){
    if(store&&!readers.has(store))store.close?.();
  }
  async function run(method,input){
    if(changingStorage)throw fail('正在切换存储，请稍后同步',503);
    const store=cloudWorkspace;
    if(!store)return local[method](input);
    readers.set(store,(readers.get(store)||0)+1);
    try{return await runCloud(store,method,input);}
    finally{
      const remaining=readers.get(store)-1;
      if(remaining)readers.set(store,remaining);
      else{
        readers.delete(store);
        if(store!==cloudWorkspace)retire(store);
      }
    }
  }
  async function runCloud(store,method,input){
    if(method!=='status'&&(!input||typeof input!=='object'))throw fail('同步请求格式无效');
    for(let attempt=0;attempt<5;attempt++){
      const remote=await store.read();
      const serverId=remote?remote.state.serverId:randomUUID();
      const state=remote?.state||emptySyncState(serverId);
      if(method!=='status'&&input.serverId!==serverId)throw fail('服务器身份已改变，请重新连接并合并资料',409);
      const execution=await executeSyncState(state,method,input);
      const writes=method==='resolve'||method==='exchange'&&input.operations.length>0;
      if(remote&&!writes)return execution.result;
      if(await store.commit(remote?.etag,execution.state))return execution.result;
    }
    throw fail('云端工作区正在被其他设备更新，请重新同步',503);
  }
  function dispatch(method,input){
    if(closing)return Promise.reject(fail('同步服务已关闭',503));
    const task=run(method,input).catch(error=>{if(!cloudWorkspace||error.status)throw error;throw fail('无法访问云端工作区，请检查云端配置或稍后重试',503);});
    tasks.add(task);task.then(()=>tasks.delete(task),()=>tasks.delete(task));return task;
  }
  async function handle(req,res,url){
    if(!url.pathname.startsWith('/api/sync/'))return false;
    const origin=req.headers.origin;
    const headers={'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin'};
    // Pairing uses an explicit bearer token; browsers never send cookies here.
    if(origin&&(/^https?:\/\//.test(origin)||origin==='guanlan://app'))Object.assign(headers,{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Allow-Methods':'GET, POST, OPTIONS'});
    const send=(status,value)=>{res.writeHead(status,headers);res.end(JSON.stringify(value));};
    try{
      if(req.method==='OPTIONS'){send(204,{});return true;}
      if(url.pathname==='/api/sync/storage-settings'){
        if(req.method==='GET'){
          if(!isLocalRequest(req,origin)&&!authorizeSession(req))throw fail('无法读取同步存储配置',403);
          const config=settings&&isLocalRequest(req,origin)?publicStorageSettings(storageConfig):{kind:storageConfig.kind};
          send(200,{ok:true,editable:Boolean(settings&&isLocalRequest(req,origin)),config});return true;
        }
        if(req.method!=='POST'||!settings||!isLocalRequest(req,origin))throw fail('仅本机工作台可以修改同步存储',403);
        if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))throw fail('需要 JSON 请求',415);
        if(changingStorage)throw fail('正在切换存储，请稍后重试',409);
        let body='';
        req.setEncoding?.('utf8');for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>32_768)throw fail('同步存储配置过大',413);}
        const input=JSON.parse(body);
        if(!['test','save'].includes(input.action))throw fail('未知的存储配置操作');
        if(changingStorage)throw fail('正在切换存储，请稍后重试',409);
        let candidate;
        changingStorage=true;
        try{
          const next=validateStorageSettings(input.config,storageConfig);
          candidate=protect((await storageFromSettings(next)).store);
          if(candidate){
            if(input.action==='save')await runCloud(candidate,'status');
            else await candidate.read();
          }
          if(input.action==='save'){
            if(!candidate)await openLocal();
            await settings.write(next);
            const previous=cloudWorkspace;
            cloudWorkspace=candidate;candidate=null;storageConfig=next;
            retire(previous);
          }
          send(200,{ok:true,config:publicStorageSettings(next)});
        }catch(error){throw fail(error.status?error.message:'无法验证存储配置，请检查地址、凭据及写入权限',error.status||400);}
        finally{changingStorage=false;retire(candidate);}
        return true;
      }
      if(url.pathname==='/api/sync/pairing'){
        if(!allowLocalPairing||!isLocalRequest(req,origin)||req.method!=='POST')throw fail('配对信息只能在本机工作台读取',403);
        if(!/^application\/json/.test(req.headers['content-type']||''))throw fail('需要 JSON 请求',415);
        if(pairingFile){
          let target;try{target=JSON.parse(await readFile(path.resolve(pairingFile),'utf8'));const u=new URL(target.url);if(u.username||u.password||u.search||u.hash||!['','/'].includes(u.pathname)||!(u.protocol==='https:'||u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname))||typeof target.token!=='string'||target.token.length<20)throw Error();target.url=u.origin;}catch{throw fail('预配置的同步服务器配对文件无效',500);}
          send(200,{ok:true,url:target.url,token:target.token});
        }else send(200,{ok:true,serverId:cloudWorkspace?(await dispatch('status')).serverId:auth.serverId,token:auth.token});return true;
      }
      if(!exact(req.headers.authorization,`Bearer ${auth.token}`)&&!authorizeSession(req))throw fail('同步密钥无效或尚未配置',401);
      if(req.method==='GET'&&url.pathname==='/api/sync/status'){send(200,await dispatch('status'));return true;}
      if(req.method!=='POST'||!/^application\/json/.test(req.headers['content-type']||''))throw fail('需要 JSON POST 请求',405);
      let body='';req.setEncoding?.('utf8');for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>12_000_000)throw fail('同步批次超过 12 MB',413);}
      const input=JSON.parse(body);
      if(url.pathname==='/api/sync/exchange')send(200,await dispatch('exchange',input));else if(url.pathname==='/api/sync/resolve')send(200,await dispatch('resolve',input));else throw fail('同步接口不存在',404);
    }catch(e){send(e.status||400,{ok:false,error:{message:e.status?e.message:'同步请求或记录格式无效'}});}return true;
  }
  return {handle,exchange:input=>dispatch('exchange',input),resolve:input=>dispatch('resolve',input),authorizeBearer:req=>exact(req.headers.authorization,`Bearer ${auth.token}`),info:()=>({serverId:auth.serverId}),close(){if(closing)return closing;closing=(async()=>{await Promise.allSettled([...tasks]);await local?.close?.();localDb?.close();await cloudWorkspace?.close?.();})();return closing;}};
}

function isLocalRequest(req,origin){
  return ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress)&&
    /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(req.headers.host||'')&&
    req.headers['sec-fetch-site']!=='cross-site'&&(!origin||origin===`http://${req.headers.host}`);
}

const tableColumns=SYNC_TABLE_COLUMNS;
export function saveWorkspace(db,serverId){
  const tables=Object.fromEntries(Object.keys(tableColumns).map(table=>[table,db.prepare(`SELECT * FROM ${table}`).all()]));
  return {format:1,serverId,tables};
}
export function loadWorkspace(db,state){
  if(state.format!==1||typeof state.serverId!=='string'||!state.serverId||state.tables?.clock?.length!==1||
      state.tables.clock[0].id!==1||!Number.isSafeInteger(state.tables.clock[0].seq)||state.tables.clock[0].seq<0){
    throw Error('无效的云端工作区');
  }
  db.exec('BEGIN');
  try{
    for(const [table,columns] of Object.entries(tableColumns)){
      if(!Array.isArray(state.tables[table]))throw Error('无效的云端工作区');
      db.exec(`DELETE FROM ${table}`);
      const insert=db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`);
      for(const row of state.tables[table])insert.run(...columns.map(column=>row[column]));
    }
    db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
}
function openWorkspace(db,serverId){
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS clock(id INTEGER PRIMARY KEY CHECK(id=1),seq INTEGER NOT NULL);
    INSERT OR IGNORE INTO clock VALUES(1,0);
    CREATE TABLE IF NOT EXISTS entities(id TEXT PRIMARY KEY,kind TEXT NOT NULL,scope TEXT NOT NULL,value TEXT,deleted INTEGER NOT NULL,rev INTEGER NOT NULL,device TEXT NOT NULL,updated INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS entities_rev ON entities(rev);
    CREATE TABLE IF NOT EXISTS receipts(op TEXT PRIMARY KEY,device TEXT NOT NULL,result TEXT NOT NULL,digest TEXT);
    CREATE TABLE IF NOT EXISTS conflicts(id TEXT PRIMARY KEY,entity TEXT NOT NULL,local TEXT NOT NULL,remote TEXT,device TEXT NOT NULL,created INTEGER NOT NULL,resolved INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY,name TEXT NOT NULL,lastSeen INTEGER NOT NULL);`);
  if(!db.prepare('PRAGMA table_info(receipts)').all().some(c=>c.name==='digest'))db.exec('ALTER TABLE receipts ADD COLUMN digest TEXT');
  let queue=Promise.resolve();
  function run(method,input){const task=queue.catch(()=>{}).then(async()=>{const execution=await executeSyncState(saveWorkspace(db,serverId),method,input);loadWorkspace(db,execution.state);return execution.result;});queue=task;return task;}
  return {exchange:input=>run('exchange',input),resolve:input=>run('resolve',input),cursor:()=>Number(db.prepare('SELECT seq FROM clock WHERE id=1').get().seq),status:()=>syncStateStatus(saveWorkspace(db,serverId)),close:()=>queue.catch(()=>{})};
}
