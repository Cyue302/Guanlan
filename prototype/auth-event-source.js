// Native EventSource cannot send a per-tab account header. Streaming fetch can.
export class AccountEventSource extends EventTarget {
  constructor(url){super();this.url=url;this.closed=false;this.controller=new AbortController();void this.connect();}
  async connect(){
    while(!this.closed){
      try{
        const response=await fetch(this.url,{signal:this.controller.signal,cache:'no-store'});
        if(this.closed||!response.ok||!response.body){await response.body?.cancel();if(this.closed)return;throw Error('行情连接未授权');}
        const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
        try{
          this.onopen?.();let buffer='';
          while(!this.closed){
            const {done,value}=await reader.read();if(done)throw Error('行情连接已断开，正在重新连接');
            buffer+=value;if(buffer.length>1000000)throw Error('行情消息超过长度限制');
            let separator;
            while((separator=/\r?\n\r?\n/.exec(buffer))){
              const block=buffer.slice(0,separator.index);buffer=buffer.slice(separator.index+separator[0].length);
              let type='message';const data=[];
              for(const line of block.split(/\r?\n/)){if(line.startsWith('event:'))type=line.slice(6).trim();if(line.startsWith('data:'))data.push(line.slice(5).replace(/^ /,''));}
              if(!this.closed&&data.length)this.dispatchEvent(new MessageEvent(type,{data:data.join('\n')}));
            }
          }
        }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
      }catch(error){if(!this.closed)this.onerror?.(error);}
      if(!this.closed)await new Promise(resolve=>{this.retry=setTimeout(resolve,3000);this.resume=resolve;});
      this.retry=null;this.resume=null;
    }
  }
  close(){this.closed=true;clearTimeout(this.retry);this.resume?.();this.controller.abort();}
}
