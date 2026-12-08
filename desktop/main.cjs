const {app,BrowserWindow,protocol,net,utilityProcess,ipcMain,Menu,dialog,shell,screen,session}=require('electron');
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const {createVerificationWindows}=require('./verification.cjs');
const runtimeOptions=require('./runtime-options.cjs').configureRuntime(app);
protocol.registerSchemesAsPrivileged([{scheme:'guanlan',privileges:{standard:true,secure:true,supportFetchAPI:true,allowServiceWorkers:true,stream:true}}]);
app.setName('Guanlan');
const argument=name=>process.argv.find(v=>v.startsWith(`--${name}=`))?.slice(name.length+3);
const customData=argument('data-dir');if(customData){if(!path.isAbsolute(customData))throw Error('data-dir must be absolute');app.setPath('userData',customData);}
const selfTest=argument('self-test');
if(selfTest&&!customData)throw Error('Desktop self-test requires an isolated --data-dir');
let testAccount;
if(selfTest){const f=path.join(customData,'self-test-account.json'),syncFs=require('node:fs');syncFs.mkdirSync(customData,{recursive:true});try{testAccount=JSON.parse(syncFs.readFileSync(f,'utf8'));}catch{testAccount={username:'package-test',password:randomBytes(32).toString('base64url')};syncFs.writeFileSync(f,JSON.stringify(testAccount),{mode:0o600});}}
let mainWindow,backend,backendOrigin,quitting=false,shutdownComplete=false,restarting=false;
const privateToken=randomBytes(32).toString('hex'),origin='guanlan://app',root=path.dirname(__dirname);
const verification=createVerificationWindows(()=>mainWindow);
const startedAt=performance.now();
const report={version:app.getVersion(),platform:process.platform,arch:process.arch,translated:runtimeOptions.translated,versions:process.versions,timings:{},checks:{},errors:[]};
const mark=name=>{report.timings[name]=Math.round(performance.now()-startedAt);};
const log=message=>void fs.appendFile(path.join(app.getPath('userData'),'desktop.log'),`${new Date().toISOString()} ${message}\n`).catch(()=>{});
function focus(){if(!mainWindow)return;if(mainWindow.isMinimized())mainWindow.restore();mainWindow.show();mainWindow.focus();}
if(!app.requestSingleInstanceLock()){app.quit();}else{
app.on('second-instance',focus);
app.whenReady().then(start).catch(async error=>{log(`startup: ${error.message}`);if(selfTest){report.errors.push(error.message);await writeReport();app.exit(1);}else{dialog.showErrorBox('观澜启动失败',`${error.message}\n日志：${path.join(app.getPath('userData'),'desktop.log')}`);app.quit();}});
}
async function startBackend(){
  const directory=app.getPath('userData');await fs.mkdir(path.join(directory,'data'),{recursive:true});
  const environment={...process.env,PORT:'0',GUANLAN_STATIC_DIR:path.join(root,'prototype'),GUANLAN_DESKTOP_TOKEN:privateToken,GUANLAN_DATA_DIR:path.join(directory,'data'),SYNC_DATA_DIR:path.join(directory,'data','personal-sync'),GUANLAN_AI_CONFIG:path.join(directory,'data','ai.json'),GUANLAN_TV_DIR:path.join(directory,'data','tradingview')};
  const child=utilityProcess.fork(path.join(root,'backend.mjs'),[],{cwd:directory,env:environment,execArgv:runtimeOptions.execArgv,stdio:'pipe',serviceName:'Guanlan local service'});backend=child;
  child.stdout?.on('data',data=>log(String(data).trim()));child.stderr?.on('data',data=>log(String(data).trim()));
  child.on('message',async message=>{if(message?.type==='verification'){try{const result=await verification.handle(message.action,message.input);child.postMessage({type:'verification-result',id:message.id,result});}catch{child.postMessage({type:'verification-result',id:message.id,error:'验证窗口操作失败，请重试登录或重新显示窗口'});}}});
  await new Promise((resolve,reject)=>{let ready=false;const timer=setTimeout(()=>reject(Error('本地服务启动超时')),20000);child.on('message',message=>{if(message?.type==='ready'&&Number.isInteger(message.port)){ready=true;clearTimeout(timer);backendOrigin=`http://127.0.0.1:${message.port}`;report.checks.embeddedBackend=true;resolve();}});child.once('exit',code=>{clearTimeout(timer);if(!ready)reject(Error(`本地服务启动失败（${code}）`));else if(!quitting&&!restarting){log(`service exited: ${code}`);void dialog.showMessageBox(mainWindow,{type:'error',message:'本地服务已停止',detail:'绘图和笔记保留在本机。可重新启动服务恢复行情与同步。',buttons:['重新启动服务','退出'],defaultId:0}).then(({response})=>response===0?restartBackend():app.quit());}});});
}
async function stopBackend(){const child=backend;backend=null;backendOrigin=null;if(!child)return;await new Promise(resolve=>{const timer=setTimeout(()=>{child.kill();resolve();},5000);child.once('exit',()=>{clearTimeout(timer);resolve();});try{child.postMessage({type:'shutdown'});}catch{clearTimeout(timer);resolve();}});}
async function restartBackend(){if(restarting)return;restarting=true;try{await verification.closeAll();await stopBackend();await startBackend();mainWindow?.reload();}catch(e){dialog.showErrorBox('服务重启失败',e.message);}finally{restarting=false;}}
async function start(){
  await fs.mkdir(app.getPath('userData'),{recursive:true});
  // Complete before the first navigation: an old worker may otherwise serve the
  // previous app bundle. Do not clear IndexedDB, localStorage, cookies or files.
  await session.defaultSession.clearStorageData({origin,storages:['serviceworkers','cachestorage']});
  report.checks.pageCachesCleared=true;
  await startBackend();
  mark('backendReady');
  protocol.handle('guanlan',async request=>{
    const url=new URL(request.url);if(url.hostname!=='app'||!backendOrigin)return new Response('Service unavailable',{status:503});
    if(selfTest&&url.pathname==='/desktop-upgrade-check.js')return require('./self-test.cjs').legacyWorkerResponse();
    const headers=new Headers(request.headers);for(const name of ['host','origin','referer','cookie','connection','content-length','sec-fetch-site'])headers.delete(name);headers.set('origin',backendOrigin);headers.set('x-guanlan-desktop',privateToken);
    try{return await net.fetch(`${backendOrigin}${url.pathname}${url.search}`,{method:request.method,headers,signal:request.signal,...(!['GET','HEAD'].includes(request.method)?{body:await request.arrayBuffer()}:{}),bypassCustomProtocolHandlers:true});}catch{return new Response(JSON.stringify({ok:false,error:{message:'本地服务连接中断，请从应用菜单重启服务'}}),{status:503,headers:{'Content-Type':'application/json'}});}
  });
  const display=screen.getPrimaryDisplay().workAreaSize;
  mainWindow=new BrowserWindow({title:'观澜 / Guanlan',width:Math.min(1440,display.width),height:Math.min(940,display.height),minWidth:860,minHeight:600,show:false,backgroundColor:'#101820',icon:path.join(root,'icon.png'),webPreferences:{preload:path.join(__dirname,'preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true}});
  mainWindow.on('close',event=>{if(!shutdownComplete){event.preventDefault();app.quit();}});
  mainWindow.once('ready-to-show',()=>{mainWindow.maximize();mainWindow.show();});
  mainWindow.webContents.session.setPermissionRequestHandler((_wc,permission,callback)=>callback(permission==='persistent-storage'));
  mainWindow.webContents.setWindowOpenHandler(({url})=>{void external(url);return {action:'deny'};});
  mainWindow.webContents.on('will-navigate',(event,url)=>{if(!url.startsWith(`${origin}/`)){event.preventDefault();void external(url);}});
  mainWindow.webContents.on('render-process-gone',(_event,details)=>{log(`renderer stopped: ${details.reason}`);if(!quitting&&!selfTest)void dialog.showMessageBox(mainWindow,{type:'error',message:'图表窗口已停止响应',buttons:['重新打开'],detail:'已保存到本机的资料会在重新打开后恢复。'}).then(()=>mainWindow?.reload());});
  ipcMain.on('workspace-ready',(event,details)=>{if(event.sender!==mainWindow?.webContents||!event.senderFrame?.url.startsWith(`${origin}/`))return;report.checks.rendererInitialized=true;report.checks.charts=details.charts;report.checks.notes=details.notes;mark('workspaceReady');if(selfTest)void runSelfTest();});
  const updateMenu=language=>{const en=language==='en',t=(zh,english)=>en?english:zh;Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform==='darwin'?[{label:t('观澜','Guanlan'),submenu:[{role:'about'},{type:'separator'},{role:'quit',label:t('退出观澜','Quit Guanlan')}]}]:[]),
    {label:t('文件','File'),submenu:[{label:t('打开资料目录','Open data folder'),click:()=>void shell.openPath(app.getPath('userData'))},{label:t('重新启动本地服务','Restart local service'),click:()=>void restartBackend()},{type:'separator'},{role:'close',label:t('关闭窗口','Close window')}]},
    {label:t('编辑','Edit'),submenu:[{role:'undo',label:t('撤销','Undo')},{role:'redo',label:t('重做','Redo')},{type:'separator'},{role:'cut',label:t('剪切','Cut')},{role:'copy',label:t('复制','Copy')},{role:'paste',label:t('粘贴','Paste')},{role:'selectAll',label:t('全选','Select all')}]},
    {label:t('显示','View'),submenu:[{role:'reload',label:t('重新加载','Reload')},{role:'resetZoom',label:t('实际大小','Actual size')},{role:'zoomIn',label:t('放大','Zoom in')},{role:'zoomOut',label:t('缩小','Zoom out')},{role:'togglefullscreen',label:t('全屏','Full screen')}]},
    {label:t('帮助','Help'),submenu:[{label:t('版本与运行环境','Version and runtime'),click:()=>void dialog.showMessageBox(mainWindow,{message:`${t('观澜','Guanlan')} ${app.getVersion()}`,detail:`Electron ${process.versions.electron}\nNode ${process.versions.node}\n${process.platform} ${process.arch}${runtimeOptions.translated?t(' · Rosetta 转译，建议使用 M 系列版本',' · Rosetta: use the Apple Silicon build for best performance'):''}\n${t('运行环境随应用提供。','The runtime is included with the application.')}`})}]}
  ]));};
  updateMenu(/^zh/i.test(app.getLocale())?'zh-CN':'en');
  ipcMain.on('ui-language',(event,language)=>{if(event.sender===mainWindow?.webContents&&event.senderFrame?.url.startsWith(`${origin}/`)&&['en','zh-CN'].includes(language))updateMenu(language);});
  if(selfTest)setTimeout(async()=>{if(!report.finished){report.errors.push('renderer/self-test timed out');await writeReport();app.quit();}},90000).unref();
  await mainWindow.loadURL(`${origin}/`);report.checks.windowLoaded=true;mark('windowLoaded');
  if(selfTest)await require('./self-test.cjs').unlockTestAccount(mainWindow,testAccount);
}
async function external(value){try{const url=new URL(value);if(url.protocol==='https:'&&!url.username&&!url.password)await shell.openExternal(url.href);}catch{}}
// Exercise the same authenticated request path as the UI, without a second
// login, another password derivation or an extra account session.
async function backendJSON(route,body){return require('./self-test.cjs').accountJSON(mainWindow,route,body);}
let testing=false;
async function runSelfTest(){if(testing)return;testing=true;try{
  const tv=await backendJSON('/api/tradingview/auth/status');report.checks.cleanTVAccount=!tv.connected&&!tv.username&&!tv.persistence?.saved;
  const settings=await backendJSON('/api/ai/settings');report.checks.cleanAIAccount=!settings.settings?.api?.hasKey&&!settings.settings?.chatgpt?.model;
  report.checks.branding=await mainWindow.webContents.executeJavaScript('({title:document.title,brand:document.querySelector(".brand b")?.textContent})');
  if(!['Guanlan','观澜 / Guanlan'].includes(report.checks.branding.title)||!['观澜','Guanlan'].includes(report.checks.branding.brand))throw Error('Application branding mismatch');
  const health=await backendJSON('/api/health');report.checks.health=health.app==='guanlan-research-terminal';
  const catalog=await backendJSON('/api/market/catalog');report.checks.marketCount=catalog.assets.length;
  const bars=await backendJSON('/api/market/bars?asset=btc&timeframe=1h&source=binance&limit=20');report.checks.realMarket={source:bars.source?.name,bars:bars.bars.length,asOf:bars.asOf,lastClose:bars.bars.at(-1)?.close};
  const {serverId}=await backendJSON('/api/sync/status');
  const first=await backendJSON('/api/sync/exchange',{version:1,serverId,deviceId:'desktop-self-test',cursor:0,operations:[]});report.checks.sqliteRestored=first.changes.some(c=>c.id==='note:desktop-smoke');
  if(!report.checks.sqliteRestored)await backendJSON('/api/sync/exchange',{version:1,serverId,deviceId:'desktop-self-test',cursor:first.cursor,operations:[{id:'note:desktop-smoke',kind:'note',scope:'notes',value:{id:'desktop-smoke',title:'桌面启动自检',body:'仅供打包验证'},deleted:false,baseRev:0,opId:'desktop-smoke-operation'}]});
  report.checks.sqliteWrite=true;
  const denied=await fetch(`${backendOrigin}/api/health`);report.checks.privateBackend=denied.status===403;
  report.checks.windowMaximized=mainWindow.isMaximized();report.checks.windowNotFullscreen=!mainWindow.isFullScreen();
  if(!report.checks.windowMaximized||!report.checks.windowNotFullscreen)throw Error('启动窗口未处于最大化普通窗口状态');
  report.checks.settingsNavigation=await require('./self-test.cjs').checkSettingsNavigation(mainWindow);
  report.checks.upgradeStorage=await require('./self-test.cjs').checkUpgradeStorage(mainWindow);
  mainWindow.webContents.session.flushStorageData();
}catch(error){report.errors.push(error.message);}finally{mark('selfTestFinished');report.finished=true;await writeReport();app.quit();}}
async function writeReport(){await fs.mkdir(path.dirname(selfTest),{recursive:true});await fs.writeFile(selfTest,JSON.stringify({...report,verifiedAt:new Date().toISOString()},null,2));}
app.on('window-all-closed',()=>app.quit());
app.on('before-quit',event=>{
  if(shutdownComplete)return;event.preventDefault();if(quitting)return;quitting=true;
  void (async()=>{
    try{
      if(mainWindow&&!mainWindow.isDestroyed()&&mainWindow.webContents.getURL().startsWith(`${origin}/`)){
        let timer,saved;
        try{saved=await Promise.race([mainWindow.webContents.executeJavaScript('import("./account-actions.js").then(m=>m.flushBeforeClose())'),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('窗口未能及时确认保存，请稍后重试。')),10000);})]);}finally{clearTimeout(timer);}
        if(!saved)throw Error('最后一次工作区保存失败，请重试。');
        mainWindow.webContents.session.flushStorageData();
      }
      await verification.closeAll();await stopBackend();shutdownComplete=true;app.quit();
    }catch(error){
      quitting=false;log(`save before exit: ${error.message}`);
      if(selfTest){report.errors.push(error.message);await writeReport();app.exit(1);return;}
      await dialog.showMessageBox(mainWindow,{type:'error',message:'退出前保存未完成',detail:error.message,buttons:['返回工作区']});
    }
  })();
});
