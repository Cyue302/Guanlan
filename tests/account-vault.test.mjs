import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,mkdir,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createAccount,unlockAccount,recoverAccount,seal,open} from '../prototype/account-crypto.js';
import {createAccountManager} from '../account-manager.mjs';
import {encryptedWorkspace} from '../encrypted-workspace.mjs';
import {openLocalStore} from '../prototype/local-store.js';
import {setVaultSession} from '../prototype/vault-session.js';
import {IDBFactory} from 'fake-indexeddb';
const password='correct-horse-battery-local-test';
test('account credentials, recovery, corruption and independent terminal cloud keys',async()=>{
 const a=await createAccount('Alice',password),b=await createAccount('alice',password),other=await createAccount('bob',password);
 assert.deepEqual(a.master,b.master);assert.notDeepEqual(a.dataKey,b.dataKey);assert.notDeepEqual(a.master,other.master);
 assert.deepEqual((await unlockAccount(a.descriptor,password)).dataKey,a.dataKey);
 await assert.rejects(unlockAccount(a.descriptor,'wrong-password-long'));
 assert.deepEqual((await recoverAccount(a.descriptor,a.recoveryKey)).master,a.master);
 assert.deepEqual((await recoverAccount(b.descriptor,a.recoveryKey,a.descriptor)).master,b.master);
 const box=await seal(a.dataKey,{secret:'private-note'},'notes');assert(!JSON.stringify(box).includes('private-note'));
 await assert.rejects(open(a.dataKey,box,'settings'));
 await assert.rejects(open(other.dataKey,box,'notes'));
 box.ciphertext=box.ciphertext.slice(0,5)+'A'+box.ciphertext.slice(6);await assert.rejects(open(a.dataKey,box,'notes'));
});
test('encrypted local store hides values and record names, isolates users and persists after reopen',async()=>{
 const a=await createAccount('alice',password),b=await createAccount('bob',password),factory=new IDBFactory();
 setVaultSession(a);const store=await openLocalStore('test',factory);await store.write([{store:'entities',key:'note:private-secret',value:{body:'sensitive text'}}]);store.close();
 let reread=await openLocalStore('test',factory);assert.deepEqual(await reread.read('entities','note:private-secret'),{body:'sensitive text'});assert.equal((await reread.all('entities')).length,1);reread.close();
 const raw=await new Promise((resolve,reject)=>{const r=factory.open(`test-${a.descriptor.id}`);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
 const rows=await new Promise(resolve=>{const r=raw.transaction('entities').objectStore('entities').getAll();r.onsuccess=()=>resolve(r.result);});assert(!JSON.stringify(rows).includes('sensitive text'));assert(!JSON.stringify(rows).includes('private-secret'));raw.close();
 setVaultSession(b);reread=await openLocalStore('test',factory);assert.deepEqual(await reread.all('entities'),[]);reread.close();setVaultSession(null);
});
test('cloud ciphertext supports same credentials on a second terminal, enforces account and CAS',async()=>{
 const a=await createAccount('alice',password),b=await createAccount('alice',password),c=await createAccount('bob',password);let remote=null,revision=0;
 const transport={read:async()=>remote,commit:async(etag,state)=>{if(etag!==remote?.etag)return false;remote={etag:String(++revision),state};return true;}};
 const first=encryptedWorkspace(transport,a),second=encryptedWorkspace(transport,b);
 assert.equal(await first.commit(undefined,{note:'classified text'}),true);assert(!JSON.stringify(remote).includes('classified text'));
 assert.equal((await second.read()).state.note,'classified text');assert.equal(await second.commit('obsolete',{note:'lost'}),false);
 await assert.rejects(encryptedWorkspace(transport,c).read());
});
test('backend sessions expire on inactivity, polling does not extend them, and restart requires unlock',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'guanlan-accounts-'));
 const oldAI=process.env.GUANLAN_AI_CONFIG,oldTV=process.env.GUANLAN_TV_DIR;process.env.GUANLAN_AI_CONFIG=path.join(dir,'ai.json');process.env.GUANLAN_TV_DIR=path.join(dir,'tradingview');
 let now=0,manager;
 try{await writeFile(path.join(dir,'ai.json'),JSON.stringify({privateKey:'legacy-private-marker'}));manager=await createAccountManager({directory:dir,now:()=>now,timeout:900000,startWorker:false});
  const a=await manager.register('alice',password),b=await manager.register('bob',password);assert.equal(manager.session(a.token).username,'alice');assert.equal(manager.session(b.token).username,'bob');
  await assert.rejects(readFile(path.join(dir,'accounts',a.descriptor.id,'ai.json')),{code:'ENOENT'});
  assert((await readFile(path.join(dir,'ai.json'),'utf8')).includes('legacy-private-marker'),'formal accounts do not import host credentials');
  await assert.rejects(readFile(path.join(dir,'accounts',b.descriptor.id,'ai.json')));
  now=899999;assert(manager.session(a.token));assert(manager.touch(b.token));now=900001;assert.equal(manager.session(a.token),null);assert(manager.session(b.token));
  await manager.lock(b.token);assert.equal(manager.session(b.token),null);await manager.close();manager=await createAccountManager({directory:dir,startWorker:false});assert.equal(manager.session(a.token),null);assert.equal((await manager.login('alice',password)).descriptor.id,a.descriptor.id);
 }finally{await manager?.close();if(oldAI===undefined)delete process.env.GUANLAN_AI_CONFIG;else process.env.GUANLAN_AI_CONFIG=oldAI;if(oldTV===undefined)delete process.env.GUANLAN_TV_DIR;else process.env.GUANLAN_TV_DIR=oldTV;await rm(dir,{recursive:true,force:true});}
});

test('closing account manager drains in-flight unlocks and never issues a late session',async t=>{
 const directory=await mkdtemp(path.join(os.tmpdir(),'guanlan-close-account-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const value=await createAccount('shutdown-owner',password),folder=path.join(directory,'accounts',value.descriptor.id);await mkdir(folder,{recursive:true});await writeFile(path.join(folder,'account.json'),JSON.stringify(value.descriptor));
 const manager=await createAccountManager({directory,startWorker:false});const login=manager.login('shutdown-owner',password),rejected=assert.rejects(login,/已关闭/);await manager.close();await rejected;
 await assert.rejects(manager.login('shutdown-owner',password),/已关闭/);await manager.close();
});
