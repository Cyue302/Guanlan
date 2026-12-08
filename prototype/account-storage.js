import {openLocalStore} from './local-store.js';
let values=new Map(),store=null,chain=Promise.resolve(),error=null;
function changed(){if(!store)throw Error('请先解锁账户');const target=store,value=Object.fromEntries(values);const job=chain.catch(()=>{}).then(()=>target.write([{store:'meta',key:'preferences',value}]));chain=job;job.then(()=>{if(store===target)error=null;},e=>{if(store!==target)return;error=e;globalThis.dispatchEvent?.(new CustomEvent('guanlan-storage-error',{detail:{message:e.message}}));});}
export const accountStorage={get length(){return values.size;},key:i=>[...values.keys()][i]??null,getItem:key=>values.get(String(key))??null,setItem(key,value){key=String(key);value=String(value);if(values.get(key)===value)return;values.set(key,value);changed();},removeItem(key){if(values.delete(String(key)))changed();},clear(){if(values.size){values.clear();changed();}}};
export async function openAccountStorage(){store=await openLocalStore('guanlan-preferences-1.0');values=new Map(Object.entries(await store.read('meta','preferences')||{}));return accountStorage;}
export async function flushAccountStorage(){try{await chain;}catch{changed();await chain;}if(error)throw error;}
export function clearAccountMemory(){values.clear();store?.close();store=null;}
