import {createRequestScope} from './request-scope.js';
import {openLocalStore} from './local-store.js';
import {clone,stableJSON,validEntity,drawingEntity,SYNC_VERSION} from './sync-protocol.js';
const uuid=()=>crypto.randomUUID();
const fields=e=>({id:e.id,kind:e.kind,scope:e.scope,value:e.deleted?null:clone(e.value),deleted:!!e.deleted});
const remapDrawing=(drawing,id,resolve)=>{const d={...clone(drawing),id};if(d.props?.alertDrawingId)d.props.alertDrawingId=resolve(d.props.alertDrawingId);if(d.props?.aiResearch?.drawingId)d.props.aiResearch.drawingId=resolve(d.props.aiResearch.drawingId);if(d.props?.event?.drawingId)d.props.event.drawingId=resolve(d.props.event.drawingId);return d;};
export function normalizeSyncURL(value,{allowHTTP=false,origin=globalThis.location?.origin}={}){
  const u=new URL(value);if(globalThis.GuanlanMobile?.localURL===value)return value;if(origin==='guanlan://app'&&u.protocol==='guanlan:'&&u.hostname==='app'&&!u.port&&['','/'].includes(u.pathname)&&!u.search&&!u.hash&&!u.username&&!u.password)return 'guanlan://app';if(u.username||u.password||u.search||u.hash)throw Error('服务器地址不能包含账户、查询参数或片段');
  if(!['http:','https:'].includes(u.protocol))throw Error('需要 HTTP 或 HTTPS 地址');
  const local=['localhost','127.0.0.1','[::1]'].includes(u.hostname);
  const privateIP=/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname);
  if(u.protocol==='http:'&&!local&&!(allowHTTP&&privateIP))throw Error('远程服务器需使用 HTTPS；局域网 IP 可勾选允许 HTTP');
  if(!globalThis.GuanlanMobile&&origin?.startsWith('https:')&&u.protocol==='http:'&&!local)throw Error('HTTPS 网页不能连接 HTTP 服务器，请为同步服务器配置 HTTPS');
  return u.href.replace(/\/+$/,'');
}
export class PersonalSync{
  constructor({dbName,store,fetcher=globalThis.fetch?.bind(globalThis),onChange=()=>{},onStatus=()=>{}}={}){Object.assign(this,{dbName,store,fetcher,onChange,onStatus});this.entities=new Map();this.outbox=new Map();this.conflicts=new Map();this.listeners=new Set();this.queue=Promise.resolve();this.meta={deviceId:uuid(),deviceName:'本机',cursor:0,config:null};this.error='';this.storageError='';this.failedWrites=[];this.busy=false;this.connecting=false;this.closed=false;this.requests=createRequestScope(20000);this.tasks=new Set();}
  async open(){this.store ||= await openLocalStore(this.dbName);const stored=await this.store.read('meta','sync');if(stored)this.meta=stored;for(const name of ['entities','outbox','conflicts'])for(const e of await this.store.all(name))this[name].set(e.id,e);await this.persistMeta();return this;}
  subscribe(fn){this.listeners.add(fn);return()=>this.listeners.delete(fn);}
  status(){return {pending:this.outbox.size,conflicts:this.conflicts.size,busy:this.busy,error:this.storageError||this.error,lastSync:this.meta.lastSync,config:this.meta.config?{...this.meta.config}:null,deviceName:this.meta.deviceName,deviceId:this.meta.deviceId};}
  notify(remote=false){if(this.closed)return;this.onStatus(this.status());for(const fn of this.listeners)fn(this.status());if(remote)this.onChange();}
  save(changes){const task=this.queue.catch(()=>{}).then(async()=>{const retry=this.failedWrites.splice(0);try{await this.store.write([...retry,...changes]);}catch(e){this.failedWrites.unshift(...retry,...changes);throw e;}});this.queue=task;task.then(()=>{this.storageError='';this.notify();},e=>{this.storageError=`本地保存失败：${e.message}`;this.notify();});return task;}
  persistMeta(extra=[]){return this.save([...extra,{store:'meta',key:'sync',value:clone(this.meta)}]);}
  async flush(){await this.queue.catch(()=>{});if(this.failedWrites.length)await this.save([]);else await this.queue;if(this.storageError)throw Error(this.storageError);}
  list(kind,scope){return [...this.entities.values()].filter(e=>!e.deleted&&e.kind===kind&&(scope==null||e.scope===scope)).map(e=>clone(e.value));}
  drawingEntries(scope){return [...this.entities.values()].filter(e=>e.kind==='drawing'&&e.scope===scope).map(e=>({id:e.value?.id||decodeURIComponent(e.id.slice(e.id.lastIndexOf(':')+1)),records:[e]}));}
  drawings(scope){const entries=this.drawingEntries(scope),references=new Map(entries.flatMap(({id,records})=>records.map(r=>[`${r.scope}\0${r.value?.id}`,id])));return {version:1,drawings:entries.flatMap(({id,records})=>{const e=records.find(r=>!r.deleted);return e?[remapDrawing(e.value,id,ref=>references.get(`${e.scope}\0${ref}`)||ref)]:[]})};}
  set(entity,{baseRev}={}){validEntity(entity);const old=this.entities.get(entity.id);if(old&&stableJSON(fields(old))===stableJSON(fields(entity)))return this.queue;
    const record={...fields(entity),rev:old?.rev||0},op={...fields(entity),id:entity.id,opId:uuid(),baseRev:baseRev??this.outbox.get(entity.id)?.baseRev??record.rev};
    this.entities.set(record.id,record);this.outbox.set(op.id,op);this.notify();
    return this.save([{store:'entities',key:record.id,value:record},{store:'outbox',key:op.id,value:op}]);
  }
  revisions(scope){return Object.fromEntries(this.drawingEntries(scope).flatMap(e=>e.records.map(r=>[r.id,r.rev])));}
  setDrawings(scope,doc,{previous,baseRevs={}}={}){
    const drawings=Array.isArray(doc?.drawings)?doc.drawings:[],before=new Map((previous?.drawings||this.drawings(scope).drawings).map(d=>[d.id,d])),bindings=new Map(this.drawingEntries(scope).map(e=>[e.id,e.records])),ids=new Set(),jobs=[];
    const originalRef=ref=>bindings.get(ref)?.[0]?.value?.id||ref;
    const write=(drawing,deleted=false)=>{
      const records=bindings.get(drawing.id)||[drawingEntity(scope,drawing)];
      for(const record of records){
        const originalId=record.value?.id||decodeURIComponent(record.id.slice(record.id.lastIndexOf(':')+1));
        const e={...fields(record),value:deleted?null:remapDrawing(drawing,originalId,originalRef),deleted};
        jobs.push(this.set(e,{baseRev:this.outbox.get(e.id)?.baseRev??baseRevs[e.id]}));
      }
    };
    for(const drawing of drawings){if(!drawing.id)continue;ids.add(drawing.id);if(stableJSON(before.get(drawing.id))!==stableJSON(drawing))write(drawing);}
    for(const drawing of before.values())if(!ids.has(drawing.id))write(drawing,true);
    return Promise.all(jobs);
  }
  putNote(note,options){const value={...clone(note),id:note.id||uuid()};return this.set({id:`note:${value.id}`,kind:'note',scope:'notes',deleted:false,value},options).then(()=>value);}
  removeNote(id){const e=this.entities.get(`note:${id}`);return e?this.set({...fields(e),value:null,deleted:true}):Promise.resolve();}
  request(path,body,config=this.meta.config){return this.requests.run(signal=>this.performRequest(path,body,config,signal));}
  async performRequest(path,body,config,signal){if(!config)throw Error('尚未连接个人同步服务器');if(config.session&&config.url!==(globalThis.GuanlanMobile?.localURL||globalThis.location?.origin))throw Error('网页会话只能连接当前站点');const response=await this.fetcher(config.account?`/api/account-sync/${path}`:`${config.url}/api/sync/${path}`,{method:body||config.account?'POST':'GET',headers:{...(!config.session&&!config.account?{Authorization:`Bearer ${config.token}`}:{ }),...(body||config.account?{'Content-Type':'application/json'}:{})},credentials:config.session?'same-origin':'omit',cache:'no-store',signal,...(config.account?{body:JSON.stringify({url:config.url,input:body,allowHTTP:config.allowHTTP})}:body?{body:JSON.stringify(body)}:{})});let value;try{value=await response.json();}catch{throw Error(`同步服务器响应无效（${response.status}）`);}if(!response.ok||!value.ok)throw Error(value.error?.message||`同步失败（${response.status}）`);return value;}
  track(task){if(this.closed)return Promise.reject(Error('同步工作区已关闭'));const work=task();this.tasks.add(work);work.then(()=>this.tasks.delete(work),()=>this.tasks.delete(work));return work;}
  connect(options){return this.track(()=>this.connectTo(options));}
  async connectTo({url,token,deviceName,allowHTTP=false,session=false,account=false}){
    if(this.busy||this.connecting)throw Error('同步进行中，请稍后连接');this.connecting=true;try{const config={url:normalizeSyncURL(url,{allowHTTP}),...(account?{account:true}:session?{session:true}:{token:String(token||'').trim()}),allowHTTP};if(!session&&!account&&config.token.length<20)throw Error('请填写完整的个人同步密钥');
    const status=await this.request('status',null,config);if(status.version!==SYNC_VERSION)throw Error('同步协议版本不兼容');
    const changes=[];if((this.meta.serverId||this.meta.config?.serverId)!==status.serverId){if(this.conflicts.size)throw Error('请先处理当前服务器的冲突，再切换服务器');this.meta.cursor=0;this.conflicts.clear();changes.push({store:'conflicts',clear:true});for(const e of this.entities.values()){e.rev=0;const op={...fields(e),opId:uuid(),baseRev:0};this.outbox.set(op.id,op);changes.push({store:'entities',key:e.id,value:clone(e)},{store:'outbox',key:op.id,value:op});}}
    this.meta.supportedKinds=status.supportedKinds||['drawing','note'];this.meta.serverId=status.serverId;this.meta.config={...config,serverId:status.serverId};this.meta.deviceName=String(deviceName||'本机').slice(0,100);await this.persistMeta(changes);this.notify();}finally{this.connecting=false;}await this.sync();
  }
  async disconnect(){if(this.busy)throw Error('同步进行中，请稍后断开');this.meta.config=null;await this.persistMeta();this.notify();}
  sync(){return this.closed?Promise.resolve(false):this.track(()=>this.exchange());}
  async exchange(){if(this.busy||this.connecting||!this.meta.config||this.closed)return false;this.busy=true;this.notify();let changed=false;
    try{await this.flush();let more=true,round=0;while(more&&round++<100){const operations=[];let bytes=0;for(const op of this.outbox.values()){if(!(this.meta.supportedKinds||['drawing','note']).includes(op.kind))continue;const size=new TextEncoder().encode(JSON.stringify(op)).length;if(operations.length&&(operations.length>=50||bytes+size>8_000_000))break;operations.push(clone(op));bytes+=size;}const result=await this.request('exchange',{version:SYNC_VERSION,serverId:this.meta.config.serverId,deviceId:this.meta.deviceId,deviceName:this.meta.deviceName,cursor:this.meta.cursor,operations});if(result.serverId!==this.meta.config.serverId)throw Error('服务器身份已改变');
      if(result.supportedKinds)this.meta.supportedKinds=result.supportedKinds;
      const writes=[];for(const ack of result.acknowledgements){const sent=operations.find(o=>o.opId===ack.opId);if(!sent)continue;const pending=this.outbox.get(sent.id);
        if(pending?.opId===sent.opId){this.outbox.delete(sent.id);writes.push({store:'outbox',key:sent.id,remove:true});if(ack.record){this.entities.set(sent.id,ack.record);writes.push({store:'entities',key:sent.id,value:ack.record});}else{this.entities.delete(sent.id);writes.push({store:'entities',key:sent.id,remove:true});}changed=true;}
        else if(pending&&ack.status==='accepted'){pending.baseRev=ack.record.rev;const e=this.entities.get(sent.id);e.rev=ack.record.rev;writes.push({store:'outbox',key:sent.id,value:clone(pending)},{store:'entities',key:sent.id,value:clone(e)});}
      }
      for(const record of result.changes){if(this.outbox.has(record.id))continue;const old=this.entities.get(record.id);if(!old||record.rev>old.rev){this.entities.set(record.id,record);writes.push({store:'entities',key:record.id,value:record});changed=true;}}
      this.conflicts=new Map(result.conflicts.map(c=>[c.id,c]));writes.push({store:'conflicts',clear:true},...result.conflicts.map(c=>({store:'conflicts',key:c.id,value:c})));this.meta.cursor=result.cursor;this.meta.lastSync=Date.now();await this.persistMeta(writes);this.error='';more=result.hasMore||[...this.outbox.values()].some(o=>(this.meta.supportedKinds||['drawing','note']).includes(o.kind));
    }return true;
    }catch(e){this.error=e.message;return false;}finally{this.busy=false;this.notify(changed);}
  }
  resolve(conflictId,choice){return this.track(()=>this.resolveConflict(conflictId,choice));}
  async resolveConflict(conflictId,choice){if(this.busy)throw Error('同步进行中，请稍后处理');await this.sync();if(this.error)throw Error(this.error);const conflict=this.conflicts.get(conflictId);if(!conflict)throw Error('该冲突已在其他设备处理');if(this.outbox.has(conflict.entityId))throw Error('此内容还有待传修改，请先同步');const expectedRev=this.entities.get(conflict.entityId)?.rev||0;await this.request('resolve',{conflictId,choice,expectedRev,deviceId:this.meta.deviceId,serverId:this.meta.serverId});await this.sync();if(this.error)throw Error(this.error);}
  start(){if(this.closed)return;this.stop();this.online=()=>void this.sync();globalThis.addEventListener?.('online',this.online);this.timer=setInterval(()=>{if(!globalThis.document||document.visibilityState==='visible')void this.sync();},10000);void this.sync();}
  stop(){clearInterval(this.timer);globalThis.removeEventListener?.('online',this.online);}
  close(){
    if(this.closing)return this.closing;
    this.stop();this.closed=true;this.requests.close();
    this.closing=(async()=>{await Promise.allSettled([...this.tasks]);await this.flush();this.store.close();this.listeners.clear();this.onChange=this.onStatus=()=>{};})().catch(error=>{this.closing=null;throw error;});
    return this.closing;
  }
}
