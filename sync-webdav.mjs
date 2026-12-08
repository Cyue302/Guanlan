import {randomUUID} from 'node:crypto';
import {MAX_WORKSPACE_BYTES} from './prototype/sync-protocol.js';

const unavailable=message=>Object.assign(Error(message),{status:503});

export function webdavWorkspaceFromEnv(env=process.env){
  const endpoint=new URL(env.GUANLAN_SYNC_WEBDAV_URL);
  const loopback=['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname);
  if(!(endpoint.protocol==='https:'||loopback&&endpoint.protocol==='http:')||
      endpoint.username||endpoint.password||endpoint.search||endpoint.hash||endpoint.pathname.endsWith('/')){
    throw Error('WebDAV 同步地址必须是 HTTPS 文件地址或本机 HTTP 文件地址');
  }
  const username=env.GUANLAN_SYNC_WEBDAV_USER||'';
  const password=env.GUANLAN_SYNC_WEBDAV_PASSWORD||'';
  if(Boolean(username)!==Boolean(password)||username.includes(':')){
    throw Error('WebDAV 用户名与密码必须一同提供，用户名不能包含冒号');
  }
  const authorization=username?`Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`:'';
  let ready;
  let cached;
  const request=(url,method,headers={},body)=>fetch(url,{
    method,headers:{...headers,...(authorization?{Authorization:authorization}:{})},
    body,redirect:'error',signal:AbortSignal.timeout(15_000),cache:'no-store'
  });

  async function read(url,previous){
    const response=await request(url,'GET',previous?{'If-None-Match':previous.etag}:{});
    if(response.status===304&&previous)return previous;
    if(response.status===404){await response.body?.cancel();return null;}
    const etag=response.headers.get('etag');
    if(response.status!==200||!etag||!/^"[^"]*"$/.test(etag)){
      await response.body?.cancel();
      throw unavailable('WebDAV 无法读取文件或未提供强 ETag');
    }
    const reader=response.body?.getReader();
    if(!reader)throw unavailable('WebDAV 工作区响应为空');
    let length=0;
    const parts=[];
    try{
      while(true){
        const {done,value}=await reader.read();
        if(done)break;
        length+=value.byteLength;
        if(length>MAX_WORKSPACE_BYTES)throw unavailable('WebDAV 工作区超过 64 MiB');
        parts.push(value);
      }
    }finally{
      await reader.cancel();
    }
    return {etag,state:JSON.parse(Buffer.concat(parts,length).toString('utf8'))};
  }

  async function commit(url,etag,state){
    const body=JSON.stringify(state);
    if(Buffer.byteLength(body)>MAX_WORKSPACE_BYTES){
      throw Object.assign(Error('云端工作区已达到 64 MiB，同步修改仍保留在本机'),{status:507});
    }
    const response=await request(url,'PUT',{
      'Content-Type':'application/json',...(etag?{'If-Match':etag}:{'If-None-Match':'*'})
    },body);
    await response.body?.cancel();
    if(response.status===412)return false;
    if(![200,201,204].includes(response.status))throw unavailable('WebDAV 条件写入失败');
    return true;
  }

  async function checkConditions(){
    const probe=new URL(endpoint);
    probe.pathname+=`.probe-${randomUUID()}`;
    let created=false;
    const rejected=()=>unavailable('WebDAV 服务未可靠执行 ETag 条件写入，已禁止同步');
    try{
      created=await commit(probe,undefined,{value:'initial'});
      if(!created||await commit(probe,undefined,{value:'duplicate'}))throw rejected();
      const initial=await read(probe);
      if(initial?.state.value!=='initial')throw rejected();
      const values=['left','right'];
      const attempts=await Promise.allSettled(values.map(value=>commit(probe,initial.etag,{value})));
      const [first,second]=attempts;
      if(first.status!=='fulfilled'||second.status!=='fulfilled'||first.value===second.value)throw rejected();
      const latest=await read(probe);
      if(latest?.etag===initial.etag||latest?.state.value!==values[first.value?0:1])throw rejected();
    }finally{
      if(created){
        const response=await request(probe,'DELETE');
        await response.body?.cancel();
        if(![200,202,204,404].includes(response.status))throw unavailable('WebDAV 无法清理条件写入测试文件');
      }
    }
  }

  function verify(){
    ready??=checkConditions().catch(error=>{ready=undefined;throw error;});
    return ready;
  }
  return {
    async read(){
      await verify();
      cached=await read(endpoint,cached);
      return cached;
    },
    async commit(etag,state){
      await verify();
      return commit(endpoint,etag,state);
    }
  };
}
