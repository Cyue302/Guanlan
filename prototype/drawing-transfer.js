import {seal,open,vaultContext} from './account-crypto.js';
import {stableJSON,validEntity,drawingEntity} from './sync-protocol.js';
const FORMAT='guanlan-drawings-encrypted-1.0';
function validate(value){
  if(!value||typeof value.assetId!=='string'||typeof value.scope!=='string'||value.scope.split(':')[0]!==encodeURIComponent(value.assetId)||!Array.isArray(value.document?.drawings)||value.document.drawings.length>10000)throw Error('绘图文件格式或品种无效');
  const ids=new Set();
  for(const drawing of value.document.drawings){if(typeof drawing?.id!=='string'||ids.has(drawing.id)||typeof drawing.type!=='string'||!Array.isArray(drawing.anchors))throw Error('绘图对象无效');ids.add(drawing.id);validEntity(drawingEntity(value.scope,drawing));}
  if(JSON.stringify(value).length>16_000_000)throw Error('绘图文件过大');return value;
}
export async function encryptDrawingVersion(version,assetId,session){
  if(!session)throw Error('请先解锁账户');
  const value=validate({assetId,scope:version.key,document:version.document});
  return {format:FORMAT,accountId:session.descriptor.id,box:await seal(session.master,value,vaultContext(session.descriptor.id,FORMAT))};
}
export async function decryptDrawingVersion(file,session){
  if(!session||file?.format!==FORMAT||file.accountId!==session.descriptor.id)throw Error('请使用导出时的同一账户解锁加密绘图');
  return validate(await open(session.master,file.box,vaultContext(session.descriptor.id,FORMAT)));
}
// Preserve newer local objects. Conflicting imports get new IDs, including links
// between the imported drawings; an identical re-import is a no-op.
export function mergeImportedDrawings(existing,incoming){
  const byId=new Map(existing.drawings.map(d=>[d.id,d])),remap=new Map();
  for(const d of incoming.drawings)if(byId.has(d.id)&&stableJSON(byId.get(d.id))!==stableJSON(d))remap.set(d.id,crypto.randomUUID());
  const drawings=structuredClone(existing.drawings);
  for(const original of incoming.drawings){if(byId.has(original.id)&&!remap.has(original.id))continue;const d=structuredClone(original);d.id=remap.get(d.id)||d.id;
    for(const [target,key]of [[d.props,'alertDrawingId'],[d.props?.aiResearch,'drawingId'],[d.props?.event,'drawingId']])if(target&&remap.has(target[key]))target[key]=remap.get(target[key]);
    drawings.push(d);
  }
  return {version:1,drawings};
}
