import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {IDBFactory} from 'fake-indexeddb';
import {createSyncService} from '../sync-service.mjs';
import {openLocalStore} from '../prototype/local-store.js';
import {PersonalSync} from '../prototype/personal-sync.js';
import {INDICATOR_SYNC_KEY,readIndicatorSync,saveIndicatorSync,onIndicatorSyncChange,syncableIndicators,indicatorFingerprint,indicatorEntity,mergeIndicatorLedger} from '../prototype/indicator-sync.js';
const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v))};};
const rsi={type:'rsi',inputs:{length:14},hidden:false},macd={type:'macd',inputs:{fast:12},hidden:true};
async function fixture(t){
  const directory=await mkdtemp(path.join(os.tmpdir(),'guanlan-ind-'));let service=await createSyncService({directory});
  const server=http.createServer((req,res)=>void service.handle(req,res,new URL(req.url,'http://localhost')));await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const url=`http://127.0.0.1:${server.address().port}`,{token}=JSON.parse(await readFile(path.join(directory,'access.json'),'utf8')),clients=[];
  t.after(async()=>{for(const c of clients)await c.close().catch(()=>{});await new Promise(r=>server.close(r));service.close();await rm(directory,{recursive:true,force:true});});
  return {async client(fetcher){const c=await new PersonalSync({store:await openLocalStore('test',new IDBFactory()),fetcher}).open();clients.push(c);await c.connect({url,token,deviceName:'d'});assert.equal(c.error,'');return c;}};
}
test('indicator sync toggle defaults on, persists and notifies',()=>{
  const storage=memory();assert.equal(readIndicatorSync(storage),true);
  const seen=[];const off=onIndicatorSyncChange(v=>seen.push(v));
  saveIndicatorSync(false,storage);assert.equal(readIndicatorSync(storage),false);assert.equal(storage.getItem(INDICATOR_SYNC_KEY),'false');
  saveIndicatorSync(true,storage);assert.equal(readIndicatorSync(storage),true);off();saveIndicatorSync(false,memory());assert.deepEqual(seen,[false,true]);
});
test('only technical indicators are shared and local pane sizes/comparisons survive a merge',()=>{
  const local={natives:[{type:'host-calendar-compare',inputs:{symbol:'X'}},{type:'sma',inputs:{}}],paneSizes:[3,1]};
  assert.deepEqual(syncableIndicators({natives:[rsi,{type:'host-calendar-compare',inputs:{}},'sma']}).map(n=>n.type),['rsi','sma']);
  const merged=mergeIndicatorLedger(local,[rsi]);
  assert.deepEqual(merged.paneSizes,[3,1]);assert.deepEqual(merged.natives.map(n=>n.type),['rsi','host-calendar-compare']);
  assert.equal(indicatorFingerprint([rsi,macd]),indicatorFingerprint([macd,rsi]));assert.notEqual(indicatorFingerprint([rsi]),indicatorFingerprint([{...rsi,inputs:{length:20}}]));
});
test('indicators propagate between devices, including edits, removal, offline retry and conflicts',async t=>{
  const f=await fixture(t);let online=true;
  const a=await f.client(),b=await f.client((...args)=>online?fetch(...args):Promise.reject(Error('offline')));
  const key='btc:auto';
  await a.set(indicatorEntity(key,[rsi]));await a.sync();await b.sync();
  assert.deepEqual(b.entities.get('indicators:btc%3Aauto').value.natives,[rsi]);
  // edit travels with updated parameters
  const edited={...rsi,inputs:{length:21}};
  await a.set(indicatorEntity(key,[edited,macd]));await a.sync();await b.sync();
  assert.deepEqual(b.entities.get('indicators:btc%3Aauto').value.natives,[edited,macd]);
  // offline edit stays queued, then recovers on reconnect
  online=false;await b.set(indicatorEntity(key,[macd]));assert.equal(await b.sync(),false);assert.equal(b.status().pending,1);
  online=true;await b.sync();await a.sync();assert.equal(b.status().pending,0);
  assert.deepEqual(a.entities.get('indicators:btc%3Aauto').value.natives,[macd]);
  // removing every indicator is a real state, not a missing record
  await a.set(indicatorEntity(key,[]));await a.sync();await b.sync();
  assert.deepEqual(b.entities.get('indicators:btc%3Aauto').value.natives,[]);
  // concurrent edits become a conflict that must pick one side, never a copy
  await a.set(indicatorEntity(key,[rsi]));await b.set(indicatorEntity(key,[macd]));await a.sync();await b.sync();
  assert.equal(b.conflicts.size,1);
  await assert.rejects(b.resolve([...b.conflicts.keys()][0],'both'),/本机或服务器/);
  await b.resolve([...b.conflicts.keys()][0],'local');await a.sync();
  assert.deepEqual(a.entities.get('indicators:btc%3Aauto').value.natives,[macd]);
});
