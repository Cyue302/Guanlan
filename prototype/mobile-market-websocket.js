// Only the small EventEmitter surface used by the shared TV public provider.
export default class MobileMarketWebSocket {
  constructor(url) {
    this.socket=new globalThis.WebSocket(url);this.listeners=[];
  }
  on(type,fn) {
    const handler=type==='message'?event=>fn(event.data):fn;
    this.listeners.push([type,handler]);this.socket.addEventListener(type,handler);return this;
  }
  send(value){this.socket.send(value);}
  removeAllListeners(){for(const [type,fn] of this.listeners)this.socket.removeEventListener(type,fn);this.listeners=[];}
  terminate(){try{this.socket.close();}catch{}this.removeAllListeners();}
}
