// The browser remains private to the server. This adapter exposes pixels and a
// small input vocabulary, never a CDP connection, arbitrary URLs or JavaScript.
export const REMOTE_VIEWPORT = Object.freeze({width:480,height:640});
const officialHosts = new Set(['www.tradingview.com','cn.tradingview.com','auth.tradingview.com']);
const keys = {Enter:13,Tab:9,Backspace:8,Delete:46,Escape:27,ArrowLeft:37,ArrowUp:38,ArrowRight:39,ArrowDown:40,Home:36,End:35};
export function allowedVerificationRequest(value){
  try { const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&(
    u.hostname==='tradingview.com'||u.hostname.endsWith('.tradingview.com')||
    ['challenges.cloudflare.com','www.google.com','www.gstatic.com','www.recaptcha.net'].includes(u.hostname));
  } catch { return false; }
}
export function createRemoteControls(call,sessionId){
  let cached=null,capturedAt=0,inFlight=null,inputBusy=false,windowStart=0,inputCount=0;
  const command=(name,params={})=>call(name,params,sessionId);
  async function page(){
    const {frameTree}=await command('Page.getFrameTree');
    let u;try{u=new URL(frameTree.frame.url);}catch{throw Error('官方页面尚未加载，请稍后刷新');}
    if(u.protocol!=='https:'||!officialHosts.has(u.hostname)||u.port||u.username||u.password)throw Error('当前不是 TradingView 官方验证页面，请重新登录');
    return u.origin+u.pathname; // No query strings, tokens or fragments in responses.
  }
  return {
    async frame(){
      if(inFlight)return inFlight;
      if(cached&&Date.now()-capturedAt<600)return cached;
      inFlight=(async()=>{
        const pageUrl=await page();
        const {data}=await command('Page.captureScreenshot',{format:'jpeg',quality:75,captureBeyondViewport:false});
        if(typeof data!=='string'||data.length>2_000_000)throw Error('验证页面图像无法读取');
        cached={image:data,mime:'image/jpeg',...REMOTE_VIEWPORT,pageUrl};capturedAt=Date.now();return cached;
      })();
      try{return await inFlight;}finally{inFlight=null;}
    },
    async input(event){
      if(!event||typeof event!=='object'||Array.isArray(event))throw Error('验证输入格式无效');
      if(Date.now()-windowStart>1000){windowStart=Date.now();inputCount=0;}
      if(inputBusy||++inputCount>40)throw Error('输入过快，请稍后重试');
      // Validate before executing any browser command. No navigation shortcuts,
      // arbitrary CDP methods, clipboard reads or file uploads are accepted.
      const {type}=event;
      if(type==='text'){
        if(typeof event.text!=='string'||!event.text.length||event.text.length>2048||/[\x00-\x1f\x7f]/.test(event.text))throw Error('输入文本无效');
      }else if(type==='key'){
        if(!Object.hasOwn(keys,event.key)||event.shift!==undefined&&typeof event.shift!=='boolean')throw Error('不支持此按键');
      }else if(type==='click'||type==='wheel'){
        if(!Number.isFinite(event.x)||!Number.isFinite(event.y)||event.x<0||event.x>=REMOTE_VIEWPORT.width||event.y<0||event.y>=REMOTE_VIEWPORT.height)throw Error('点击位置无效');
        if(type==='wheel'&&(!Number.isFinite(event.deltaY)||Math.abs(event.deltaY)>640))throw Error('滚动距离无效');
      }else throw Error('不支持此验证操作');
      inputBusy=true;
      try{
        await page();
        if(type==='text')await command('Input.insertText',{text:event.text});
        if(type==='key'){
          const params={key:event.key,code:event.key,windowsVirtualKeyCode:keys[event.key],modifiers:event.shift?8:0};
          await command('Input.dispatchKeyEvent',{type:'keyDown',...params});
          await command('Input.dispatchKeyEvent',{type:'keyUp',...params});
        }
        if(type==='click')for(const action of ['mousePressed','mouseReleased'])await command('Input.dispatchMouseEvent',{type:action,x:event.x,y:event.y,button:'left',clickCount:1});
        if(type==='wheel')await command('Input.dispatchMouseEvent',{type:'mouseWheel',x:event.x,y:event.y,deltaX:0,deltaY:event.deltaY});
        cached=null;capturedAt=0;return {accepted:true};
      }finally{inputBusy=false;}
    },
    clear(){cached=null;capturedAt=0;}
  };
}
