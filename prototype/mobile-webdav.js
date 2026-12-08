import {seal,open,vaultContext,b64} from './account-crypto.js';
import {MAX_WORKSPACE_BYTES} from './sync-protocol.js';
import {emptySyncState,executeSyncState} from './sync-state-engine.js';
const error=(message,status=503)=>Object.assign(Error(message),{status});
// fetcher may be native HTTP, but must return the standard Response shape and
// honor redirect:'error' and AbortSignal. WebDAV credentials never enter a URL.
export function createMobileWebDAV({url,username='',password='',accountSession,fetcher=globalThis.fetch.bind(globalThis),timeoutMs=15000}){
 const base=new URL(url),local=['localhost','127.0.0.1','[::1]'].includes(base.hostname);
 if(!(base.protocol==='https:'||base.protocol==='http:'&&local)||base.username||base.password||base.search||base.hash||base.pathname.endsWith('/'))throw error('WebDAV 同步地址必须是 HTTPS 文件地址或本机 HTTP 文件地址',400);
 if(Boolean(username)!==Boolean(password)||username.includes(':'))throw error('WebDAV 用户名与密码必须一同提供，用户名不能包含冒号',400);
 const id=accountSession?.descriptor?.id;if(!/^[a-f0-9]{64}$/.test(id)||accountSession.master?.byteLength!==32)throw error('请先解锁当前账户',401);
 const endpoint=new URL(base);endpoint.pathname+=`.${id}.vault.json`;
 let authorization=username?'Basic '+b64(new TextEncoder().encode(`${username}:${password}`)):'',ready,closed=false;
 const controller=new AbortController(),pending=new Set();
 const check=()=>{if(closed)throw error('同步工作区已关闭');};
 async function request(target,method,headers={},body){check();return fetcher(target.href,{method,headers:{...headers,...(authorization?{Authorization:authorization}:{})},body,redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(timeoutMs)]),cache:'no-store'});}
 async function read(target){
  const response=await request(target,'GET');if(response.status===404){await response.body?.cancel();return null;}
  const etag=response.headers.get('etag');if(response.status!==200||!etag||!/^"[^"]*"$/.test(etag)){await response.body?.cancel();throw error('WebDAV 无法读取文件或未提供强 ETag');}
  const reader=response.body?.getReader();if(!reader)throw error('WebDAV 工作区响应为空');let length=0;const parts=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>MAX_WORKSPACE_BYTES)throw error('WebDAV 工作区超过 64 MiB');parts.push(value);}}finally{await reader.cancel();}
  check();const bytes=new Uint8Array(length);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}return {etag,state:JSON.parse(new TextDecoder().decode(bytes))};
 }
 async function commit(target,etag,state){
  const body=JSON.stringify(state);if(new TextEncoder().encode(body).length>MAX_WORKSPACE_BYTES)throw error('云端工作区已达到 64 MiB，同步修改仍保留在本机',507);
  const r=await request(target,'PUT',{'Content-Type':'application/json',...(etag?{'If-Match':etag}:{'If-None-Match':'*'})},body);await r.body?.cancel();check();if(r.status===412)return false;if(![200,201,204].includes(r.status))throw error('WebDAV 条件写入失败');return true;
 }
 async function probe(){
  const target=new URL(endpoint);target.pathname+=`.probe-${crypto.randomUUID()}`;let created=false;
  const refused=()=>error('WebDAV 服务未可靠执行 ETag 条件写入，已禁止同步');
  try{
   created=await commit(target,undefined,{value:'initial'});if(!created||await commit(target,undefined,{value:'duplicate'}))throw refused();
   const first=await read(target);if(first?.state.value!=='initial')throw refused();const values=['left','right'];
   const attempts=await Promise.allSettled(values.map(value=>commit(target,first.etag,{value})));const [a,b]=attempts;
   if(a.status!=='fulfilled'||b.status!=='fulfilled'||a.value===b.value)throw refused();const last=await read(target);if(last?.etag===first.etag||last?.state.value!==values[a.value?0:1])throw refused();
  }finally{if(created&&!closed){const r=await request(target,'DELETE');await r.body?.cancel();if(![200,202,204,404].includes(r.status))throw error('WebDAV 无法清理条件写入测试文件');}}
 }
 async function execute(method,input){
  check();ready??=probe().catch(e=>{ready=undefined;throw e;});await ready;check();
  for(let attempt=0;attempt<5;attempt++){
   const remote=await read(endpoint);let state;
   if(remote){const box=remote.state;if(box?.format!=='guanlan-encrypted-workspace-1'||box.account!==id)throw error('云端文件属于其他账户，未覆盖',409);state=await open(accountSession.master,box.payload,vaultContext(id,'sync'));}
   else state=emptySyncState();
   if(method!=='status'&&input?.serverId!==state.serverId)throw error('服务器身份已改变，请重新连接并合并资料',409);
   const execution=await executeSyncState(state,method,input);
   const writes=method==='resolve'||method==='exchange'&&input.operations.length>0;
   check();if(remote&&!writes)return execution.result;
   check();const box={format:'guanlan-encrypted-workspace-1',account:id,payload:await seal(accountSession.master,execution.state,vaultContext(id,'sync'))};
   if(await commit(endpoint,remote?.etag,box))return execution.result;
  }
  throw error('云端工作区正在被其他设备更新，请重新同步');
 }
 return {request(method,input){if(closed)return Promise.reject(error('同步工作区已关闭'));const task=execute(method,input);pending.add(task);task.then(()=>pending.delete(task),()=>pending.delete(task));return task;},async close(){closed=true;controller.abort();await Promise.allSettled([...pending]);authorization='';ready=undefined;}};
}
