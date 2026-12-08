import {accountStorage as localStorage} from './account-storage.js';
export const key='guanlan.marketRefresh.v1';
export const REFRESH_DEFAULTS={binance:10,tradingview:10,eastmoney:60,yahoo:60,custom:30};
let globalRefreshOverride=null;
export function setGlobalRefreshSeconds(seconds){
 if(seconds===null||seconds===undefined){globalRefreshOverride=null;return null;}
 const n=Number(seconds);
 if(!Number.isFinite(n)||(n!==0&&(n<1||n>3600)))return globalRefreshOverride;
 globalRefreshOverride=n;return globalRefreshOverride;
}
export function getGlobalRefreshSeconds(){return globalRefreshOverride;}
export function refreshSeconds(source,declared=0,storage=localStorage){let saved={};try{saved=JSON.parse(storage.getItem(key)||'{}');}catch{}const type=source?.startsWith('custom_')?'custom':source;
 const floor=type==='yahoo'?60:type==='eastmoney'?30:type==='custom'?Math.max(5,Number(declared)||5):5;
 return Math.max(floor,Math.min(300,Number(saved[type])||REFRESH_DEFAULTS[type]||10));}
export function effectiveRefreshSeconds(source,declared=0){
 if(globalRefreshOverride===0)return Infinity;
 if(globalRefreshOverride!==null){const type=source?.startsWith('custom_')?'custom':source;const floor=type==='eastmoney'?30:type==='yahoo'?60:type==='custom'?Math.max(5,Number(declared)||5):5;return Math.max(floor,Math.min(3600,globalRefreshOverride));}
 return refreshSeconds(source,declared);
}
export function saveRefreshSettings(values,storage=localStorage){const clean={};for(const id of Object.keys(REFRESH_DEFAULTS))clean[id]=Math.max(id==='yahoo'?60:id==='eastmoney'?30:5,Math.min(300,Number(values[id])||REFRESH_DEFAULTS[id]));storage.setItem(key,JSON.stringify(clean));return clean;}
const proxyKey='guanlan.acceptedProxyMappings.v1';
export function proxyAccepted(asset,source,storage=localStorage){try{return JSON.parse(storage.getItem(proxyKey)||'[]').includes(`${asset}:${source}`);}catch{return false;}}
export function acceptProxy(asset,source,storage=localStorage){let items=[];try{items=JSON.parse(storage.getItem(proxyKey)||'[]');}catch{}storage.setItem(proxyKey,JSON.stringify([...new Set([...items,`${asset}:${source}`])]));}
