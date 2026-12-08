import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,stat,rm,unlink,symlink} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createTradingViewSessionStore} from '../tradingview-session-store.mjs';

const record=()=>({version:1,username:'test-account',savedAt:Date.now(),cookies:[{name:'sessionid',value:'private-test-cookie',domain:'.tradingview.com',path:'/',expires:1900000000}],authToken:'must-not-save-token',password:'must-not-save-password'});
async function fixture(t){const directory=await mkdtemp(path.join(os.tmpdir(),'tv-store-test-'));t.after(()=>rm(directory,{recursive:true,force:true}));return {directory,store:createTradingViewSessionStore({directory}),session:path.join(directory,'session.enc.json'),key:path.join(directory,'session.key')};}

test('a new process store restores encrypted cookies, never chart tokens or passwords',async t=>{
 const f=await fixture(t);assert.equal(await f.store.load(),null);const input=record();await f.store.save(input);
 const bytes=await readFile(f.session,'utf8');assert.doesNotMatch(bytes,/private-test-cookie|test-account|must-not-save/);
 const restored=await createTradingViewSessionStore({directory:f.directory}).load();assert.equal(restored.username,input.username);assert.equal(restored.cookies[0].value,input.cookies[0].value);assert.equal(restored.authToken,undefined);assert.equal(restored.password,undefined);
 if(process.platform!=='win32'){assert.equal((await stat(f.session)).mode&0o777,0o600);assert.equal((await stat(f.key)).mode&0o777,0o600);assert.equal((await stat(f.directory)).mode&0o777,0o700);}
});
test('clear removes the saved login and remains cleared in a recreated store',async t=>{const f=await fixture(t);await f.store.save(record());await f.store.clear();assert.equal(await createTradingViewSessionStore({directory:f.directory}).load(),null);await f.store.clear();});
test('ciphertext tampering fails closed with no credential details in errors',async t=>{const f=await fixture(t);await f.store.save(record());const envelope=JSON.parse(await readFile(f.session));envelope.tag=Buffer.alloc(16).toString('base64');await writeFile(f.session,JSON.stringify(envelope));await assert.rejects(f.store.load(),e=>e.code==='TV_SESSION_STORE_ERROR'&&!/private-test-cookie/.test(e.message));});
test('missing encryption key never overwrites an existing encrypted session',async t=>{const f=await fixture(t);await f.store.save(record());const before=await readFile(f.session);await unlink(f.key);await assert.rejects(f.store.load());await assert.rejects(f.store.save(record()));assert.deepEqual(await readFile(f.session),before);});
test('invalid cookie domains and header injection cannot be persisted',async t=>{const f=await fixture(t);for(const overrides of [{domain:'evil.test'},{value:'secret\r\nX-Foo: bad'},{name:'unrelated_cookie'}]){const input=record();Object.assign(input.cookies[0],overrides);await assert.rejects(f.store.save(input));}assert.equal(await f.store.load(),null);});
test('saved payload is atomically replaced and an ordered clear wins over earlier saves',async t=>{const f=await fixture(t);await Promise.all([f.store.save(record()),f.store.save({...record(),username:'new-account'}),f.store.clear()]);assert.equal(await f.store.load(),null);await f.store.save({...record(),username:'final-account'});assert.equal((await f.store.load()).username,'final-account');});
test('a symlink key is rejected without changing the other file',async t=>{const f=await fixture(t);const outside=path.join(f.directory,'other-key');await writeFile(outside,Buffer.alloc(32),{mode:0o644});try{await symlink(outside,f.key);}catch(e){if(process.platform==='win32'&&e.code==='EPERM'){t.skip('Windows symlink privilege unavailable');return;}throw e;}await assert.rejects(f.store.save(record()));if(process.platform!=='win32')assert.equal((await stat(outside)).mode&0o777,0o644);});
