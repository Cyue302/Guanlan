import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {idleExpired,idleLockMinutes,IDLE_LOCK_MINUTES} from '../prototype/idle-lock-policy.js';
import {createAccountManager} from '../account-manager.mjs';

test('idle boundaries cover every choice, including never and default 15 minutes',()=>{
 for(const minutes of IDLE_LOCK_MINUTES){
  assert.equal(idleExpired(100,100+minutes*60000-1,minutes),false);
  assert.equal(idleExpired(100,100+minutes*60000,minutes),minutes!==0);
 }
 assert.equal(idleExpired(0,899999),false);assert.equal(idleExpired(0,900000),true);
 assert.equal(idleExpired(0,Number.MAX_SAFE_INTEGER,0),false);
 for(const value of [null,'15',-1,Infinity,NaN,10])assert.throws(()=>idleLockMinutes(value));
});

test('server honors per-session timeout, never still locks manually, and expired tokens cannot revive',async t=>{
 const directory=await mkdtemp(path.join(os.tmpdir(),'guanlan-idle-'));let now=0;
 const manager=await createAccountManager({directory,now:()=>now,startWorker:false});
 t.after(async()=>{await manager.close();await rm(directory,{recursive:true,force:true});});
 const a=await manager.register('idle-alice','idle-local-password-12345');
 const b=await manager.register('idle-bob','idle-local-password-12345');
 assert.equal(manager.session(a.token).timeout,900000);
 assert(manager.touch(a.token,{idleTimeoutMinutes:0}));assert(manager.touch(b.token,{idleTimeoutMinutes:5}));
 now=300000;assert(manager.session(a.token));assert.equal(manager.session(b.token),null);
 assert.equal(manager.touch(b.token,{idleTimeoutMinutes:0}),false);
 now=86400000;assert(manager.session(a.token));
 assert.throws(()=>manager.touch(a.token,{idleTimeoutMinutes:-1}));assert.equal(manager.session(a.token).timeout,0);
 assert(manager.touch(a.token,{idleTimeoutMinutes:60}));now+=3599999;assert(manager.session(a.token));
 await manager.lock(a.token);assert.equal(manager.session(a.token),null);
 const again=await manager.login('idle-alice','idle-local-password-12345');assert.notEqual(again.token,a.token);
});

test('lock preferences persist encrypted and remain isolated after account changes',async()=>{
 const {IDBFactory}=await import('fake-indexeddb');
 const {createAccount}=await import('../prototype/account-crypto.js');
 const {setVaultSession}=await import('../prototype/vault-session.js');
 const {accountStorage,openAccountStorage,flushAccountStorage,clearAccountMemory}=await import('../prototype/account-storage.js');
 const previous=globalThis.indexedDB;globalThis.indexedDB=new IDBFactory();
 const key='guanlan.account.idleLockMinutes.v1';
 try{
  const a=await createAccount('idle-store-alice','idle-store-password-12345'),b=await createAccount('idle-store-bob','idle-store-password-12345');
  setVaultSession(a);await openAccountStorage();accountStorage.setItem(key,'0');await flushAccountStorage();clearAccountMemory();
  setVaultSession(b);await openAccountStorage();assert.equal(accountStorage.getItem(key),null);accountStorage.setItem(key,'60');await flushAccountStorage();clearAccountMemory();
  setVaultSession(a);await openAccountStorage();assert.equal(accountStorage.getItem(key),'0');clearAccountMemory();
  const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('guanlan-preferences-1.0-'+a.descriptor.id);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  const rows=await new Promise(resolve=>{const r=db.transaction('meta').objectStore('meta').getAll();r.onsuccess=()=>resolve(r.result);});db.close();
  assert.ok(rows.length);assert.equal(JSON.stringify(rows).includes(key),false);
 }finally{clearAccountMemory();setVaultSession(null);globalThis.indexedDB=previous;}
});
