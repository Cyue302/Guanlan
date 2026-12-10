import {accountStorage as defaultStorage} from './account-storage.js';
import {stableJSON} from './sync-protocol.js';
// Per-symbol technical-indicator sync. Only the indicator list (type, inputs,
// hidden flag) is shared; pane heights, viewport and comparisons stay per device.
export const INDICATOR_SYNC_KEY='research.terminal.sync.indicators.v1';
const HOST_ONLY=new Set(['compare','host-calendar-compare']);
const listeners=new Set();
export const readIndicatorSync=(storage=defaultStorage)=>{try{return JSON.parse(storage?.getItem(INDICATOR_SYNC_KEY)??'true')!==false;}catch{return true;}};
export function saveIndicatorSync(enabled,storage=defaultStorage){const value=enabled!==false;storage?.setItem(INDICATOR_SYNC_KEY,JSON.stringify(value));for(const fn of [...listeners])fn(value);return value;}
export const onIndicatorSyncChange=fn=>{listeners.add(fn);return()=>listeners.delete(fn);};
export const indicatorEntityId=key=>`indicators:${encodeURIComponent(key)}`;
export function syncableIndicators(ledger,hostTypes=[]){
  const skip=new Set([...HOST_ONLY,...hostTypes]);
  return (Array.isArray(ledger?.natives)?ledger.natives:[]).map(item=>typeof item==='string'?{type:item}:item).filter(item=>item&&typeof item.type==='string'&&!skip.has(item.type)).map(item=>({type:item.type,inputs:structuredClone(item.inputs||{}),hidden:Boolean(item.hidden)}));
}
// Order-insensitive so device-specific pane order cannot bounce updates between devices.
export const indicatorFingerprint=natives=>JSON.stringify((natives||[]).map(item=>stableJSON(item)).sort());
export function indicatorEntity(key,natives){return {id:indicatorEntityId(key),kind:'indicators',scope:'indicators',deleted:false,value:{version:1,natives:structuredClone(natives)}};}
// Merge a remote indicator list into a local ledger without touching local pane sizes.
export function mergeIndicatorLedger(local,natives,hostTypes=[]){
  const skip=new Set([...HOST_ONLY,...hostTypes]),kept=(local?.natives||[]).map(item=>typeof item==='string'?{type:item}:item).filter(item=>skip.has(item?.type));
  return {...(local||{}),natives:[...structuredClone(natives),...kept]};
}
