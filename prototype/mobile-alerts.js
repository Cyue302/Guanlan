import {createAlertEngine} from './alert-engine.js';
import {accountStorage,flushAccountStorage} from './account-storage.js';
import {vaultSession} from './vault-session.js';
const KEY='guanlan.mobile.alerts.v1';
export function createMobileAlerts({market,notifications,visibility=globalThis.document}){
 let engine=null,owner=null,transition=Promise.resolve(),preparing=null,closing=null,generation=0;
 const scope='本机解锁且应用在前台时检查；后台或锁定期间暂停，返回后检查最新报价，不补造错过的触发';
 function close(){
  if(closing)return closing;
  generation++;const old=engine,previous=owner;engine=null;
  // Drain accepted writes while their owner is still unlocked. New requests
  // wait for this barrier and cannot restart an engine during shutdown.
  const task=(async()=>{try{await old?.stop();}finally{if(owner===previous)owner=null;}})().finally(()=>{if(closing===task)closing=null;});
  closing=task;return task;
 }
 async function prepare(){
  if(closing)throw Error('账户正在锁定');
  const user=vaultSession();if(!user)throw Error('请先解锁账户');
  if(owner!==user){const ticket=generation,old=engine;engine=null;await old?.stop();if(ticket!==generation||vaultSession()!==user)throw Error('账户已锁定');owner=user;const guard=()=>{if(vaultSession()!==user||owner!==user)throw Error('账户已锁定');};
   const service=createAlertEngine({scope,
    load:async()=>{guard();return JSON.parse(accountStorage.getItem(KEY)||'{}');},
    persist:async value=>{guard();accountStorage.setItem(KEY,JSON.stringify(value));await flushAccountStorage();},
    getMarketCatalog:()=>market.request('/api/market/catalog'),
    fetchMarketBars:({signal,...input})=>market.request('/api/market/bars',new URLSearchParams(input),{signal}),
    onEvent:async event=>{guard();if((await notifications.checkPermissions()).display!=='granted')return;guard();await notifications.schedule({notifications:[{id:Math.floor(Math.random()*2147483646)+1,title:'观澜价格提醒',body:`${event.asset} · ${event.price} · ${event.source}`,extra:{alertId:event.alertId}}]});},
   });engine=service;await service.ready;
   if(ticket!==generation||engine!==service||vaultSession()!==user){await service.stop();throw Error('账户已锁定');}
   if(visibility?.visibilityState!=='hidden')service.start();else await service.stop();
  }return engine;
 }
 function ensure(){if(preparing)return preparing;const task=prepare().finally(()=>{if(preparing===task)preparing=null;});preparing=task;return task;}
 const changed=()=>{transition=transition.catch(()=>{}).then(async()=>{if(!engine)return;if(visibility.visibilityState==='hidden')await engine.stop();else if(vaultSession()===owner)engine.start();});};
 visibility?.addEventListener('visibilitychange',changed);
 return {async request(path,method,input){const service=await ensure();if(method==='POST'){const permission=await notifications.checkPermissions();if(permission.display==='prompt'||permission.display==='prompt-with-rationale')await notifications.requestPermissions();}if(service!==engine||vaultSession()!==owner)throw Error('账户已锁定');return service.request(method,path,input);},close,async dispose(){visibility?.removeEventListener('visibilitychange',changed);await transition.catch(()=>{});await close();}};
}
