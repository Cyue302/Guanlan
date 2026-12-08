import {createCustomSourceCore} from '../market-data/custom-source-core.mjs';
import {accountStorage,flushAccountStorage} from './account-storage.js';
import {vaultSession} from './vault-session.js';
const KEY='guanlan.mobile.custom-sources.v1';
export function createMobileCustomSources({fetcher,onChange=()=>{}}){
 let instance=null,owner=null;const controllers=new Set();
 function close(){for(const c of controllers)c.abort();controllers.clear();instance=null;owner=null;}
 function core(){
  const user=vaultSession();if(!user)throw Error('请先解锁账户');if(owner!==user){close();owner=user;
   const guard=()=>{if(owner!==user||vaultSession()!==user)throw Error('账户已锁定');};
   instance=createCustomSourceCore({
    load:async()=>{guard();const rows=JSON.parse(accountStorage.getItem(KEY)||'[]');if(!Array.isArray(rows))throw Error('第三方配置无法读取');return rows;},
    saveRecords:async rows=>{guard();accountStorage.setItem(KEY,JSON.stringify(rows));await flushAccountStorage();guard();},
    // The containing account preferences are encrypted by the shared vault.
    seal:async secret=>secret,unseal:r=>r.sealedSecret||'',createID:()=>`custom_${crypto.randomUUID().replaceAll('-','').slice(0,16)}`,
    fetcher:async(url,options={})=>{guard();const c=new AbortController();controllers.add(c);try{const response=await fetcher(url,{...options,signal:AbortSignal.any([c.signal,...(options.signal?[options.signal]:[])])});guard();return response;}finally{controllers.delete(c);}},onChange,
   });
  }return instance;
 }
 async function request(path,method,body={},signal){
  const parts=path.split('/').filter(Boolean),id=parts[2],action=parts[3];if(parts.length>4||(id&&!/^custom_[a-f0-9]{16}$/.test(id)))throw Error('无效数据源地址');const service=core();
  if(method==='GET'&&!action){const sources=await service.list(),source=id?sources.find(s=>s.id===id):null;if(id&&!source)throw Error('第三方来源不存在');return id?{ok:true,source}:{ok:true,sources};}
  if(method==='POST'&&!id)return {ok:true,source:await service.save(body)};
  if(method==='PUT'&&id&&!action)return {ok:true,source:await service.save(body,id)};
  if(method==='DELETE'&&id&&!action)return service.remove(id);
  if(method==='POST'&&id&&action==='test')return service.test(id,{...body,signal});
  throw Error('不支持的数据源操作');
 }
 return {request,enabled:()=>core().enabled(),fetchBars:(...args)=>core().fetchBars(...args),search:(...args)=>core().search(...args),close};
}
