import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccountSyncProxy} from '../account-sync.mjs';
import {setAccountContext} from '../account-context.mjs';
import {Readable} from 'node:stream';
test('account sync shutdown cancels a pending unlock and never retains its late token',async t=>{
 setAccountContext({descriptor:{username:'test-owner',id:'test-id'},master:new Uint8Array(32)});let reached,release;const started=new Promise(r=>reached=r),calls=[];
 t.mock.method(globalThis,'fetch',async(url,options)=>{calls.push(url);reached();await new Promise(r=>release=r);return Response.json({ok:true,descriptor:{id:'test-id'},token:'test-only-session'});});
 const proxy=createAccountSyncProxy(),req=Readable.from([JSON.stringify({url:'https://personal.example.test',input:null})]);req.method='POST';const responses=[],res={writeHead:status=>responses.push(status),end(){}};
 const work=proxy.handle(req,res,new URL('http://localhost/api/account-sync/status'));await started;const closing=proxy.close();release();await work;await closing;assert.equal(calls.length,1);assert.deepEqual(responses,[400]);await proxy.close();
});
