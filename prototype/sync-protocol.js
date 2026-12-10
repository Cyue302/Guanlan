export const SYNC_VERSION=1;
export const MAX_WORKSPACE_BYTES=64*1024*1024;
export const stableJSON=value=>JSON.stringify(value,(_key,item)=>_key==='_analysisScope'?undefined:item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
export const clone=value=>structuredClone(value);
export function validEntity(entity){
  if(!entity||!['drawing','note','watchlist','indicators'].includes(entity.kind)||typeof entity.id!=='string'||!/^[a-zA-Z0-9_.:@%-]{1,500}$/.test(entity.id)||typeof entity.scope!=='string'||entity.scope.length>500||typeof entity.deleted!=='boolean')throw Error('同步记录格式无效');
  if(!entity.deleted&&(!entity.value||typeof entity.value!=='object'||Array.isArray(entity.value)))throw Error('同步内容不能为空');
  const text=JSON.stringify(entity.value);if(new TextEncoder().encode(text||'').length>4_000_000)throw Error('单项同步内容超过 4 MB');
  return entity;
}
export function drawingScope(asset,timeframe,source='auto'){return `${encodeURIComponent(asset)}:all:${encodeURIComponent(source)}`;}
export function drawingEntity(scope,drawing){return {id:`drawing:${encodeURIComponent(scope)}:${encodeURIComponent(drawing.id)}`,kind:'drawing',scope,value:clone(drawing),deleted:false};}

