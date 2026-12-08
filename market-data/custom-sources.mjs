import { isWorkspaceOrigin } from '../request-access.mjs';
import {readFile,writeFile,mkdir,rename,chmod} from '../vault-files.mjs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
import {MarketError} from './common.mjs';
import {normalizeCustomConfig} from './custom-provider.mjs';
import {createCustomSourceCore} from './custom-source-core.mjs';

const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dataRoot=process.env.GUANLAN_DATA_DIR||path.join(root,'data');
export function createCustomSourceService({storagePath=path.join(dataRoot,'custom-sources.json'),keyPath=path.join(dataRoot,'custom-sources.key'),fetcher=fetch,onChange=()=>{}}={}){
  let key;
  async function load(){let records=[];
    try{const value=JSON.parse(await readFile(storagePath,'utf8'));if(value.version!==1||!Array.isArray(value.sources))throw Error();records=value.sources;for(const r of records){const normalized=normalizeCustomConfig(r,r.id);r.timeframes=normalized.timeframes;}}catch(e){if(e.code!=='ENOENT')throw new MarketError('CUSTOM_STORAGE','第三方配置文件无法读取；未覆盖已有文件');}
    try{key=await readFile(keyPath);if(key.length!==32)throw Error();}catch(e){if(e.code!=='ENOENT')throw new MarketError('CUSTOM_STORAGE','本机密钥文件无效');if(records.some(r=>r.sealedSecret))throw new MarketError('CUSTOM_STORAGE','本机加密密钥缺失，不能解密已有来源');}
    return records;
  }
  async function ensureKey(){if(key)return key;await mkdir(path.dirname(keyPath),{recursive:true,mode:0o700});const value=randomBytes(32);try{await writeFile(keyPath,value,{flag:'wx',mode:0o600});key=value;}catch(e){if(e.code!=='EEXIST')throw e;key=await readFile(keyPath);if(key.length!==32)throw new MarketError('CUSTOM_STORAGE','本机密钥文件无效');}return key;}
  async function seal(secret){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',await ensureKey(),iv),encrypted=Buffer.concat([cipher.update(secret,'utf8'),cipher.final()]);return {iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:encrypted.toString('base64')};}
  function unseal(record){if(!record.sealedSecret)return '';try{const d=createDecipheriv('aes-256-gcm',key,Buffer.from(record.sealedSecret.iv,'base64'));d.setAuthTag(Buffer.from(record.sealedSecret.tag,'base64'));return Buffer.concat([d.update(Buffer.from(record.sealedSecret.data,'base64')),d.final()]).toString('utf8');}catch{throw new MarketError('CUSTOM_STORAGE','无法解密此来源密钥，请重新输入');}}
  async function saveRecords(next){await mkdir(path.dirname(storagePath),{recursive:true,mode:0o700});const temp=`${storagePath}.${randomBytes(5).toString('hex')}.tmp`;await writeFile(temp,JSON.stringify({version:1,sources:next},null,2),{mode:0o600});await rename(temp,storagePath);await chmod(storagePath,0o600);}
  const core=createCustomSourceCore({load,saveRecords,seal,unseal,createID:()=>`custom_${randomBytes(8).toString('hex')}`,fetcher,onChange});
  const {list,save,remove,test}=core;
  async function handle(req,res,url){
    if(url.pathname!=='/api/data-sources'&&!url.pathname.startsWith('/api/data-sources/'))return false;
    const reply=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));};
    try{
      const parts=url.pathname.split('/').filter(Boolean),id=parts[2],action=parts[3];if(parts.length>4||(id&&!/^custom_[a-f0-9]{16}$/.test(id)))throw new MarketError('CUSTOM_ROUTE','无效数据源地址',404);
      if(req.method==='GET'&&!action){const items=await list();const source=id?items.find(r=>r.id===id):null;if(id&&!source)throw new MarketError('CUSTOM_NOT_FOUND','来源不存在',404);reply(200,id?{ok:true,source}:{ok:true,sources:items});return true;}
      if(!isWorkspaceOrigin(req)||!String(req.headers['content-type']||'').startsWith('application/json'))throw new MarketError('CUSTOM_ORIGIN','配置操作仅接受当前工作台的 JSON 请求',403);
      let text='';req.setEncoding?.('utf8');for await(const chunk of req){text+=chunk;if(text.length>64000)throw new MarketError('CUSTOM_SIZE','配置请求过大',413);}let body;try{body=JSON.parse(text||'{}');}catch{throw new MarketError('CUSTOM_CONFIG','请求不是有效 JSON',400);}
      if(req.method==='POST'&&!id){reply(201,{ok:true,source:await save(body)});return true;}
      if(req.method==='PUT'&&id&&!action){reply(200,{ok:true,source:await save(body,id)});return true;}
      if(req.method==='DELETE'&&id&&!action){reply(200,await remove(id));return true;}
      if(req.method==='POST'&&id&&action==='test'){const controller=new AbortController();const abort=()=>{if(!res.writableEnded)controller.abort();};res.on('close',abort);try{reply(200,await test(id,{...body,signal:controller.signal}));}finally{res.off('close',abort);}return true;}
      throw new MarketError('METHOD_NOT_ALLOWED','不支持此操作',405);
    }catch(error){reply(error.status||500,{ok:false,error:{code:error.code||'CUSTOM_STORAGE',message:error instanceof MarketError?error.message:'第三方配置操作失败，未返回内部路径或上游敏感正文'}});}return true;
  }
  return {...core,handle};
}
export const customSources=createCustomSourceService();
export const handleDataSourceRequest=(req,res,url)=>customSources.handle(req,res,url);
