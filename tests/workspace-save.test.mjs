import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../prototype/app.js',import.meta.url),'utf8');
const saveCode=source.slice(source.indexOf('let workspaceSaveTask='),source.indexOf('async function saveWorkspace()'));
test('concurrent workspace saves coalesce and persist the latest revision after the in-flight write',async()=>{
 let value=1,release,entered;const saved=[],started=new Promise(r=>entered=r),context={Promise,appReady:true,toast(){},saveWorkspace:async()=>{const snapshot=value;if(!saved.length){entered();await new Promise(r=>release=r);}saved.push(snapshot);return true;}};
 vm.runInNewContext(saveCode+';globalThis.save=persist;',context);
 const first=context.save();await started;value=2;const second=context.save(),third=context.save();assert.equal(first,second);assert.equal(second,third);release();assert.equal(await third,true);assert.deepEqual(saved,[1,2]);
 value=3;assert.equal(await context.save(),true);assert.deepEqual(saved,[1,2,3]);
});
test('failed workspace save returns failure and permits a later retry instead of leaving a poisoned promise',async()=>{
 let succeed=false;const context={Promise,appReady:true,toast(){},saveWorkspace:async()=>succeed};vm.runInNewContext(saveCode+';globalThis.save=persist;',context);assert.equal(await context.save(),false);succeed=true;assert.equal(await context.save(),true);
});
