import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {readFile,writeFile,rename,mkdir,rm,chmod} from './vault-files.mjs';
import {isWorkspaceOrigin} from './request-access.mjs';
import {createMobileAI} from './prototype/mobile-ai.js';
import {createMobileChatGPT} from './prototype/mobile-chatgpt.js';
import {createChatGPTLoopback} from './chatgpt-loopback.mjs';
import {fetchNewsPage} from './article-evidence.mjs';

export class AIError extends Error{constructor(code,message,status=400){super(message);this.code=code;this.status=status;}}
export function createAIService({storagePath=process.env.GUANLAN_AI_CONFIG||path.join(os.homedir(),'.guanlan','ai.json'),fetcher=fetch,maxConcurrent=3,searchNews,readArticlePage=fetchNewsPage,searchOriginals,bridge=createChatGPTLoopback()}={}){
 let records={},closed=false,chain=Promise.resolve();const identity={};
 const ready=readFile(storagePath,'utf8').then(text=>{const saved=JSON.parse(text);if(saved.format==='guanlan-ai-store-v2')records=saved.records;else throw Error('Unsupported AI configuration format');}).catch(e=>{if(e.code!=='ENOENT')throw e;});
 function persist(){const data=JSON.stringify({format:'guanlan-ai-store-v2',records});chain=chain.catch(()=>{}).then(async()=>{await mkdir(path.dirname(storagePath),{recursive:true,mode:0o700});const temp=storagePath+'.'+randomUUID()+'.tmp';try{await writeFile(temp,data,{mode:0o600,flag:'wx'});await rename(temp,storagePath);await chmod(storagePath,0o600);}finally{await rm(temp,{force:true});}});return chain;}
 const storage={getItem:key=>records[key]??null,setItem(key,value){records[key]=value;void persist().catch(()=>{});},removeItem(key){delete records[key];void persist().catch(()=>{});}};
 const flush=()=>chain,owner=()=>closed?null:identity;
 const chatgpt=createMobileChatGPT({bridge,fetcher,storage,flush,owner,hostStorage:storage});
 const ai=createMobileAI({fetcher,chatgpt,storage,flush,owner,maxConcurrent,searchNews,readArticlePage,searchOriginals});
 async function request(route,method='GET',body={}){await ready;if(closed)throw new AIError('CLOSED','AI 服务已停止',503);const result=await ai.request('/api/ai'+route,method,body);if(route==='/login'){result.login.url=bridge.authorizationURL;result.login.callbackPort=bridge.callbackPort;}return result;}
 const invoke=fn=>async(...args)=>{await ready;if(closed)throw new AIError('CLOSED','AI 服务已停止',503);return fn(...args);};
 async function handle(req,res,url){
  if(!/^\/api\/ai(?:\/|$)/.test(url.pathname))return false;
  try{
   if(!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(req.headers.host||'')||!isWorkspaceOrigin(req))throw new AIError('FORBIDDEN','不允许跨站 AI 请求',403);
   const route=url.pathname.slice('/api/ai'.length),method=req.method;
   const allowed=method==='GET'?/^\/(settings|login\/status|models\/(chatgpt|api)|providers\/(chatgpt|api)\/status|jobs\/[a-f0-9-]+)$/:method==='POST'?/^\/(login|login\/cancel|logout|jobs)$/:method==='PATCH'?/^\/settings$/:method==='DELETE'?/^\/jobs\/[a-f0-9-]+$/:null;
   if(!allowed?.test(route))throw new AIError('NOT_FOUND','AI 接口不存在',404);
   let body={};if(['PATCH','POST'].includes(method)){if(!/^application\/json\b/.test(req.headers['content-type']||''))throw new AIError('INVALID_CONTENT_TYPE','请使用 JSON 请求',415);let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>300000)throw new AIError('BODY_LIMIT','请求过大',413);}try{body=JSON.parse(raw);}catch{throw new AIError('INVALID_JSON','JSON 格式无效');}}
   const result=await request(route,method,body);res.writeHead(route==='/jobs'&&method==='POST'?202:200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(result));
  }catch(e){res.writeHead(e.status||400,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({ok:false,error:{code:e.code||'AI_FAILED',message:e.message}}));}return true;
 }
 return {handle,request,settings:invoke(ai.settings),save:invoke(ai.save),start:invoke(ai.start),get:ai.get,wait:ai.wait,cancel:async id=>(await request('/jobs/'+id,'DELETE')).job,status:async id=>(await request('/providers/'+id+'/status')).status,modelsAPI:()=>ai.models('api'),async close(){if(closed)return;closed=true;await ai.close();await chain;records={};}};
}
