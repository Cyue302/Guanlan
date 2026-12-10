import {validEntity,stableJSON,SYNC_VERSION} from './sync-protocol.js';
const fail=(message,status=400)=>Object.assign(Error(message),{status});
export const SYNC_TABLE_COLUMNS=Object.freeze({clock:['id','seq'],entities:['id','kind','scope','value','deleted','rev','device','updated'],receipts:['op','device','result','digest'],conflicts:['id','entity','local','remote','device','created','resolved'],devices:['id','name','lastSeen']});
export function emptySyncState(serverId=crypto.randomUUID()){return {format:1,serverId,tables:{clock:[{id:1,seq:0}],entities:[],receipts:[],conflicts:[],devices:[]}};}
export function validateSyncState(state){
 if(state?.format!==1||typeof state.serverId!=='string'||!state.serverId||state.tables?.clock?.length!==1||state.tables.clock[0].id!==1||!Number.isSafeInteger(state.tables.clock[0].seq)||state.tables.clock[0].seq<0)throw fail('无效的云端工作区');
 for(const [name,columns]of Object.entries(SYNC_TABLE_COLUMNS)){const rows=state.tables[name];if(!Array.isArray(rows))throw fail('无效的云端工作区');const keys=new Set();for(const row of rows){if(!row||typeof row!=='object'||columns.some(k=>k!=='digest'&&!Object.hasOwn(row,k)))throw fail('无效的云端工作区');const key=row[name==='receipts'?'op':'id'];if(keys.has(key))throw fail('云端工作区包含重复记录');keys.add(key);}}
 return state;
}
const unpack=r=>r?{id:r.id,kind:r.kind,scope:r.scope,value:r.value?JSON.parse(r.value):null,deleted:!!r.deleted,rev:Number(r.rev),deviceId:r.device,updatedAt:Number(r.updated)}:null;
const unresolved=state=>state.tables.conflicts.filter(r=>!r.resolved).sort((a,b)=>a.created-b.created).map(r=>({id:r.id,entityId:r.entity,local:JSON.parse(r.local),remote:r.remote?JSON.parse(r.remote):null,deviceId:r.device,createdAt:r.created}));
export function syncStateStatus(state){validateSyncState(state);return {ok:true,version:SYNC_VERSION,supportedKinds:['drawing','note','watchlist','indicators'],serverId:state.serverId,devices:structuredClone(state.tables.devices),conflicts:unresolved(state).length};}
async function digest(value){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(stableJSON(value))))].map(n=>n.toString(16).padStart(2,'0')).join('');}
// The input is never mutated: a rejected operation rolls back the whole batch.
export async function executeSyncState(original,method,input,{now=Date.now,uuid=()=>crypto.randomUUID()}={}){
 validateSyncState(original);if(method==='status')return {state:original,result:syncStateStatus(original)};
 const state=structuredClone(original),t=state.tables;
 if(!input||typeof input!=='object')throw fail('同步请求格式无效');
 if(input.serverId&&input.serverId!==state.serverId)throw fail('服务器身份已改变，请重新连接并合并资料',409);
 const entities=new Map(t.entities.map(r=>[r.id,r])),receipts=new Map(t.receipts.map(r=>[r.op,r]));
 const get=id=>unpack(entities.get(id)),next=()=>{if(t.clock[0].seq>=Number.MAX_SAFE_INTEGER)throw fail('同步版本已达到上限',507);return ++t.clock[0].seq;};
 const write=(entity,device)=>{const rev=next(),updated=now(),r={id:entity.id,kind:entity.kind,scope:entity.scope,value:entity.deleted?null:JSON.stringify(entity.value),deleted:Number(entity.deleted),rev,device,updated};entities.set(r.id,r);return unpack(r);};
 let result;
 if(method==='exchange'){
  if(input.version!==SYNC_VERSION||typeof input.deviceId!=='string'||!/^[\w-]{8,100}$/.test(input.deviceId)||!Number.isSafeInteger(input.cursor)||input.cursor<0||!Array.isArray(input.operations)||input.operations.length>100)throw fail('同步请求格式无效');
  if(input.cursor>t.clock[0].seq)throw fail('云端版本早于设备已同步的版本，请检查是否恢复了旧快照',409);
  const device={id:input.deviceId,name:String(input.deviceName||'未命名设备').slice(0,100),lastSeen:now()},di=t.devices.findIndex(d=>d.id===device.id);if(di<0)t.devices.push(device);else t.devices[di]=device;
  const acknowledgements=[];
  for(const op of input.operations){
   if(!/^[\w-]{8,100}$/.test(op.opId)||!Number.isSafeInteger(op.baseRev)||op.baseRev<0)throw fail('操作编号或版本无效');validEntity(op);
   const hash=await digest(op),old=receipts.get(op.opId);
   if(old){if(old.device!==input.deviceId||old.digest&&old.digest!==hash)throw fail('操作编号冲突',409);acknowledgements.push(JSON.parse(old.result));continue;}
   const current=get(op.id);if(current&&(current.kind!==op.kind||current.scope!==op.scope))throw fail('记录归属不能改变');let answer;
   if((current?.rev||0)!==op.baseRev){const local={id:op.id,kind:op.kind,scope:op.scope,value:op.value,deleted:op.deleted};t.conflicts.push({id:op.opId,entity:op.id,local:JSON.stringify(local),remote:JSON.stringify(current),device:input.deviceId,created:now(),resolved:0});next();answer={opId:op.opId,status:'conflict',record:current,conflictId:op.opId};}
   else answer={opId:op.opId,status:'accepted',record:write(op,input.deviceId)};
   receipts.set(op.opId,{op:op.opId,device:input.deviceId,result:JSON.stringify(answer),digest:hash});acknowledgements.push(answer);
  }
  const rows=[...entities.values()].filter(r=>r.rev>input.cursor).sort((a,b)=>a.rev-b.rev),hasMore=rows.length>500,changes=rows.slice(0,500).map(unpack),cursor=hasMore?changes.at(-1).rev:t.clock[0].seq;
  result={ok:true,version:SYNC_VERSION,supportedKinds:['drawing','note','watchlist','indicators'],serverId:state.serverId,acknowledgements,changes,cursor,hasMore,conflicts:unresolved(state)};
 }else if(method==='resolve'){
  if(!['local','remote','both'].includes(input.choice)||typeof input.conflictId!=='string'||typeof input.deviceId!=='string')throw fail('冲突处理请求无效');
  const conflict=t.conflicts.find(c=>c.id===input.conflictId&&!c.resolved);if(!conflict)throw fail('冲突已处理，请刷新',409);
  const current=get(conflict.entity),local=JSON.parse(conflict.local);if((current?.rev||0)!==input.expectedRev)throw fail('服务器内容又有更新，请先同步后重新选择',409);let record=null;
  if(input.choice==='local')record=write(local,input.deviceId);
  if(input.choice==='both'){
   if(local.kind==='watchlist'||local.kind==='indicators')throw fail('此类设置冲突请选择本机或服务器版本');if(local.deleted)throw fail('删除操作不能另存副本，请选择保留服务器内容或确认删除');
   const suffix=uuid(),value=structuredClone(local.value);value.id=suffix;if(local.kind==='note')value.title=`${value.title||'笔记'}（冲突副本）`;
   record=write({...local,id:local.kind==='note'?`note:${suffix}`:`drawing:${encodeURIComponent(local.scope)}:${suffix}`,value},input.deviceId);
  }
  conflict.resolved=1;next();result={ok:true,record};
 }else throw fail('同步接口不存在',404);
 t.entities=[...entities.values()];t.receipts=[...receipts.values()];return {state,result};
}
