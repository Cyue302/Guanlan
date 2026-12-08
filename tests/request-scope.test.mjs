import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequestScope} from '../prototype/request-scope.js';
test('closing a component aborts its pending request and suppresses late results even if transport ignores abort',async()=>{
 const scope=createRequestScope();let finish,signal;const work=scope.run(s=>{signal=s;return new Promise(r=>finish=r);});scope.close();assert(signal.aborted);finish({ok:true});await assert.rejects(work,{name:'AbortError'});await assert.rejects(scope.run(()=>({ok:true})),{name:'AbortError'});
});
test('component request also honors caller cancellation without closing sibling requests',async()=>{
 const scope=createRequestScope(),caller=new AbortController();let release;const request=scope.run(()=>new Promise(r=>release=r),{signal:caller.signal});caller.abort();release(1);await assert.rejects(request,{name:'AbortError'});assert.equal(await scope.run(()=>2),2);scope.close();
});
