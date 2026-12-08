import {isWorkspaceOrigin} from './request-access.mjs';
import {readFile,writeFile,mkdir,rename,rm} from './vault-files.mjs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createAlertEngine} from './prototype/alert-engine.js';
export {reconcileAlertBasis,alertReached} from './prototype/alert-engine.js';

export function createAlertService({authorizeBearer=()=>false,storagePath=path.resolve(process.env.GUANLAN_DATA_DIR||'data','alerts.json'),...options}){
 const service=createAlertEngine({...options,
  load:async()=>{try{return JSON.parse(await readFile(storagePath,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;return {}; }},
  persist:async value=>{await mkdir(path.dirname(storagePath),{recursive:true,mode:0o700});const temp=`${storagePath}.${randomUUID()}.tmp`;try{await writeFile(temp,JSON.stringify(value),{mode:0o600,flag:'wx'});await rename(temp,storagePath);}finally{await rm(temp,{force:true}).catch(()=>{});}},
 });
 async function handle(req,res,url){
  if(!/^\/api\/alerts(?:\/|$)/.test(url.pathname))return false;
  const bearer=authorizeBearer(req);if(bearer&&req.headers.origin)res.setHeader('Access-Control-Allow-Origin',req.headers.origin);
  let result;
  try{
   if(req.method!=='GET'&&!bearer&&!isWorkspaceOrigin(req))result={status:403,data:{ok:false,error:{message:'仅接受当前工作台操作'}}};
   else if(['POST','PATCH'].includes(req.method)&&!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))result={status:415,data:{ok:false,error:{message:'请求必须为 JSON'}}};
   else{let input={};if(['POST','PATCH'].includes(req.method)){let text='';req.setEncoding?.('utf8');for await(const chunk of req){text+=chunk;if(Buffer.byteLength(text)>16384)throw Error('请求过大');}input=JSON.parse(text||'{}');if(!input||typeof input!=='object'||Array.isArray(input))throw Error('请求 JSON 无效');}result=await service.request(req.method,url.pathname,input);}
  }catch(e){result={status:400,data:{ok:false,error:{message:e.message}}};}
  res.writeHead(result.status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(result.data));return true;
 }
 return {...service,handle};
}
