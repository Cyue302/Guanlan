import {installLocalization} from './locale-dom.js';
import {unlockAccount,recoverAccount,username,b64} from './account-crypto.js';
import {setVaultSession,vaultSession} from './vault-session.js';
import {accountStorage,openAccountStorage,flushAccountStorage,clearAccountMemory} from './account-storage.js';
import {accountRegistry} from './account-registry.js';
import {idleLockMinutes,idleExpired,DEFAULT_IDLE_LOCK_MINUTES} from './idle-lock-policy.js';
import {configureAccountActions} from './account-actions.js';

const localization=installLocalization();
addEventListener('pagehide',()=>localization.destroy(),{once:true});
const nativeFetch=globalThis.fetch.bind(globalThis);
let token='',locking=false,lastActivity=Date.now(),lastTouch=0,saveApplication=async()=>true,flushApplication=async()=>true;
const idleKey='guanlan.account.idleLockMinutes.v1';
function lockMinutes(){try{const value=accountStorage.getItem(idleKey);return value===null?DEFAULT_IDLE_LOCK_MINUTES:idleLockMinutes(JSON.parse(value));}catch{return DEFAULT_IDLE_LOCK_MINUTES;}}
const expired=()=>idleExpired(lastActivity,Date.now(),lockMinutes());
async function setLockMinutes(value){idleLockMinutes(value);const owner=vaultSession();if(!owner||locking)throw Error('请先解锁账户');accountStorage.setItem(idleKey,JSON.stringify(value));await flushAccountStorage();if(vaultSession()!==owner||locking)throw Error('账户已切换或锁定');if(token&&navigator.onLine!==false)await request('activity',{idleTimeoutMinutes:value}).catch(()=>{});}
let reconnecting=null;
const registry=await accountRegistry();
document.documentElement.dataset.accountLocked='true';
const gate=document.createElement('section');gate.id='account-gate';gate.setAttribute('aria-label','账户登录');document.body.append(gate);
async function resumeSession(){if(reconnecting)return reconnecting;const v=vaultSession();if(!v||locking||expired())throw Error('账户已锁定');reconnecting=(async()=>{const r=await nativeFetch('/api/accounts/unlock',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:v.descriptor.username,master:b64(v.master)}),signal:AbortSignal.timeout(20000)});const value=await r.json();if(!r.ok||!value.ok||value.descriptor?.id!==v.descriptor.id)throw Object.assign(Error('账户重新验证失败，请重新登录'),{server:true});if(locking||vaultSession()!==v){await nativeFetch('/api/accounts/lock',{method:'POST',headers:{'Content-Type':'application/json','X-Guanlan-Session':value.token},body:'{}'}).catch(()=>{});throw Error('账户已锁定');}token=value.token;v.offline=false;await request('activity',{idleTimeoutMinutes:lockMinutes()});return token;})().finally(()=>{reconnecting=null;});return reconnecting;}
globalThis.fetch=async(input,options={})=>{
  const url=new URL(typeof input==='string'?input:input.url,location.href),same=url.origin===location.origin&&url.pathname.startsWith('/api/');if(!same)return nativeFetch(input,options);
  const headers=new Headers(options.headers||(input instanceof Request?input.headers:undefined)),managed=!url.pathname.startsWith('/api/accounts/')&&!headers.has('X-Guanlan-Session');
  if(managed&&vaultSession()&&!token&&navigator.onLine!==false)await resumeSession();
  if(token&&!headers.has('X-Guanlan-Session'))headers.set('X-Guanlan-Session',token);
  let response=await nativeFetch(input,{...options,headers});
  if(response.status===401&&managed&&vaultSession()&&!locking){
    if(!expired()){try{await resumeSession();headers.set('X-Guanlan-Session',token);response=await nativeFetch(input,{...options,headers});}catch(error){if(error.server)void lockAccount();else throw error;}}
    else void lockAccount();
  }return response;
};
async function request(route,body){const r=await fetch('/api/accounts/'+route,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},...(body?{body:JSON.stringify(body)}:{}),cache:'no-store',signal:AbortSignal.timeout(30000)});const value=await r.json();if(!r.ok||!value.ok)throw Object.assign(Error(value.error?.message||'账户操作未完成'),{server:true});return value;}
configureAccountActions({getIdleTimeout:lockMinutes,setIdleTimeout:setLockMinutes,bindSave:(fn,flush)=>{saveApplication=fn;flushApplication=flush||fn;},flush:()=>flushApplication(),lock:()=>lockAccount()});
export async function lockAccount(){
  if(locking)return;locking=true;document.documentElement.dataset.accountLocked='true';gate.hidden=false;gate.replaceChildren();const p=document.createElement('p');p.textContent='正在加密保存并锁定…';gate.append(p);
  try{if(!await saveApplication())throw Error('工作区尚未保存');await flushAccountStorage();await request('lock',{}).catch(()=>{});token='';const v=vaultSession();v?.master.fill(0);v?.dataKey.fill(0);setVaultSession(null);clearAccountMemory();location.reload();}
  catch(e){p.textContent=`保存尚未完成：${e.message}。资料仍保留在此页面内存中。`;const retry=document.createElement('button');retry.textContent='重试保存并锁定';retry.onclick=()=>{locking=false;void lockAccount();};gate.append(retry);}
}
async function begin(value,password,recovery){
  const localDescriptor=await registry.get(value.descriptor.id)||value.descriptor;
  const unlocked=recovery?await recoverAccount(localDescriptor,recovery.recoveryKey,recovery.descriptor):await unlockAccount(localDescriptor,password);
  token=value.token||'';setVaultSession({...unlocked,offline:!token});await registry.put(localDescriptor.id,localDescriptor);await openAccountStorage();localization.refresh();
  if(value.recoveryKey)await showRecovery(value);
  gate.hidden=true;delete document.documentElement.dataset.accountLocked;lastActivity=Date.now();
  if(token)await request('activity',{idleTimeoutMinutes:lockMinutes()}).catch(()=>{});
  await import('./app.js');
}
function showRecovery(value){return new Promise(resolve=>{gate.innerHTML='<div class="account-card"><h1>保存恢复密钥</h1><p>忘记密码时，用此恢复文件解锁账户。文件包含恢复密钥，请保存在您自己的安全位置。</p><pre></pre><button id="download-recovery">下载恢复文件</button><label><input type="checkbox" id="recovery-confirm"> 我已保存恢复密钥</label><button id="continue-account" disabled>进入工作台</button></div>';gate.querySelector('pre').textContent=value.recoveryKey;
  gate.querySelector('#download-recovery').onclick=()=>{const url=URL.createObjectURL(new Blob([JSON.stringify({format:'guanlan-recovery-1',descriptor:value.descriptor,recoveryKey:value.recoveryKey})],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download=`guanlan-${value.descriptor.username}-recovery.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
  gate.querySelector('#recovery-confirm').onchange=e=>{gate.querySelector('#continue-account').disabled=!e.target.checked;};gate.querySelector('#continue-account').onclick=()=>{gate.replaceChildren();resolve();};});}
async function showLogin(){let status;try{status=await request('status');}catch{status={configured:true,offline:true};}
  const local=(await registry.all()).filter(v=>v?.username);
  gate.innerHTML=`<form class="account-card"><h1>观澜账户</h1><p>${status.offline?'离线解锁此设备已保存的账户':status.configured?'登录后加载您的工作区':'首次使用，请设置用户名和密码。'}</p><label>操作<select id="account-mode"><option value="login">登录 / 解锁</option>${!status.offline?'<option value="register">创建账户</option>':''}<option value="recover">使用恢复文件</option></select></label><label>用户名<input id="account-username" autocomplete="username" required minlength="3" maxlength="64"></label><label id="password-label">密码<input id="account-password" type="password" autocomplete="current-password" minlength="14" maxlength="256" required></label><label id="confirmation-label" hidden>确认密码<input id="account-confirmation" type="password" autocomplete="new-password"></label><label id="recovery-label" hidden>恢复文件<input id="account-recovery" type="file" accept="application/json,.json"></label><p role="alert" id="account-error"></p><button type="submit">解锁</button><small>默认 15 分钟无操作锁定，可登录后在账户设置中修改。行情刷新和后台同步不延长解锁时间。</small></form>`;
  const $=s=>gate.querySelector(s),mode=$('#account-mode');mode.value=!status.configured?'register':'login';
  function update(){const recovery=mode.value==='recover',register=mode.value==='register';$('#password-label').hidden=recovery;$('#account-password').required=!recovery;$('#confirmation-label').hidden=!register;$('#account-confirmation').required=register;$('#recovery-label').hidden=!recovery;$('button[type="submit"]').textContent=register?'创建账户':'解锁';}
  mode.onchange=update;update();if(local.length===1)$('#account-username').value=local[0].username;
  $('form').onsubmit=async e=>{e.preventDefault();const button=$('button[type="submit"]');button.disabled=true;$('#account-error').textContent='正在验证账户…';let password=$('#account-password').value;
    try{const name=username($('#account-username').value);let recovery;
      if(mode.value==='recover'){const file=$('#account-recovery').files[0];if(!file||file.size>32768)throw Error('请选择有效的恢复文件');recovery=JSON.parse(await file.text());if(recovery.format!=='guanlan-recovery-1'||recovery.descriptor?.username!==name)throw Error('恢复文件不属于此用户名');}
      if(mode.value==='register'&&password!==$('#account-confirmation').value)throw Error('两次输入的密码不一致');
      let value;
      try{if(status.offline)throw TypeError('offline');value=await request(mode.value,{username:name,password,...(recovery?{recoveryKey:recovery.recoveryKey,descriptor:recovery.descriptor}:{})});}
      catch(error){if(error.server||mode.value==='register')throw error;const descriptor=local.find(v=>v.username===name);if(!descriptor)throw Error('此设备没有该账户的离线资料，请联网登录');value={descriptor};}
      $('#account-password').value='';$('#account-confirmation').value='';await begin(value,password,recovery);password='';
    }catch(error){$('#account-error').textContent=error.message;button.disabled=false;}
  };
}
for(const type of ['pointerdown','pointermove','keydown','wheel','touchstart'])addEventListener(type,event=>{if(!event.isTrusted||!vaultSession()||locking)return;const now=Date.now();if(idleExpired(lastActivity,now,lockMinutes())){void lockAccount();return;}lastActivity=now;if(token&&now-lastTouch>10000){lastTouch=now;void request('activity',{idleTimeoutMinutes:lockMinutes()}).catch(()=>{});}},{passive:true,capture:true});
setInterval(()=>{if(vaultSession()&&!locking&&expired())void lockAccount();},1000);
document.addEventListener('visibilitychange',()=>{if(vaultSession()&&expired())void lockAccount();});
await showLogin();
