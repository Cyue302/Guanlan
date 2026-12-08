import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
test('closing the native verification window releases its session hook and closed polling is idempotent',async()=>{
 let window,hook,clears=0;
 const ses={setUserAgent(){},setPermissionRequestHandler(){},cookies:{set:async()=>{},get:async()=>[]},webRequest:{onCompleted(...args){hook=args.at(-1);}},async clearStorageData(){clears++;}};
 class Window extends EventEmitter{constructor(){super();window=this;this.webContents=new EventEmitter();this.webContents.setWindowOpenHandler=()=>{};}isDestroyed(){return !!this.closed;}isMinimized(){return false;}show(){}focus(){}async loadURL(){}close(){this.closed=true;this.emit('closed');}}
 const module={exports:{}};vm.runInNewContext(readFileSync(new URL('../desktop/verification.cjs',import.meta.url),'utf8'),{module,URL,console,require:name=>name==='electron'?{BrowserWindow:Window,session:{fromPartition:()=>ses},app:{focus(){}}}:{randomUUID}});
 const owner=module.exports.createVerificationWindows(()=>null),opened=await owner.handle('open',{factor:'totp',cookies:[]});assert.equal(typeof hook,'function');window.close();await owner.closeAll();assert.equal(hook,null);assert.equal(clears,1);
 const result=await owner.handle('cookies',opened);assert.equal(result.closed,true);assert.equal(result.cookies.length,0);await owner.handle('close',opened);assert.equal(clears,1);
});
