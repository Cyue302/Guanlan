import {accountStorage,flushAccountStorage} from './account-storage.js';
import {vaultSession} from './vault-session.js';
import {preparePrompt} from './ai-prompt.js';
import {createMarketNews} from '../market-news.mjs';
import {searchOriginalArticles,articleAnalysisPrompt} from '../news-analysis.mjs';
import {parseRangeAnalysis} from '../range-analysis.mjs';
import {fetchNewsPage} from './mobile-article.js';
const KEY='guanlan.mobile.ai.v1',defaults={provider:'chatgpt',timeoutSeconds:120,rangeTimeoutSeconds:300,chatgpt:{model:''},api:{model:'',format:'responses',baseUrl:'https://api.openai.com/v1',apiKey:''}};
const copy=structuredClone;
export function parseMobileAIResponse(raw,format){
 let value;if(format==='sse'){
  let completed=null;
  for(const event of raw.split(/\r?\n\r?\n/)){const payload=event.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n');if(!payload||payload==='[DONE]')continue;const item=JSON.parse(payload);if(['error','response.failed','response.incomplete'].includes(item.type))throw Error('模型请求未完整完成');if(item.type==='response.completed')completed=item.response;}
  if(!completed)throw Error('模型响应流未返回完成事件');value=completed;
 }else value=JSON.parse(raw);
 const text=format==='gemini'?value.candidates?.[0]?.content?.parts?.map(p=>p.text||'').join(''):format==='chat-completions'?value.choices?.[0]?.message?.content:value.output_text||value.output?.flatMap(o=>o.content||[]).filter(p=>p.type==='output_text').map(p=>p.text).join('\n');
 if(typeof text!=='string'||!text.trim()||text.length>500000)throw Error('模型未返回有效的完整文本');return {text,usage:value.usage||value.usageMetadata||null,model:value.model||value.modelVersion};
}
export function createMobileAI({fetcher,chatgpt,storage=accountStorage,flush=flushAccountStorage,owner=vaultSession,maxConcurrent=2,searchNews,readArticlePage,searchOriginals=searchOriginalArticles}){
 const jobs=new Map(),controllers=new Set();let generation=0;const newsService=createMarketNews({fetcher});
 function settings(){try{const saved=JSON.parse(storage.getItem(KEY)||'{}');return {...copy(defaults),...saved,api:{...defaults.api,...saved.api},chatgpt:{...defaults.chatgpt,...saved.chatgpt}};}catch{return copy(defaults);}}
 function publicSettings(){const s=settings();s.api.hasKey=!!s.api.apiKey;delete s.api.apiKey;return s;}
 async function save(patch){const s=settings();if(patch.provider!==undefined){if(!['chatgpt','api'].includes(patch.provider))throw Error('支持 ChatGPT 官方授权和 API');s.provider=patch.provider;}
  for(const name of ['timeoutSeconds','rangeTimeoutSeconds'])if(patch[name]!==undefined){const n=patch[name];if(!Number.isInteger(n)||n<10||n>900)throw Error('超时须为 10–900 秒');s[name]=n;}
  for(const name of ['chatgpt','api'])if(patch[name]?.model!==undefined){if(typeof patch[name].model!=='string'||patch[name].model.length>160)throw Error('模型 ID 无效');s[name].model=patch[name].model.trim();}
  const api=patch.api;if(api){if(api.baseUrl!==undefined){const u=new URL(api.baseUrl);if((u.protocol!=='https:'&&!(u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)))||u.username||u.password||u.search||u.hash)throw Error('请填写 HTTPS API 地址；本机服务可用 localhost HTTP');const next=u.href.replace(/\/$/,'');if(next!==s.api.baseUrl&&!api.apiKey&&!api.clearKey)throw Error('更换 API 地址时请重新填写密钥或勾选清除密钥');s.api.baseUrl=next;}
   if(api.format!==undefined){if(!['responses','chat-completions','gemini'].includes(api.format))throw Error('不支持的 API 协议');s.api.format=api.format;}
   if(api.clearKey)s.api.apiKey='';else if(api.apiKey){if(typeof api.apiKey!=='string'||api.apiKey.length>8192||/[\r\n\0]/.test(api.apiKey))throw Error('API Key 格式无效');s.api.apiKey=api.apiKey.trim();}}
  storage.setItem(KEY,JSON.stringify(s));await flush();return publicSettings();
 }
 async function authorized(provider,snapshot=settings()){if(!['chatgpt','api'].includes(provider))throw Error('不支持此 AI 提供方');if(provider==='chatgpt')return {baseUrl:'https://api.openai.com/v1',format:'sse',key:await chatgpt.access()};const s=snapshot.api;return {...s,key:s.apiKey};}
 async function remote(config,suffix,body,{signal,timeout=30000}={}){const c=new AbortController();controllers.add(c);const headers={'Content-Type':'application/json',...(config.format==='gemini'?{'x-goog-api-key':config.key}:config.key?{Authorization:'Bearer '+config.key}:{})};try{const r=await fetcher(config.baseUrl+suffix,{method:body?'POST':'GET',headers,...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.any([c.signal,signal||AbortSignal.timeout(timeout)]),nativeTimeout:timeout,maxBytes:8*1024*1024});if(!r.ok){let detail='';try{const error=await r.json();detail=String(error.error?.message||error.detail||'').slice(0,600).replaceAll(config.key||'\0','[已隐藏]');}catch{}throw Error(`模型服务返回 HTTP ${r.status}${detail?'：'+detail:''}${[401,403].includes(r.status)?'，请检查授权或密钥':r.status===429?'，请检查额度或稍后重试':''}`);}const text=await r.text();if(new TextEncoder().encode(text).length>8*1024*1024)throw Error('模型响应过大');return new Response(text,{status:r.status,headers:r.headers});}finally{controllers.delete(c);}}
 async function models(provider){const config=await authorized(provider),r=await remote(config,'/models'),v=await r.json();const list=config.format==='gemini'?v.models?.filter(m=>m.supportedGenerationMethods?.includes('generateContent')).map(m=>({id:m.name.replace(/^models\//,''),name:m.displayName||m.name})):provider==='chatgpt'?v.models?.filter(m=>m.visibility==='list').map(m=>({id:m.slug,name:m.display_name||m.slug})):v.data?.map(m=>({id:m.id,name:m.id}));if(!Array.isArray(list))throw Error('未取得有效模型列表，可在 API 设置中输入模型 ID');return list;}
 function visible(j){const {controller,promise,...value}=j;return value;}
 async function start(input){if([...jobs.values()].filter(j=>j.state==='running').length>=maxConcurrent)throw Error('已有两个研究任务，请等待或取消');const user=owner(),ticket=generation,s=settings(),provider=input.provider||s.provider;if(!['chatgpt','api'].includes(provider))throw Error('不支持此 AI 提供方');const model=input.model||s[provider].model;if(!model)throw Error('请先选择模型');let prompt=preparePrompt(input.prompt,input.context,input.test===true);const context=input.context,range=!input.test&&context?.kind==='chart-range';const controller=new AbortController(),job={id:crypto.randomUUID(),provider,model,state:'running',createdAt:Date.now(),test:!!input.test,progress:'正在调用模型',controller};jobs.set(job.id,job);while(jobs.size>30){const old=[...jobs].find(([,j])=>j.state!=='running');if(!old)break;jobs.delete(old[0]);}
  const duration=(range?s.rangeTimeoutSeconds:s.timeoutSeconds)*1000,timer=setTimeout(()=>controller.abort(),duration);
  job.promise=(async()=>{try{const config=await authorized(provider,s);let news;const onProgress=value=>job.progress=value;
    if(range){news=await (searchNews||newsService.retrieve)(context,{signal:controller.signal,onProgress});news=await searchOriginals(context,news,{signal:controller.signal,fetcher,readPage:readArticlePage||((url,options)=>fetchNewsPage(url,{...options,fetcher})),onProgress});prompt=articleAnalysisPrompt(context,news,input.prompt);}
    controller.signal.throwIfAborted();const format=config.format;const body=format==='gemini'?{contents:[{role:'user',parts:[{text:prompt}]}]}:['responses','sse'].includes(format)?{model,input:[{role:'user',content:prompt}],store:false,stream:format==='sse'}:{model,messages:[{role:'user',content:prompt}],stream:false};
    const suffix=format==='gemini'?'/models/'+encodeURIComponent(model)+':generateContent':['responses','sse'].includes(format)?'/responses':'/chat/completions';
    const response=await remote(config,suffix,body,{signal:controller.signal,timeout:duration});let result=parseMobileAIResponse(await response.text(),format);controller.signal.throwIfAborted();
    if(ticket!==generation||owner()!==user)throw Error('账户已锁定，研究已取消');
    if(news)result={...result,...parseRangeAnalysis(result.text,news,context,{visitedURLs:new Set(news.articles.map(a=>a.url)),requireFullText:true})};
    job.result={...result,provider,model:result.model||model,generatedAt:new Date().toISOString(),kind:'ai-generated',contextProvided:!!context};job.state='completed';job.progress='研究完成';
   }catch(e){job.state=controller.signal.aborted?'cancelled':'failed';job.error={message:controller.signal.aborted?'研究已取消或超时':e.message};}finally{clearTimeout(timer);job.finishedAt=Date.now();}})();return visible(job);
 }
 async function request(path,method,body={}){
  const route=path.replace('/api/ai','');if(route==='/settings')return {ok:true,settings:method==='PATCH'?await save(body):publicSettings()};
  if(route==='/login'){if(body.provider&&body.provider!=='chatgpt')throw Error('此提供方不支持账户登录');return {ok:true,login:await chatgpt.start()};}if(route==='/login/status')return {ok:true,login:await chatgpt.poll()};if(route==='/logout'){await chatgpt.logout();return {ok:true};}
  if(route==='/login/cancel'){await chatgpt.cancel();return {ok:true};}
  if(route.startsWith('/models/'))return {ok:true,models:await models(route.split('/').at(-1))};
  if(/^\/providers\/(chatgpt|api)\/status$/.test(route)){const provider=route.split('/')[2];if(provider==='api')return {ok:true,status:{available:true,authenticated:null,models:[],message:'请运行真实连接测试'}};const state=chatgpt.status();return {ok:true,status:{available:true,authenticated:state.sharing,...state,models:state.sharing?await models(provider):[]}};}
  if(route==='/jobs'&&method==='POST')return {ok:true,job:await start(body)};
  if(route.startsWith('/jobs/')){const job=jobs.get(route.split('/').at(-1));if(!job)throw Error('研究任务不存在');if(method==='DELETE'){job.controller.abort();await job.promise;}return {ok:true,job:visible(job)};}
  throw Error('不支持的 AI 操作');
 }
 return {request,save,settings:publicSettings,start,models,get:id=>{const j=jobs.get(id);if(!j)throw Error('研究任务不存在');return visible(j);},wait:async id=>{const j=jobs.get(id);if(!j)throw Error('研究任务不存在');await j.promise;return visible(j);},async close(){generation++;for(const job of jobs.values())job.controller.abort();for(const c of controllers)c.abort();await chatgpt.close();await Promise.allSettled([...jobs.values()].map(j=>j.promise));jobs.clear();}};
}
