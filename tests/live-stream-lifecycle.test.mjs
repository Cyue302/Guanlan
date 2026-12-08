import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createLiveQuoteHub} from '../market-data/live-stream.mjs';
test('late old socket closure cannot clear current subscriptions; unsubscribed quotes and retries are released',t=>{
 t.mock.timers.enable({apis:['setTimeout']});const sockets=[];
 class Socket extends EventEmitter{constructor(){super();this.readyState=0;this.sent=[];sockets.push(this);}send(s){this.sent.push(JSON.parse(s));}open(){this.readyState=1;this.emit('open');}close(){this.readyState=3;}terminate(){this.close();this.emit('close');}}
 const hub=createLiveQuoteHub({Socket}),ticks=[];hub.setTickRecorder(q=>ticks.push(q));
 const client=symbol=>{const res=new EventEmitter();res.writeHead=()=>{};res.write=()=>{};res.end=()=>{res.writableEnded=true;res.emit('close');};hub.handleStream({},res,new URL('http://localhost/stream?bn='+symbol));return res;};
 const a=client('BTCUSDT'),old=sockets[0];old.open();a.end();t.mock.timers.tick(15000);
 const b=client('BTCUSDT'),current=sockets[1];current.open();old.emit('close');const c=client('BTCUSDT');assert.equal(current.sent.length,1);assert.equal(current.sent[0].method,'SUBSCRIBE');
 current.emit('message',JSON.stringify({s:'REMOVEDUSDT',c:'4',E:Date.now()}));assert.equal(ticks.length,0);current.emit('message',JSON.stringify({s:'BTCUSDT',c:'4',E:Date.now()}));assert.equal(ticks.length,1);
 b.end();c.end();hub.resetTV();hub.close();t.mock.timers.tick(60000);assert.equal(sockets.length,2);
});
