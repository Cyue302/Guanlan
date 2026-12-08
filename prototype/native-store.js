let factory=null;
export function configureNativeStore(value){factory=value;}
export function nativeStore(name,stores){return factory?.(name,stores);}

export function createNativeStoreFactory(bridge){
 const call=(database,operation,args)=>bridge.store({database,operation,...args});
 return async(name,stores)=>{
  let closed=false;
  const check=()=>{if(closed)throw Error('本地存储已关闭');};
  return {
   async read(store,key){check();const r=await call(name,'read',{store,key:JSON.stringify(key)});return r.rows.length?JSON.parse(r.rows[0].value):undefined;},
   async all(store){check();const r=await call(name,'read',{store});return r.rows.map(row=>JSON.parse(row.value));},
   async write(changes){check();if(!changes.length)return;await call(name,'write',{changes:changes.map(c=>c.clear?{store:c.store,clear:true}:c.remove?{store:c.store,key:JSON.stringify(c.key),remove:true}:{store:c.store,key:JSON.stringify(c.key),value:JSON.stringify(c.value)})});},
   close(){closed=true;}
  };
 };
}
