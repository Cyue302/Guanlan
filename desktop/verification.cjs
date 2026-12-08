const {BrowserWindow,session,app}=require('electron');
const {randomUUID}=require('node:crypto');
const allowedHosts=new Set(['www.tradingview.com','cn.tradingview.com','auth.tradingview.com']);
const names=new Set(['sessionid','sessionid_sign','device_t','csrftoken']);
function official(value){try{const u=new URL(value);return u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&allowedHosts.has(u.hostname);}catch{return false;}}
function createVerificationWindows(getParent){
  const windows=new Map();
  const cleaning=new Set();
  function dispose(handle,item){
    if(item.cleanup)return item.cleanup;windows.delete(handle);item.closed=true;
    item.session.webRequest.onCompleted(null);
    const task=item.session.clearStorageData();item.cleanup=task;cleaning.add(task);task.then(()=>cleaning.delete(task),()=>cleaning.delete(task));return task;
  }
  async function close(handle){const item=windows.get(handle);if(!item)return;if(!item.window.isDestroyed())item.window.close();await dispose(handle,item);}
  async function handle(action,input){
    if(action==='open'){
      if(!/^[a-z][a-z0-9_-]{0,39}$/.test(input.factor)||!Array.isArray(input.cookies))throw Error('验证请求无效');
      const handle=randomUUID(),ses=session.fromPartition(`tv-verification-${handle}`,{cache:false});
      ses.setUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 TVDesktop/3.4.1');
      ses.setPermissionRequestHandler((_webContents,_permission,callback)=>callback(false));
      try{for(const c of input.cookies){const domain=c.domain?.replace(/^\./,'');if(!names.has(c.name)||!['tradingview.com',...allowedHosts].includes(domain))throw Error('验证会话域无效');await ses.cookies.set({url:`https://${domain}${c.path||'/'}`,name:c.name,value:c.value,domain:c.domain,path:c.path||'/',secure:true,httpOnly:true,...(Number.isFinite(c.expires)&&c.expires>0?{expirationDate:c.expires}:{})});}}
      catch(error){await ses.clearStorageData();throw error;}
      const window=new BrowserWindow({title:'TradingView 二次验证',width:650,height:760,show:false,parent:getParent(),webPreferences:{session:ses,nodeIntegration:false,contextIsolation:true,sandbox:true}});
      const item={window,session:ses,version:0,closed:false};windows.set(handle,item);
      const focus=()=>{if(window.isDestroyed())throw Error('验证窗口已关闭，请重新登录');if(window.isMinimized())window.restore();window.show();app.focus({steal:true});window.focus();};
      item.focus=focus;window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
      window.webContents.on('will-navigate',(event,url)=>{if(!official(url))event.preventDefault();});
      window.webContents.on('will-redirect',(event,url)=>{if(!official(url))event.preventDefault();});
      window.webContents.on('did-navigate',(_event,url)=>{if(official(url)&&new URL(url).pathname==='/')item.version++;});
      ses.webRequest.onCompleted({urls:['https://*.tradingview.com/accounts/two-factor/signin/*']},details=>{if(details.statusCode===200)item.version++;});
      window.on('closed',()=>{void dispose(handle,item).catch(error=>console.warn('验证会话清理失败',error.message));});
      focus();try{await window.loadURL(`https://www.tradingview.com/accounts/two-factor/complete/${input.factor}/`);}catch(error){await close(handle);throw error;}focus();return {handle};
    }
    const item=windows.get(input.handle);if(action==='close'){await close(input.handle);return {closed:true};}if(!item){if(action==='cookies'||action==='status')return {closed:true,version:0,cookies:[]};throw Error('验证窗口已关闭');}
    if(action==='focus'){item.focus();return {focusRequested:true};}
    if(action==='status')return {closed:item.closed,version:item.version};
    if(action==='cookies'){const cookies=item.closed?[]:await item.session.cookies.get({url:'https://www.tradingview.com/'});return {closed:item.closed,version:item.version,cookies:cookies.filter(c=>names.has(c.name)).map(c=>({name:c.name,value:c.value,domain:c.domain,path:c.path,secure:true,httpOnly:true,...(c.expirationDate?{expires:c.expirationDate}:{})}))};}
    throw Error('未知验证窗口操作');
  }
  return {handle,async closeAll(){await Promise.allSettled([...windows.keys()].map(close));await Promise.allSettled([...cleaning]);}};
}
module.exports={createVerificationWindows,official};
