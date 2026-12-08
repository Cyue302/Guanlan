import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createNativeStoreFactory} from '../prototype/native-store.js';
function backend(){
 const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE records(db TEXT,store TEXT,k TEXT,v TEXT,PRIMARY KEY(db,store,k))');
 return {db,async store({database,operation,store,key,changes}){
  if(operation==='read')return {rows:db.prepare('SELECT k AS key,v AS value FROM records WHERE db=? AND store=?'+(key===undefined?'':' AND k=?')).all(...[database,store,...(key===undefined?[]:[key])])};
  db.exec('BEGIN');try{for(const c of changes){if(c.clear)db.prepare('DELETE FROM records WHERE db=? AND store=?').run(database,c.store);else if(c.remove)db.prepare('DELETE FROM records WHERE db=? AND store=? AND k=?').run(database,c.store,c.key);else db.prepare('INSERT OR REPLACE INTO records VALUES(?,?,?,?)').run(database,c.store,c.key,c.value);}db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
 }};
}
test('formal native stores start empty, never inspect old IndexedDB and persist account-isolated records',async()=>{
 const bridge=backend();let inspected=false;const old={databases(){inspected=true;throw Error('legacy database must not be opened');}};
 try{const open=createNativeStoreFactory(bridge,old),a=await open('formal-alice',['meta']);assert.equal(inspected,false);assert.deepEqual(await a.all('meta'),[]);
 await a.write([{store:'meta',key:'prefs',value:{box:'ciphertext'}}]);a.close();const b=await open('formal-alice',['meta']);assert.deepEqual(await b.read('meta','prefs'),{box:'ciphertext'});const other=await open('formal-bob',['meta']);assert.deepEqual(await other.all('meta'),[]);b.close();other.close();await assert.rejects(b.all('meta'),/关闭/);
 }finally{bridge.db.close();}
});
test('failed native writes remain retryable and never commit partial changes',async()=>{
 const bridge=backend();let fail=true;const open=createNativeStoreFactory({store:args=>{if(args.operation==='write'&&fail){fail=false;throw Error('disk unavailable');}return bridge.store(args);}});
 try{const store=await open('formal',['meta']);await assert.rejects(store.write([{store:'meta',key:'a',value:1}]),/disk unavailable/);assert.deepEqual(await store.all('meta'),[]);await store.write([{store:'meta',key:'a',value:2}]);assert.equal(await store.read('meta','a'),2);await store.write([{store:'meta',key:'a',remove:true}]);assert.equal(await store.read('meta','a'),undefined);store.close();}finally{bridge.db.close();}
});
