import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createHash} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createAccount} from '../prototype/account-crypto.js';
import {createMobileWebDAV} from '../prototype/mobile-webdav.js';
import {emptySyncState,executeSyncState} from '../prototype/sync-state-engine.js';
import {createSyncService} from '../sync-service.mjs';
import {webdavWorkspaceFromEnv} from '../sync-webdav.mjs';
import {encryptedWorkspace} from '../encrypted-workspace.mjs';
const note=(text,baseRev=0)=>({id:'note:shared',kind:'note',scope:'notes',deleted:false,value:{id:'shared',title:'Shared',body:text},baseRev,opId:crypto.randomUUID()});
const exchange=(serverId,deviceId,operations=[],cursor=0)=>({version:1,serverId,deviceId,operations,cursor});
async function dav(t,{unsafe=false}={}){
 const objects=new Map();const server=http.createServer(async(req,res)=>{const current=objects.get(req.url);let body='';for await(const c of req)body+=c;const reply=(status,body,headers={})=>{res.writeHead(status,headers);res.end(body);};
 if(req.method==='GET')return current?reply(200,current.body,{ETag:current.etag}):reply(404);
 if(req.method==='DELETE'){objects.delete(req.url);return reply(204);}
 if(req.method==='PUT'){const old=objects.get(req.url);if(!unsafe&&(req.headers['if-none-match']==='*'&&old||req.headers['if-match']&&req.headers['if-match']!==old?.etag))return reply(412);const etag='"'+createHash('sha256').update(body).digest('hex')+'"';objects.set(req.url,{body,etag});return reply(201,undefined,{ETag:etag});}return reply(405);
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));return {objects,url:`http://127.0.0.1:${server.address().port}/workspace.json`};
}
test('mobile WebDAV interoperates with desktop encrypted snapshots, conflicts and wrong-password protection',async t=>{
 const cloud=await dav(t),password='mobile-sync-test-only-password',a=await createAccount('mobile-shared',password),b=await createAccount('mobile-shared',password);
 assert.notDeepEqual(a.dataKey,b.dataKey);assert.deepEqual(a.master,b.master);
 const directory=await mkdtemp(path.join(os.tmpdir(),'guanlan-mobile-dav-'));
 const transport=webdavWorkspaceFromEnv({GUANLAN_SYNC_WEBDAV_URL:cloud.url+`.${a.descriptor.id}.vault.json`});
 const desktop=await createSyncService({directory,cloudWorkspace:encryptedWorkspace(transport,a),allowLocalPairing:true});
 const mobile=createMobileWebDAV({url:cloud.url,accountSession:b});t.after(async()=>{await mobile.close();await desktop.close();await rm(directory,{recursive:true,force:true});});
 const status=await mobile.request('status'),serverId=status.serverId;
 const first=await desktop.exchange(exchange(serverId,'desktop-one',[note('PRIVATE DESKTOP TEXT')]));const revision=first.acknowledgements[0].record.rev;
 const pulled=await mobile.request('exchange',exchange(serverId,'mobile-one'));assert.equal(pulled.changes[0].value.body,'PRIVATE DESKTOP TEXT');
 const [left,right]=await Promise.all([desktop.exchange(exchange(serverId,'desktop-one',[note('DESKTOP EDIT',revision)])),mobile.request('exchange',exchange(serverId,'mobile-one',[note('MOBILE EDIT',revision)]))]);
 assert.deepEqual([left,right].map(r=>r.acknowledgements[0].status).sort(),['accepted','conflict']);
 const snapshot=await mobile.request('exchange',exchange(serverId,'mobile-one')),conflict=snapshot.conflicts[0],current=snapshot.changes.find(r=>r.id===conflict.entityId);
 await mobile.request('resolve',{serverId,conflictId:conflict.id,choice:'both',expectedRev:current.rev,deviceId:'mobile-one'});
 const final=await desktop.exchange(exchange(serverId,'desktop-one'));assert.equal(final.conflicts.length,0);assert.deepEqual(final.changes.filter(r=>!r.deleted).map(r=>r.value.body).sort(),['DESKTOP EDIT','MOBILE EDIT']);
 assert.equal(cloud.objects.size,1);const before=JSON.stringify([...cloud.objects]);assert(!before.includes('DESKTOP'));assert(!before.includes(password));
 const wrong=await createAccount('mobile-shared','wrong-mobile-test-password'),wrongClient=createMobileWebDAV({url:cloud.url,accountSession:wrong});await assert.rejects(wrongClient.request('status'),/密钥不匹配/);assert.equal(JSON.stringify([...cloud.objects]),before);await wrongClient.close();
});
test('shared reducer rolls back bad batches, preserves receipts and paginates without dropping tombstones',async()=>{
 let state=emptySyncState('test-server'),input=exchange(state.serverId,'test-device',[note('first')]);const first=await executeSyncState(state,'exchange',input);state=first.state;
 const retry=await executeSyncState(state,'exchange',input);assert.deepEqual(retry.result.acknowledgements,first.result.acknowledgements);assert.equal(retry.state.tables.clock[0].seq,1);
 await assert.rejects(executeSyncState(state,'exchange',{...input,operations:[{...input.operations[0],value:{id:'shared',body:'mutated'}}]}),/操作编号冲突/);assert.equal(state.tables.clock[0].seq,1);
 for(let batch=0;batch<6;batch++){const operations=Array.from({length:100},(_,n)=>({...note('more'),id:`note:item-${batch}-${n}`,value:{id:`item-${batch}-${n}`,body:'more'}}));state=(await executeSyncState(state,'exchange',exchange(state.serverId,'test-device',operations))).state;}
 const page=await executeSyncState(state,'exchange',exchange(state.serverId,'test-device'));assert.equal(page.result.changes.length,500);assert(page.result.hasMore);
 const next=await executeSyncState(state,'exchange',exchange(state.serverId,'test-device',[],page.result.cursor));assert.equal(next.result.changes.length,101);
 const gone={...note(null,1),deleted:true,value:null};state=(await executeSyncState(state,'exchange',exchange(state.serverId,'test-device',[gone]))).state;
 assert.equal(state.tables.entities.find(r=>r.id==='note:shared').deleted,1);
});
test('WebDAV refuses storage without conditional writes and rejects work after close',async t=>{
 const cloud=await dav(t,{unsafe:true}),accountSession=await createAccount('unsafe-dav','unsafe-dav-test-password'),client=createMobileWebDAV({url:cloud.url,accountSession});
 await assert.rejects(client.request('status'),/条件写入/);assert.equal(cloud.objects.size,0);await client.close();await assert.rejects(client.request('status'),/已关闭/);
});
test('SQLite adapter drains admitted writes before close and rejects later work',async t=>{
 const directory=await mkdtemp(path.join(os.tmpdir(),'guanlan-sync-close-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const service=await createSyncService({directory}),serverId=service.info().serverId;
 const writing=service.exchange(exchange(serverId,'close-device',[note('saved before shutdown')])),closing=service.close();
 await assert.rejects(service.exchange(exchange(serverId,'late-device')),/已关闭/);await writing;await closing;
 const restored=await createSyncService({directory});try{const result=await restored.exchange(exchange(serverId,'read-device'));assert.equal(result.changes[0].value.body,'saved before shutdown');}finally{await restored.close();}
});
