import {Readable} from 'node:stream';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createSyncService} from '../sync-service.mjs';
import {createS3Workspace} from '../sync-s3.mjs';

function conditionalWorkspace(){
  let saved, version=0, rejectNextResponse=false;
  return {
    async read(){return structuredClone(saved??null);},
    async commit(etag,state){
      if(etag!==saved?.etag)return false;
      saved={etag:String(++version),state:structuredClone(state)};
      if(rejectNextResponse){rejectNextResponse=false;throw Error('response lost after commit');}
      return true;
    },
    loseNextResponse(){rejectNextResponse=true;},
    replace(){saved=undefined;},
    version(){return version;}
  };
}

async function fixture(t){
  const cloudWorkspace=conditionalWorkspace();
  async function createDevice(){
    const directory=await mkdtemp(path.join(os.tmpdir(),'guanlan-s3-sync-'));
    const service=await createSyncService({directory,cloudWorkspace,allowLocalPairing:true});
    t.after(async()=>{service.close();await rm(directory,{recursive:true,force:true});});
    return service;
  }
  return {cloudWorkspace,a:await createDevice(),b:await createDevice(),createDevice};
}

async function status(service){
  const request={method:'POST',headers:{host:'localhost','content-type':'application/json'},socket:{remoteAddress:'127.0.0.1'}};
  let result;
  await service.handle(request,{writeHead(){},end(body){result=JSON.parse(body);}},new URL('http://localhost/api/sync/pairing'));
  return result;
}

function exchange(serverId,deviceId,operations=[],cursor=0){
  return {version:1,serverId,deviceId,operations,cursor};
}

function note(suffix,body,baseRev=0,opId=`operation-${suffix}`){
  return {id:`note:note-${suffix}`,opId,baseRev,kind:'note',scope:'notes',deleted:false,value:{id:`note-${suffix}`,title:'笔记',body}};
}

test('independent S3 clients merge different records and preserve same-record conflicts',async t=>{
  const {a,b,createDevice,cloudWorkspace}=await fixture(t);
  const [{serverId},other]=await Promise.all([status(a),status(b)]);
  assert.equal(other.serverId,serverId);
  const [one,two]=await Promise.all([
    a.exchange(exchange(serverId,'device-a',[note('first','first')])),
    b.exchange(exchange(serverId,'device-b',[note('second','second')]))
  ]);
  assert.equal(one.acknowledgements[0].status,'accepted');
  assert.equal(two.acknowledgements[0].status,'accepted');
  const base=one.acknowledgements[0].record.rev;
  const result=await Promise.all([
    a.exchange(exchange(serverId,'device-a',[note('first','edit A',base,'edit-first-a')])),
    b.exchange(exchange(serverId,'device-b',[note('first','edit B',base,'edit-first-b')]))
  ]);
  assert.deepEqual(result.map(r=>r.acknowledgements[0].status).sort(),['accepted','conflict']);
  const fresh=await createDevice();
  const count=cloudWorkspace.version();
  const snapshot=await fresh.exchange(exchange(serverId,'device-c'));
  assert.equal(cloudWorkspace.version(),count);
  assert.equal(snapshot.changes.length,2);
  assert.equal(snapshot.conflicts.length,1);
  const conflict=snapshot.conflicts[0];
  assert.deepEqual([conflict.local.value.body,conflict.remote.value.body].sort(),['edit A','edit B']);
  const resolved=await fresh.resolve({serverId,conflictId:conflict.id,expectedRev:conflict.remote.rev,choice:'both',deviceId:'device-c'});
  const after=await a.exchange(exchange(serverId,'device-a',[],snapshot.cursor));
  assert.equal(after.changes[0].id,resolved.record.id);
  assert.equal(after.conflicts.length,0);
});

test('lost commit response is safe to retry and a missing workspace rejects stale clients',async t=>{
  const {a,b,cloudWorkspace}=await fixture(t);
  const {serverId}=await status(a);
  const input=exchange(serverId,'device-a',[note('retry','saved')]);
  cloudWorkspace.loseNextResponse();
  await assert.rejects(a.exchange(input),{status:503});
  const first=await b.exchange(exchange(serverId,'device-b'));
  const replay=await a.exchange(input);
  assert.equal(first.changes[0].rev,replay.acknowledgements[0].record.rev);
  assert.equal(first.cursor,replay.cursor);
  cloudWorkspace.replace();
  await assert.rejects(a.exchange(input),{status:409});
  assert.notEqual((await status(b)).serverId,serverId);
});

test('the S3 adapter signs only conditional writes and treats authorization errors as failures',async ()=>{
  const requests=[];
  const results=[
    Object.assign(Error(),{name:'NoSuchKey'}),
    {},
    {Body:Readable.from(['{"format":1}']),ETag:'"latest"',ContentLength:12},
    Object.assign(Error(),{$metadata:{httpStatusCode:304}}),
    Object.assign(Error(),{$metadata:{httpStatusCode:412}}),
    Object.assign(Error(),{$metadata:{httpStatusCode:409}}),
    Object.assign(Error('access denied'),{$metadata:{httpStatusCode:403}})
  ];
  const client={async send(command){
    requests.push(command.input);
    const result=results.shift();
    if(result instanceof Error)throw result;
    return result;
  }};
  const store=createS3Workspace(client,{Bucket:'private',Key:'workspace'});
  assert.equal(await store.read(),null);
  assert.equal(await store.commit(undefined,{format:1}),true);
  assert.equal(requests.at(-1).IfNoneMatch,'*');
  const snapshot=await store.read();
  assert.equal(snapshot.etag,'"latest"');
  assert.deepEqual(await store.read(),snapshot);
  assert.equal(requests.at(-1).IfNoneMatch,'"latest"');
  assert.equal(await store.commit(snapshot.etag,{format:1}),false);
  assert.equal(requests.at(-1).IfMatch,'"latest"');
  assert.equal(requests.at(-1).IfNoneMatch,undefined);
  assert.equal(await store.commit(snapshot.etag,{format:1}),false);
  await assert.rejects(store.read(),/access denied/);
});

test('S3 reads enforce the actual stream limit even when ContentLength is understated',async()=>{
 const body=Readable.from([Buffer.alloc(64*1024*1024),Buffer.from('x')]);
 const store=createS3Workspace({send:async()=>({Body:body,ETag:'"test"',ContentLength:1}),destroy(){}},{Bucket:'test',Key:'test'});
 await assert.rejects(store.read(),/容量上限/);assert(body.destroyed);store.close();
});
