// Only called with --self-test, using an isolated --data-dir supplied by the
// packaging checks. A second launch must bypass the deliberately stale page
// while retaining both DOM storage and IndexedDB.
async function checkUpgradeStorage(window){
  return window.webContents.executeJavaScript(`(async()=>{
    const marker='desktop-upgrade-check',oldCache='desktop-upgrade-old-page';
    const {accountStorage,flushAccountStorage}=await import('./account-storage.js');
    const hadMarker=accountStorage.getItem(marker)==='saved';
    const keys=await caches.keys();
    if(keys.includes(oldCache))throw Error('旧页面 Cache Storage 未清除');
    const registrations=await navigator.serviceWorker.getRegistrations();
    if(registrations.length)throw Error('桌面版仍注册了页面缓存 Service Worker');
    if(keys.some(key=>key.startsWith('guanlan-app-')))throw Error('桌面版仍重复缓存了内置页面');
    const {openLocalStore}=await import('./local-store.js');
    const store=await openLocalStore(marker);
    const note=await store.read('entities','note'),drawing=await store.read('entities','drawing');
    if(hadMarker&&(note?.body!=='保留笔记'||drawing?.points?.[0]?.price!==123))
      throw Error('启动缓存清理丢失 IndexedDB 资料');
    if(!hadMarker&&(note||drawing))throw Error('启动缓存清理丢失 localStorage');
    await store.write([
      {store:'entities',key:'note',value:{body:'保留笔记'}},
      {store:'entities',key:'drawing',value:{points:[{time:1700000000,price:123}]}}
    ]);store.close();accountStorage.setItem(marker,'saved');await flushAccountStorage();
    const registration=await navigator.serviceWorker.register('/desktop-upgrade-check.js',{scope:'/'});
    const worker=registration.installing||registration.waiting||registration.active;
    if(worker.state!=='activated')await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('测试 Service Worker 激活超时')),20000);
      const activate=()=>{if(worker.state==='installed')worker.postMessage({type:'ACTIVATE'});
        if(worker.state==='activated'){clearTimeout(timer);worker.removeEventListener('statechange',activate);resolve();}
        if(worker.state==='redundant'){clearTimeout(timer);reject(Error('测试 Service Worker 被替换'));}};
      worker.addEventListener('statechange',activate);activate();
    });
    const stale=new Response('<html><body>Old desktop page: must never load again</body></html>',{headers:{'Content-Type':'text/html'}});
    for(const name of await caches.keys())if(name.startsWith('guanlan-app-'))
      await (await caches.open(name)).put('https://guanlan.invalid/index.html',stale.clone());
    await (await caches.open(oldCache)).put('https://guanlan.invalid/old-page',stale.clone());
    return {oldPageCacheCleared:true,oldWorkerCleared:true,noRedundantDesktopCache:true,localStorageRestored:hadMarker,indexedDBRestored:!!note&&!!drawing,stalePageSeeded:true};
  })()`);
}
async function checkSettingsNavigation(window){
  return window.webContents.executeJavaScript(`(async()=>{
    const pause=()=>new Promise(resolve=>setTimeout(resolve,60));
    document.querySelector('#settings').click();
    const visited=[];
    for(let round=0;round<3;round++)for(const name of ['account','ai','appearance','interaction','data','sync','workspace']){
      document.querySelector('[data-settings-tab="'+name+'"]').click();await pause();
      const host=document.querySelector('#settings-section'),root=host.shadowRoot||host;
      if(!root.textContent.trim()||!root.querySelector('button,input,select'))throw Error('设置标签为空：'+name);
      if(name!=='ai'&&host.shadowRoot)throw Error('旧 AI ShadowRoot 隐藏其他标签');
      visited.push(name);
    }
    document.querySelector('#utility-dialog [data-close]').click();
    const button=document.createElement('button');button.disabled=true;document.body.append(button);
    const disabledCursor=getComputedStyle(button).cursor;button.remove();
    if(disabledCursor==='wait'||disabledCursor==='progress')throw Error('不可用按钮仍显示等待指针');
    return {transitions:visited.length,blankPanels:0,disabledCursor};
  })()`);
}
async function unlockTestAccount(window,credentials){
  return window.webContents.executeJavaScript(`(async()=>{
    const credentials=${JSON.stringify(credentials)},pause=()=>new Promise(r=>setTimeout(r,100));
    const until=async fn=>{const deadline=Date.now()+30000;while(!fn()){if(Date.now()>deadline)throw Error('账户自检登录超时');await pause();}};
    await until(()=>document.querySelector('#account-mode'));
    const status=await(await fetch('/api/accounts/status')).json(),mode=document.querySelector('#account-mode');
    mode.value=status.configured?'login':'register';mode.dispatchEvent(new Event('change'));
    document.querySelector('#account-username').value=credentials.username;
    document.querySelector('#account-password').value=credentials.password;
    document.querySelector('#account-confirmation').value=credentials.password;
    document.querySelector('#account-gate form').requestSubmit();
    if(!status.configured){await until(()=>document.querySelector('#recovery-confirm'));const ack=document.querySelector('#recovery-confirm');ack.checked=true;ack.dispatchEvent(new Event('change'));document.querySelector('#continue-account').click();}
    await until(()=>document.querySelector('#web-logout:not([hidden])'));
  })()`);
}
async function accountJSON(window,route,body){
  return window.webContents.executeJavaScript(`(async()=>{
    const route=${JSON.stringify(route)},body=${JSON.stringify(body??null)};
    const response=await fetch(route,{method:body?'POST':'GET',...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(45000)});
    const result=await response.json();if(!response.ok||!result.ok)throw Error(result.error?.message||'HTTP '+response.status);return result;
  })()`);
}
// Served only in --self-test mode (which requires an isolated data directory).
// Seed a real old worker to verify next-launch cleanup, without precaching the
// entire application again as a side effect of the test itself.
function legacyWorkerResponse(){return new Response("self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));",{headers:{'Content-Type':'text/javascript','Cache-Control':'no-store'}});}
module.exports={checkUpgradeStorage,checkSettingsNavigation,unlockTestAccount,accountJSON,legacyWorkerResponse};
