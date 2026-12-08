export function mountTVVerification(container,{request,attempt,onError=()=>{}}){
  const controller=new AbortController();let closed=false,timer=null,loading=false,ready=false,queue=Promise.resolve(),queued=0;
  const credentials={attemptId:attempt.attemptId,proof:attempt.proof};
  container.innerHTML=`<section class="tv-web-verification" aria-label="TradingView 官方二次验证">
    <p class="settings-hint">下方是服务器临时浏览器中的官方页面。点击页面中的输入框后，可直接键入，或用下方输入栏发送验证码。验证完成后自动关闭。</p>
    <p data-tv-remote-status role="status">正在加载官方验证页面…</p>
    <div class="tv-remote-screen"><img data-tv-remote-image tabindex="0" alt="TradingView 官方验证页面，可点击和使用键盘操作" draggable="false" width="480" height="640" /></div>
    <p class="settings-hint" data-tv-remote-url></p>
    <label>向当前选中的官方输入框发送文字<input data-tv-remote-text type="password" autocomplete="one-time-code" aria-label="验证输入" placeholder="验证码或验证页面要求的文字" maxlength="2048" /></label>
    <div class="settings-actions"><button class="secondary-button" data-tv-remote-send>发送文字</button><button class="secondary-button" data-tv-remote-tab>下一输入框</button><button class="secondary-button" data-tv-remote-backspace>退格</button><button class="primary-button" data-tv-remote-enter>确认 ↵</button></div>
    <div class="settings-actions"><button class="secondary-button" data-tv-remote-up>页面上移</button><button class="secondary-button" data-tv-remote-down>页面下移</button><button class="secondary-button" data-tv-remote-refresh>刷新画面</button></div>
  </section>`;
  const find=name=>container.querySelector(`[data-tv-remote-${name}]`),img=find('image'),status=find('status'),input=find('text');
  const active=()=>!closed&&container.isConnected;
  async function refresh(){
    if(!active()||loading)return;clearTimeout(timer);loading=true;
    try{
      const {frame}=await request('frame',credentials,controller.signal);
      if(!active())return;
      if(frame.mime!=='image/jpeg'||frame.width!==480||frame.height!==640||!/^[A-Za-z0-9+/=]+$/.test(frame.image))throw Error('验证画面格式无效');
      img.src=`data:${frame.mime};base64,${frame.image}`;ready=true;status.textContent='已连接官方验证页面';find('url').textContent=frame.pageUrl;
    }catch(error){if(active()){ready=false;status.textContent=`画面连接中断：${error.message}。正在重试。`;}}
    finally{loading=false;if(active())timer=setTimeout(refresh,ready?1100:3000);}
  }
  function send(event){
    if(!active()||!ready){status.textContent='请等待官方画面加载后再操作。';return Promise.resolve();}
    if(queued>=24){status.textContent='输入尚未发送完成，请稍候。';return Promise.resolve();}
    queued++;
    const task=queue.then(async()=>{
      if(!active())return;
      await request('input',{...credentials,event},controller.signal);
      if(active()){status.textContent='操作已发送，等待官方页面响应';void refresh();}
    }).catch(error=>{if(active()){status.textContent=`操作未完成：${error.message}`;onError(error);}}).finally(()=>{queued--;});
    queue=task;return task;
  }
  const point=event=>{const rect=img.getBoundingClientRect();return {x:Math.max(0,Math.min(479,(event.clientX-rect.left)*480/rect.width)),y:Math.max(0,Math.min(639,(event.clientY-rect.top)*640/rect.height))};};
  img.onclick=event=>{img.focus();void send({type:'click',...point(event)});};
  img.onkeydown=event=>{
    // Escape returns keyboard control to this webpage. Clipboard access remains
    // with the user in the normal input field below, never remote CDP reads.
    if(event.key==='Escape'){img.blur();return;}
    if(event.metaKey||event.ctrlKey||event.altKey)return;
    if(['Enter','Tab','Backspace','Delete','ArrowLeft','ArrowUp','ArrowRight','ArrowDown','Home','End'].includes(event.key)){event.preventDefault();void send({type:'key',key:event.key,shift:event.shiftKey});}
    else if(event.key.length===1){event.preventDefault();void send({type:'text',text:event.key});}
  };
  img.addEventListener('wheel',event=>{event.preventDefault();void send({type:'wheel',...point(event),deltaY:Math.max(-640,Math.min(640,event.deltaY))});},{passive:false});
  const sendText=()=>{const text=input.value;if(!text||!ready)return;input.value='';return send({type:'text',text});};
  find('send').onclick=sendText;
  input.onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();void sendText();}};
  for(const [name,key]of [['tab','Tab'],['backspace','Backspace'],['enter','Enter']])find(name).onclick=()=>send({type:'key',key});
  find('up').onclick=()=>send({type:'wheel',x:240,y:320,deltaY:-400});find('down').onclick=()=>send({type:'wheel',x:240,y:320,deltaY:400});
  find('refresh').onclick=refresh;
  void refresh();
  return {destroy(){closed=true;ready=false;clearTimeout(timer);controller.abort();input.value='';img.removeAttribute('src');container.replaceChildren();}};
}
