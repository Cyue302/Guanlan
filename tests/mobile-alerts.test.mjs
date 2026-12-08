import test from 'node:test';
import assert from 'node:assert/strict';
import {indexedDB} from 'fake-indexeddb';
import {createAccount} from '../prototype/account-crypto.js';
import {setVaultSession} from '../prototype/vault-session.js';
import {openAccountStorage,clearAccountMemory,accountStorage,flushAccountStorage} from '../prototype/account-storage.js';
import {createMobileAlerts} from '../prototype/mobile-alerts.js';
import {createAlertEngine} from '../prototype/alert-engine.js';

test('closing during native notification permission cannot create or restart an alert',async()=>{
 globalThis.indexedDB=indexedDB;
 const user=await createAccount('alert-lifecycle-test','Disposable-test-password');setVaultSession(user);await openAccountStorage();
 let release,entered;const permission=new Promise(r=>{release=r;}),requested=new Promise(r=>{entered=r;});
 const visibility=new EventTarget();visibility.visibilityState='visible';
 const market={request:async()=>({assets:[{id:'btc',sources:[{id:'binance',timeframes:['1d']}]}],sources:[{id:'binance'}]})};
 const service=createMobileAlerts({market,visibility,notifications:{checkPermissions:async()=>({display:'prompt'}),requestPermissions:()=>{entered();return permission;}}});
 try{
  const pending=service.request('/api/alerts','POST',{asset:'btc',source:'binance',price:1,condition:'above'});
  const rejected=assert.rejects(pending,/已锁定/);await requested;await service.close();release({display:'granted'});await rejected;
  assert.equal(accountStorage.getItem('guanlan.mobile.alerts.v1'),null);
  assert.equal((await service.request('/api/alerts','GET')).data.records.length,0);
 }finally{await service.dispose();await flushAccountStorage();clearAccountMemory();setVaultSession(null);user.master.fill(0);user.dataKey.fill(0);}
});

test('a notification callback failure does not prevent persisting a triggered alert',async()=>{
 let saved,quoteTime=1;
 const engine=createAlertEngine({load:async()=>({}),persist:async v=>{saved=v;},fetchMarketBars:async()=>({quote:{price:101,time:quoteTime},source:{id:'binance',symbol:'BTCUSDT',priceBasis:{id:'test-basis',verified:true,mode:'not_applicable',events:[]}}}),onEvent:()=>{throw Error('OS notification unavailable');}});
 try{
  await engine.request('POST','/api/alerts',{asset:'btc',source:'binance',price:100,condition:'above'});await engine.poll();
  quoteTime=Math.ceil(Date.now()/1000)+1;await engine.poll();
  assert.equal(saved.records[0].status,'triggered');assert.equal(saved.events.length,1);
  await engine.poll();assert.equal(saved.events.length,1);
 }finally{await engine.stop();}
});
