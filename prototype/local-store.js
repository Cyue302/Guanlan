import {nativeStore} from './native-store.js';
import {vaultSession} from './vault-session.js';
import {seal,open,b64,vaultContext} from './account-crypto.js';
const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
export async function openLocalStore(name='guanlan-personal-1.0',factory=globalThis.indexedDB){
  const session=vaultSession();if(session)name=`${name}-${session.descriptor.id}`;
  const native=nativeStore(name,['entities','outbox','conflicts','meta','market']);
  const raw=native?await native:await openIndexedStore(name,factory);
  return session?encryptedStore(raw,session):raw;
}
async function openIndexedStore(name,factory){
  if(!factory)throw Error('此环境不支持 IndexedDB，无法保存离线资料');
  const opening=factory.open(name,1);
  opening.onupgradeneeded=()=>{for(const key of ['entities','outbox','conflicts','meta','market'])opening.result.createObjectStore(key);};
  const db=await request(opening);db.onversionchange=()=>db.close();
  const raw={
    async read(store,key){return request(db.transaction(store).objectStore(store).get(key));},
    async all(store){return request(db.transaction(store).objectStore(store).getAll());},
    write(changes){return new Promise((resolve,reject)=>{
      const names=[...new Set(changes.map(c=>c.store))];if(!names.length){resolve();return;}
      const tx=db.transaction(names,'readwrite',{durability:'strict'});
      tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error||Error('本地存储事务失败'));tx.onerror=()=>{};
      for(const c of changes){const s=tx.objectStore(c.store);if(c.clear)s.clear();else if(c.remove)s.delete(c.key);else s.put(c.value,c.key);}
    });},close(){db.close();}
  };
  return raw;
}
function encryptedStore(raw,session){
  const context=(store,key)=>vaultContext(session.descriptor.id,`idb/${store}/${key}`);
  const key=async(store,value)=>{const k=await crypto.subtle.importKey('raw',session.dataKey,{name:'HMAC',hash:'SHA-256'},false,['sign']);return b64(await crypto.subtle.sign('HMAC',k,new TextEncoder().encode(JSON.stringify([store,value]))));};
  return {
    async read(store,id){const hash=await key(store,id),value=await raw.read(store,hash);return value?(await open(session.dataKey,value.box,context(store,hash))).value:undefined;},
    async all(store){return Promise.all((await raw.all(store)).map(async value=>(await open(session.dataKey,value.box,context(store,value.key))).value));},
    async write(changes){const encrypted=await Promise.all(changes.map(async c=>{if(c.clear)return c;const hash=await key(c.store,c.key);return c.remove?{...c,key:hash}:{...c,key:hash,value:{key:hash,box:await seal(session.dataKey,{value:c.value},context(c.store,hash))}};}));return raw.write(encrypted);},
    close:()=>raw.close()
  };
}
