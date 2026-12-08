import test from 'node:test';
import assert from 'node:assert/strict';
import {AccountEventSource} from '../prototype/auth-event-source.js';
test('authenticated stream parses CRLF frames and signals EOF rather than staying connected',async t=>{
 let controller;const raw=new ReadableStream({start(c){controller=c;}});t.mock.method(globalThis,'fetch',async()=>new Response(raw));const stream=new AccountEventSource('/stream');t.after(()=>stream.close());
 const tick=new Promise(resolve=>stream.addEventListener('tick',e=>resolve(e.data))),error=new Promise(resolve=>stream.onerror=resolve);
 controller.enqueue(new TextEncoder().encode('event: tick\r\ndata: {"price":4}\r\n\r\n'));assert.equal(await tick,'{"price":4}');controller.close();assert.match((await error).message,/断开/);stream.close();
});
test('closing while headers are pending cancels the late response and never opens or delivers it',async t=>{
 let resolve,cancelled=0,opened=0;const pending=new Promise(r=>resolve=r);t.mock.method(globalThis,'fetch',()=>pending);const stream=new AccountEventSource('/stream');stream.onopen=()=>opened++;stream.close();resolve(new Response(new ReadableStream({cancel(){cancelled++;}})));await new Promise(r=>setImmediate(r));assert.equal(opened,0);assert.equal(cancelled,1);
});
