import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,rm,stat} from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {S3Client} from '@aws-sdk/client-s3';
import {createS3Workspace} from '../sync-s3.mjs';
import {createSyncService} from '../sync-service.mjs';
import {webdavWorkspaceFromEnv} from '../sync-webdav.mjs';

async function listen(t, handler){
  const server=http.createServer(handler);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

async function storageFixture(t,{ignoresConditions=false}={}){
  const objects=new Map();
  return listen(t,async(req,res)=>{
    const key=new URL(req.url,'http://localhost').pathname;
    const isWebDAV=key.startsWith('/dav/');
    const current=objects.get(key);
    const matches=(condition)=>condition==='*'?Boolean(current):current?.etag===condition;
    const send=(status,body,headers={})=>{res.writeHead(status,headers);res.end(body);};
    if(req.method==='OPTIONS'&&isWebDAV)return send(204,undefined,{DAV:'1',Allow:'OPTIONS, HEAD, GET, PUT'});
    if(req.method==='GET'||req.method==='HEAD'){
      if(!current)return send(404,isWebDAV?'':'<Error><Code>NoSuchKey</Code><Message>Not found</Message></Error>',{'Content-Type':'application/xml'});
      if(req.headers['if-none-match']&&matches(req.headers['if-none-match']))return send(304,undefined,{ETag:current.etag});
      return send(200,req.method==='HEAD'?undefined:current.body,{ETag:current.etag,'Content-Length':current.body.length});
    }
    if(req.method==='DELETE'&&isWebDAV){
      return send(objects.delete(key)?204:404);
    }
    if(req.method!=='PUT')return send(405);
    const chunks=[];
    for await(const chunk of req)chunks.push(chunk);
    // Re-read after draining the asynchronous stream so checking and writing are atomic.
    const latest=objects.get(key);
    const ifMatch=req.headers['if-match'];
    const ifNoneMatch=req.headers['if-none-match'];
    const latestMatches=(condition)=>condition==='*'?Boolean(latest):latest?.etag===condition;
    if(!ignoresConditions&&((ifMatch&&!latestMatches(ifMatch))||(ifNoneMatch&&latestMatches(ifNoneMatch)))){
      return send(412,isWebDAV?'':'<Error><Code>PreconditionFailed</Code></Error>',{'Content-Type':'application/xml'});
    }
    const body=Buffer.concat(chunks);
    const etag=`"${createHash('sha256').update(body).digest('hex')}"`;
    objects.set(key,{body,etag});
    return send(isWebDAV?(latest?204:201):200,undefined,{ETag:etag});
  });
}

const webdavWorkspace=endpoint=>webdavWorkspaceFromEnv({GUANLAN_SYNC_WEBDAV_URL:`${endpoint}/dav/workspace.json`});
const backends={
  S3(endpoint){
    const client=new S3Client({
      endpoint,region:'us-east-1',forcePathStyle:true,
      credentials:{accessKeyId:'test-only-key',secretAccessKey:'test-only-secret'}
    });
    return createS3Workspace(client,{Bucket:'private',Key:'workspace.json'});
  },
  WebDAV:webdavWorkspace
};
for(const [backend,workspace] of Object.entries(backends)){
  test(`two Guanlan HTTP backends sync through a loopback ${backend} endpoint`,async t=>{
    const endpoint=await storageFixture(t);
    async function start(){
      const directory=await mkdtemp(path.join(os.tmpdir(),'guanlan-http-sync-'));
      const cloudWorkspace=workspace(endpoint);
      const service=await createSyncService({directory,cloudWorkspace});
      t.after(async()=>{service.close();await rm(directory,{recursive:true,force:true});});
      const base=await listen(t,(req,res)=>void service.handle(req,res,new URL(req.url,'http://localhost')));
      const {token}=JSON.parse(await readFile(path.join(directory,'access.json'),'utf8'));
      return async(method,input)=>{
        const response=await fetch(`${base}/api/sync/${method}`,{
          method:input?'POST':'GET',
          headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
          body:input?JSON.stringify(input):undefined
        });
        assert.equal(response.status,200);
        return response.json();
      };
    }
    const [a,b]=await Promise.all([start(),start()]);
    const [{serverId},other]=await Promise.all([a('status'),b('status')]);
    assert.equal(other.serverId,serverId);
    function update(request,deviceId,operations=[]){
      return request('exchange',{version:1,serverId,deviceId,cursor:0,operations});
    }
    function note(body,opId,baseRev=0){
      return {id:'note:shared',kind:'note',scope:'notes',opId,baseRev,deleted:false,value:{id:'shared',title:'测试',body}};
    }
    const first=await update(a,'device-a',[note('original','operation-initial')]);
    const sync=await update(b,'device-b');
    assert.equal(sync.changes[0].value.body,'original');
    const rev=first.changes[0].rev;
    const edits=await Promise.all([
      update(a,'device-a',[note('left','operation-left',rev)]),
      update(b,'device-b',[note('right','operation-right',rev)])
    ]);
    assert.deepEqual(edits.map(edit=>edit.acknowledgements[0].status).sort(),['accepted','conflict']);
    const latest=await update(a,'device-a');
    const conflict=latest.conflicts[0];
    assert.deepEqual([conflict.local.value.body,conflict.remote.value.body].sort(),['left','right']);
  });
}

test('loopback WebDAV fixture rejects concurrent stale conditional PUTs',async t=>{
  const endpoint=await storageFixture(t);
  const url=`${endpoint}/dav/workspace.json`;
  const write=(body,headers)=>fetch(url,{method:'PUT',headers,body});
  assert.equal((await fetch(url,{method:'OPTIONS'})).headers.get('dav'),'1');
  const first=await write('base',{'If-None-Match':'*'});
  assert.equal(first.status,201);
  const etag=first.headers.get('etag');
  const writes=await Promise.all(['left','right'].map(body=>write(body,{'If-Match':etag})));
  assert.deepEqual(writes.map(result=>result.status).sort(),[204,412]);
  assert.equal((await write('overwrite',{'If-None-Match':'*'})).status,412);
  assert.ok(['left','right'].includes(await (await fetch(url)).text()));
});


test('WebDAV leaves the workspace untouched when the endpoint ignores condition headers',async t=>{
  const endpoint=await storageFixture(t,{ignoresConditions:true});
  const workspaceURL=`${endpoint}/dav/workspace.json`;
  await fetch(workspaceURL,{method:'PUT',body:'{"original":true}'});
  const client=webdavWorkspace(endpoint);
  await assert.rejects(client.read(),/未可靠执行 ETag/);
  await assert.rejects(client.commit(undefined,{overwritten:true}),/未可靠执行 ETag/);
  assert.deepEqual(await (await fetch(workspaceURL)).json(),{original:true});
});

test('WebDAV rejects URLs that could expose credentials over remote HTTP',()=>{
  for(const url of ['http://example.com/workspace.json','https://user:password@example.com/workspace.json','https://example.com/']){
    assert.throws(()=>webdavWorkspaceFromEnv({GUANLAN_SYNC_WEBDAV_URL:url}),/地址/);
  }
});

test('local storage settings test and switch without exposing saved credentials',async t=>{
  const backingURL=await storageFixture(t);
  const directory=await mkdtemp(path.join(os.tmpdir(),'guanlan-settings-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  let service=await createSyncService({directory,allowLocalPairing:true,enableStorageSettings:true});
  t.after(()=>service.close());
  const base=await listen(t,(req,res)=>void service.handle(req,res,new URL(req.url,'http://localhost')));
  const config={kind:'webdav',url:`${backingURL}/dav/settings-workspace.json`,username:'test-user',password:'test-secret'};
  function call(body,origin=base){
    return fetch(`${base}/api/sync/storage-settings`,{
      method:body?'POST':'GET',headers:{Origin:origin,'Content-Type':'application/json'},
      body:body?JSON.stringify(body):undefined
    });
  }
  assert.equal((await call({action:'save',config},'https://unrelated.example')).status,403);
  const initial=await (await call()).json();
  assert.deepEqual(initial.config,{kind:'local'});
  assert.equal(initial.editable,true);
  const checked=await call({action:'test',config});
  assert.equal(checked.status,200);
  assert.equal((await fetch(config.url)).status,404);
  const saved=await call({action:'save',config});
  assert.equal(saved.status,200);
  assert.equal((await fetch(config.url)).status,200);
  const configPath=path.join(directory,'cloud-storage.json');
  assert.equal((await stat(configPath)).mode&0o777,0o600);
  service.close();
  service=await createSyncService({directory,allowLocalPairing:true,enableStorageSettings:true});
  const next=await (await call()).json();
  assert.deepEqual(next.config,{kind:'webdav',url:config.url});
  const switched=await call({action:'save',config:{kind:'local'}});
  assert.equal(switched.status,200);
  assert.deepEqual((await switched.json()).config,{kind:'local'});
});
