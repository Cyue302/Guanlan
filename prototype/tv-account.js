import {mountMobileTVAccount} from './mobile-tv-account.js';
import {mountTVVerification} from './tv-verification.js';
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function request(action,body,signal){
  const timeout=AbortSignal.timeout(45000),requestSignal=signal?AbortSignal.any([signal,timeout]):timeout;
  const r=await fetch(`/api/tradingview/auth/${action}`,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,signal:requestSignal});
  const data=await r.json();if(!r.ok||!data.ok){const error=new Error(data.error?.message||'TradingView 请求失败');error.code=data.error?.code;throw error;}return data;
}
export async function getTVAccountStatus(){return request('status');}
export function mountTVAccount(container,{symbol='NASDAQ:AAPL',onChanged=()=>{}}={}){
  if(globalThis.GuanlanMobile)return mountMobileTVAccount(container,{symbol,onChanged});
  let attempt=null,timer=null,restoreTimer=null,closed=false,busy=false,verifying=false,restoreBusy=false,statusUnavailable=false,generation=0,loadSequence=0,lastStatus=null,remoteView=null;
  const controller=new AbortController();
  container.innerHTML=`<div class="settings-form"><p class="settings-hint">在 TradingView 官方页面登录。登录后点击“Copy the secret key”复制回调链接并粘贴到下方；需要二次验证时，网页版在下方显示官方验证页面，桌面版打开独立官方窗口。登录会话保存到服务所在设备，服务启动时自动恢复并核验；退出账户同时清除保存的会话。实际保存状态显示在下方。</p><p data-tv-status role="status">正在检查账户…</p><p class="settings-status" data-tv-persistence role="status"></p><div class="settings-actions"><button class="primary-button" data-tv-start>登录 TradingView</button><button class="secondary-button" data-tv-restore hidden>重试恢复与核验</button><button class="secondary-button" data-tv-logout hidden>退出账户并清除保存的会话</button></div><div data-tv-steps></div><hr/><label>验证具体品种的账户行情<input data-tv-symbol aria-label="验证品种" value="${escape(symbol)}" placeholder="NASDAQ:AAPL"/></label><p class="settings-hint">使用此账户请求该品种，不回退到匿名或其他来源。各交易所权限与延迟分别验证。</p><button class="secondary-button" data-tv-verify disabled>验证账户行情</button><div data-tv-checks role="status"></div></div>`;
  const find=s=>container.querySelector(s),status=find('[data-tv-status]'),persistence=find('[data-tv-persistence]'),steps=find('[data-tv-steps]'),start=find('[data-tv-start]'),restore=find('[data-tv-restore]'),logout=find('[data-tv-logout]'),verify=find('[data-tv-verify]'),checks=find('[data-tv-checks]');
  const alive=()=>!closed&&container.isConnected;
  const current=ticket=>alive()&&ticket===generation;
  const hasSession=data=>Boolean(data?.authenticated||data?.connected);
  const canRestore=data=>Boolean(data?.persistence?.enabled&&(hasSession(data)||data.persistence.saved||data.persistence.error));
  function renderPersistence(data){
    const p=data.persistence;
    if(!p){persistence.textContent='服务尚未报告服务端保存状态；不能确认重启后可恢复。';return;}
    if(p.error){persistence.textContent=`${p.saved?'本地仍有会话存档，存储操作未完成':'登录会话未保存'}：${p.error}${!p.saved&&hasSession(data)?'。本次仍可使用，服务重启后可能需要重新登录。':''}`;return;}
    persistence.textContent=!p.enabled?'此服务未启用已保存会话保存。':p.saved?'登录会话已保存在服务所在设备；服务启动时自动恢复并核验。':hasSession(data)?'登录会话未保存；服务重启后需要重新登录。':'当前服务没有已保存的登录会话。';
  }
  function render(data){
    if(!alive())return;
    lastStatus=data;statusUnavailable=false;
    const logged=Boolean(data.connected),stored=hasSession(data),state=data.sessionState,isRestoring=Boolean(data.restoring||restoreBusy);
    status.textContent=isRestoring?'正在恢复已保存会话并核验账户…':stored?`${data.restored?(logged?'已恢复已保存会话 · ':'已载入已保存会话 · '):''}${logged?'账户身份已核验':'账户身份暂未重新核验'} ${data.username||''} · ${data.subscription||data.plan||''}${data.expiresAt?' · 已保存会话截止 '+new Date(data.expiresAt).toLocaleString('zh-CN'):''}${data.expiresSoon?' · 会话即将到期':''}${data.message?' · '+data.message:''}`:data.message||({expired:'会话已过期，请重新登录',rejected:'账户验证失效，请重新登录'}[state]||'未登录账户');
    renderPersistence(data);
    // A temporary profile outage retains a private session: users must still be
    // able to clear it or explicitly retry its validation.
    logout.hidden=!(stored||canRestore(data)||isRestoring);verify.disabled=!stored||verifying||isRestoring;start.textContent=stored?'重新登录':'登录 TradingView';start.disabled=isRestoring;
    restore.hidden=!canRestore(data);restore.disabled=isRestoring||verifying;
    clearTimeout(restoreTimer);restoreTimer=null;
    if(data.restoring&&!attempt&&!restoreBusy)restoreTimer=setTimeout(()=>{restoreTimer=null;void load();},1500);
    const items=data.marketChecks?.length?data.marketChecks:data.marketVerification?[data.marketVerification]:[];
    checks.innerHTML=items.map(c=>{const detail=c.delay?.label||(typeof c.error==='string'?c.error:c.error?.message||c.error?.code||'');return `<p class="settings-status"><b>${escape(c.symbol||'账户行情')}</b> · ${escape(({verified:'已收到真实账户行情',unverified:'尚未验证',denied:'此品种无权限',error:'请求失败'})[c.state]||c.state)}${c.access?` · ${escape(c.access)}`:''}${c.host?` · ${escape(c.host)}`:''}<br>${escape(detail)}${c.checkedAt?` · ${new Date(c.checkedAt).toLocaleTimeString('zh-CN')}`:''}</p>`;}).join('');
    onChanged(data);
  }
  async function load(){const ticket=generation,sequence=++loadSequence;try{const data=await request('status',undefined,controller.signal);if(current(ticket)&&sequence===loadSequence)render(data);}catch(e){if(current(ticket)&&sequence===loadSequence){statusUnavailable=true;status.textContent=e.message;start.disabled=false;restore.hidden=lastStatus?.persistence?.enabled===false;restore.disabled=false;verify.disabled=!hasSession(lastStatus)||verifying;}}}
  function closeRemote(){remoteView?.destroy();remoteView=null;}
  function detachAttempt(){closeRemote();clearTimeout(timer);timer=null;busy=false;const old=attempt;attempt=null;return old;}
  async function cancelRemote(old){if(old)await request('cancel',{attemptId:old.attemptId,proof:old.proof}).catch(()=>{});}
  function updateAttempt(data){
    if(!alive())return;
    if(data.status==='connected'){closeRemote();attempt=null;clearTimeout(timer);steps.replaceChildren();render(data);return;}
    status.textContent=data.message||({awaiting_login:'等待官方网页登录与回调链接',verification_required:(data.verificationMode||attempt?.verificationMode)==='web'?'请在下方官方页面完成二次验证':'请在独立官方窗口完成二次验证',expired:'登录步骤已过期，请重新开始',failed:'登录失败，请重新开始',cancelled:'登录已取消'}[data.status]||'正在处理登录');
    const needsVerification=data.status==='verification_required';
    if(attempt){attempt.status=data.status;if(data.verificationMode)attempt.verificationMode=data.verificationMode;}
    const webVerification=needsVerification&&attempt?.verificationMode==='web';
    if(webVerification&&!remoteView&&find('[data-tv-remote]'))remoteView=mountTVVerification(find('[data-tv-remote]'),{request,attempt});
    if(!webVerification)closeRemote();
    if(find('[data-tv-focus]'))find('[data-tv-focus]').hidden=!needsVerification||webVerification;
    if(find('[data-tv-submit]'))find('[data-tv-submit]').hidden=needsVerification;
    if(find('[data-tv-callback-field]'))find('[data-tv-callback-field]').hidden=needsVerification;
    if(['expired','failed','cancelled','rejected'].includes(data.status)){closeRemote();attempt=null;clearTimeout(timer);steps.replaceChildren();void load();}
  }
  async function poll(){
    const pending=attempt,ticket=generation;if(!pending||!alive()||busy)return;busy=true;
    try{const data=await request('status',{attemptId:pending.attemptId,proof:pending.proof},controller.signal);if(current(ticket)&&attempt===pending)updateAttempt(data);}
    catch(e){if(current(ticket)&&attempt===pending)status.textContent=e.message;}
    finally{if(current(ticket)){busy=false;if(attempt===pending)timer=setTimeout(poll,2500);}}
  }
  start.onclick=async()=>{
    const ticket=++generation,old=detachAttempt();verifying=false;restoreBusy=false;clearTimeout(restoreTimer);start.disabled=true;verify.disabled=true;restore.disabled=true;
    await cancelRemote(old);if(!current(ticket))return;
    try{
      // Keep this small creation response readable after unmount, so a late
      // attempt can be cancelled by ID instead of being orphaned server-side.
      const next=await request('start',{});
      if(!current(ticket)){void cancelRemote(next);return;}
      attempt=next;lastStatus=null;logout.hidden=true;restore.hidden=true;persistence.textContent='正在重新登录；新的服务端保存状态将在登录完成后确认。';updateAttempt(next);
      onChanged({connected:false,authenticated:false,sessionState:'disconnected',message:'正在登录，旧账户会话已停止'});
      steps.innerHTML=`<p><a class="settings-link" href="${escape(next.authUrl)}" target="_blank" rel="noreferrer">打开 TradingView 官方登录页面 ↗</a></p><label data-tv-callback-field>回调链接<input data-tv-callback aria-label="TV 回调链接" type="password" autocomplete="off" placeholder="tradingview://browser-auth/?token=…"/></label><div class="settings-actions"><button class="primary-button" data-tv-submit>提交回调</button><button class="secondary-button" data-tv-focus hidden>重新显示验证窗口</button><button class="secondary-button" data-tv-cancel>取消登录</button></div><div data-tv-remote></div>`;
      find('[data-tv-submit]').onclick=async()=>{
        const button=find('[data-tv-submit]'),input=find('[data-tv-callback]'),pending=attempt,submitTicket=generation;if(!pending)return;
        button.disabled=true;clearTimeout(timer);busy=true;
        try{const data=await request('complete',{attemptId:pending.attemptId,proof:pending.proof,link:input.value},controller.signal);input.value='';if(current(submitTicket)&&attempt===pending)updateAttempt(data);}
        catch(e){if(current(submitTicket)&&attempt===pending)status.textContent=e.message;}
        finally{if(current(submitTicket)){busy=false;if(button.isConnected)button.disabled=false;if(attempt)timer=setTimeout(poll,2500);}}
      };
      find('[data-tv-focus]').onclick=async()=>{
        const pending=attempt,focusTicket=generation,button=find('[data-tv-focus]');
        if(!pending||pending.status!=='verification_required'||button.disabled)return;
        button.disabled=true;
        try{const data=await request('focus',{attemptId:pending.attemptId,proof:pending.proof},controller.signal);if(current(focusTicket)&&attempt===pending)updateAttempt(data);}
        catch(e){if(current(focusTicket)&&attempt===pending)status.textContent=e.message;}
        finally{if(current(focusTicket)&&attempt===pending&&button.isConnected)button.disabled=false;}
      };
      find('[data-tv-cancel]').onclick=async()=>{const cancelTicket=++generation,pending=detachAttempt();await cancelRemote(pending);if(current(cancelTicket)){steps.replaceChildren();void load();}};
      timer=setTimeout(poll,2500);
    }catch(e){if(current(ticket)){status.textContent=e.message;void load();}}
    finally{if(current(ticket))start.disabled=false;}
  };
  restore.onclick=async()=>{
    if(restoreBusy)return;
    const ticket=++generation,old=detachAttempt();restoreBusy=true;verifying=false;clearTimeout(restoreTimer);start.disabled=true;restore.disabled=true;verify.disabled=true;status.textContent='正在恢复已保存会话并核验账户…';
    try{await cancelRemote(old);if(!current(ticket))return;const data=await request('restore',{},controller.signal);if(current(ticket)){restoreBusy=false;steps.replaceChildren();render(data);}}
    catch(e){if(current(ticket)){restoreBusy=false;await load();if(current(ticket))status.textContent=e.message;}}
    finally{if(current(ticket)){restoreBusy=false;start.disabled=Boolean(lastStatus?.restoring&&!statusUnavailable);restore.disabled=Boolean(lastStatus?.restoring&&!statusUnavailable);verify.disabled=!hasSession(lastStatus)||Boolean(lastStatus?.restoring&&!statusUnavailable);}}
  };
  logout.onclick=async()=>{
    const ticket=++generation,old=detachAttempt();verifying=false;restoreBusy=false;clearTimeout(restoreTimer);logout.disabled=true;start.disabled=true;verify.disabled=true;restore.disabled=true;
    try{await cancelRemote(old);const data=await request('logout',{},controller.signal);if(current(ticket)){render(data);steps.replaceChildren();}}
    catch(e){if(current(ticket)){status.textContent=e.message;void load();}}
    finally{if(current(ticket)){logout.disabled=false;start.disabled=Boolean(lastStatus?.restoring&&!statusUnavailable);restore.disabled=Boolean(lastStatus?.restoring&&!statusUnavailable);verify.disabled=!hasSession(lastStatus)||Boolean(lastStatus?.restoring&&!statusUnavailable);}}
  };
  verify.onclick=async()=>{
    const ticket=generation;verifying=true;verify.disabled=true;restore.disabled=true;checks.textContent='正在重新核验账户并请求真实行情…';
    try{const data=await request('verify',{symbol:find('[data-tv-symbol]').value.trim(),timeframe:'1m'},controller.signal);if(current(ticket))render(data);}
    catch(e){if(current(ticket)){await load();if(current(ticket))checks.textContent=e.message;}}
    finally{if(current(ticket)){verifying=false;verify.disabled=!hasSession(lastStatus)||Boolean(lastStatus?.restoring&&!statusUnavailable);restore.disabled=Boolean(lastStatus?.restoring&&!statusUnavailable);}}
  };
  void load();
  return {refresh:load,destroy(){if(closed)return;closed=true;generation++;clearTimeout(restoreTimer);controller.abort();void cancelRemote(detachAttempt());}};
}
