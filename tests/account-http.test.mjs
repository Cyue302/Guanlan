import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,readFile,readdir} from 'node:fs/promises';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import http from 'node:http';
import vm from 'node:vm';
import {aiRequest} from '../prototype/ai-client.js';
import path from 'node:path';
import os from 'node:os';
const password='account-http-private-test-password';
async function start(t,existing){const directory=existing||await mkdtemp(path.join(os.tmpdir(),'guanlan-account-http-')),child=spawn(process.execPath,[path.resolve('server.mjs')],{env:{...process.env,GUANLAN_DATA_DIR:directory,GUANLAN_AI_CONFIG:path.join(directory,'ai.json'),GUANLAN_TV_DIR:path.join(directory,'tv'),SYNC_DATA_DIR:path.join(directory,'sync'),GUANLAN_WEB_ORIGIN:'',GUANLAN_DESKTOP_TOKEN:'',GUANLAN_SYNC_WEBDAV_URL:'',GUANLAN_SYNC_S3_BUCKET:'',PORT:'0'},stdio:['ignore','pipe','pipe']});let stderr='';child.stderr.on('data',data=>stderr+=data);
 const url=await new Promise((resolve,reject)=>{let output='';const timer=setTimeout(()=>reject(Error('server timeout '+stderr)),10000);child.stdout.on('data',data=>{output+=data;const m=output.match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0]);}});child.on('exit',code=>{clearTimeout(timer);reject(Error('server exit '+code+' '+stderr));});});
 t.after(async()=>{if(child.exitCode===null){child.kill();await once(child,'exit');}await rm(directory,{recursive:true,force:true});});
 return {url,directory,async stop(){if(child.exitCode===null){child.kill();await once(child,'exit');}},async call(route,body,token){const r=await fetch(url+route,{method:body?'POST':'GET',headers:{...(body?{'Content-Type':'application/json'}:{}),...(token?{'X-Guanlan-Session':token}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,...await r.json()};}};
}
async function webdav(t){const objects=new Map(),server=http.createServer(async(req,res)=>{const name=new URL(req.url,'http://dav').pathname,current=objects.get(name);const reply=(status,body,headers={})=>{res.writeHead(status,headers);res.end(body);};if(req.method==='GET'){if(!current)return reply(404);if(req.headers['if-none-match']===current.etag)return reply(304,undefined,{ETag:current.etag});return reply(200,current.body,{ETag:current.etag});}if(req.method==='DELETE'){objects.delete(name);return reply(204);}if(req.method==='PUT'){let body='';for await(const c of req)body+=c;const latest=objects.get(name);if(req.headers['if-none-match']==='*'&&latest||req.headers['if-match']&&req.headers['if-match']!==latest?.etag)return reply(412);const etag='"'+createHash('sha256').update(body).digest('hex')+'"';objects.set(name,{body,etag});return reply(201,undefined,{ETag:etag});}reply(405);});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));return {url:`http://127.0.0.1:${server.address().port}/workspace.json`,objects};}
const note=(text,baseRev=0)=>({id:'note:private-note',kind:'note',scope:'notes',deleted:false,value:{id:'private-note',title:text,body:text},baseRev,opId:crypto.randomUUID()});
test('real HTTP account backends isolate local state; personal server proxy and encrypted WebDAV preserve conflicts',{timeout:60000},async t=>{
 const a=await start(t),b=await start(t),c=await start(t),dav=await webdav(t);
 const alice=await a.call('/api/accounts/register',{username:'alice',password}),alice2=await b.call('/api/accounts/register',{username:'alice',password}),wrong=await c.call('/api/accounts/register',{username:'alice',password:'different-test-password-2026'}),bob=await a.call('/api/accounts/register',{username:'bob',password});
 for(const user of [alice,alice2,wrong,bob])assert.equal(user.ok,true,JSON.stringify(user.error));
 assert.equal((await a.call('/api/market/catalog')).status,401);
 assert.equal((await a.call('/api/accounts/login',{username:'alice',password:'incorrect-test-password'})).ok,false);
 const initial=await a.call('/api/sync/status',null,alice.token);
 const sent=await a.call('/api/sync/exchange',{version:1,serverId:initial.serverId,deviceId:'device-local-a',cursor:0,operations:[note('LOCAL-PRIVATE-MARKER')]},alice.token);assert.equal(sent.acknowledgements[0].status,'accepted');
 const bobStatus=await a.call('/api/sync/status',null,bob.token);const isolated=await a.call('/api/sync/exchange',{version:1,serverId:bobStatus.serverId,deviceId:'device-local-b',cursor:0,operations:[]},bob.token);assert.deepEqual(isolated.changes,[]);
 const remote=await b.call('/api/account-sync/status',{url:a.url,input:null},alice2.token);assert.equal(remote.ok,true,JSON.stringify(remote.error));
 const pulled=await b.call('/api/account-sync/exchange',{url:a.url,input:{version:1,serverId:remote.serverId,deviceId:'device-remote',cursor:0,operations:[]}},alice2.token);assert.equal(pulled.changes[0].value.body,'LOCAL-PRIVATE-MARKER');
 const configure=(server,token)=>server.call('/api/sync/storage-settings',{action:'save',config:{kind:'webdav',url:dav.url,username:'',password:''}},token);
 assert.equal((await configure(a,alice.token)).ok,true);assert.equal((await configure(b,alice2.token)).ok,true);
 const cloud=await a.call('/api/sync/status',null,alice.token);
 const exchange=(server,token,id,operations)=>server.call('/api/sync/exchange',{version:1,serverId:cloud.serverId,deviceId:id,cursor:0,operations},token);
 const results=await Promise.all([exchange(a,alice.token,'device-webdav-a',[note('CLOUD-PRIVATE-ALPHA')]),exchange(b,alice2.token,'device-webdav-b',[note('CLOUD-PRIVATE-BETA')])]);assert(results.every(x=>x.ok));
 const both=await exchange(a,alice.token,'device-webdav-a',[]);assert.equal(both.conflicts.length,1);
 const conflict=both.conflicts[0],resolved=await a.call('/api/sync/resolve',{serverId:cloud.serverId,conflictId:conflict.id,choice:'both',expectedRev:both.changes.find(x=>x.id===conflict.entityId).rev,deviceId:'device-webdav-a'},alice.token);assert.equal(resolved.ok,true,JSON.stringify(resolved.error));
 const final=await exchange(b,alice2.token,'device-webdav-b',[]);assert.equal(final.conflicts.length,0);assert.equal(final.changes.filter(x=>!x.deleted).length,2);
 const before=JSON.stringify([...dav.objects]);assert(!before.includes('CLOUD-PRIVATE'));assert.equal((await configure(c,wrong.token)).ok,false);assert.equal(JSON.stringify([...dav.objects]),before);
 assert.equal((await configure(a,bob.token)).ok,true);assert.equal(dav.objects.size,2);const bobCloudStatus=await a.call('/api/sync/status',null,bob.token);const bobCloud=await a.call('/api/sync/exchange',{version:1,serverId:bobCloudStatus.serverId,deviceId:'device-bob-webdav',cursor:0,operations:[]},bob.token);assert.deepEqual(bobCloud.changes,[]);
 async function scan(dir){for(const e of await readdir(dir,{withFileTypes:true})){const file=path.join(dir,e.name);if(e.isDirectory())await scan(file);else{const text=await readFile(file,'utf8');assert(!text.includes('LOCAL-PRIVATE-MARKER'));assert(!text.includes('CLOUD-PRIVATE-ALPHA'));assert(!text.includes(password));}}}await scan(a.directory);await scan(b.directory);
 await a.call('/api/accounts/lock',{},alice.token);assert.equal((await a.call('/api/sync/status',null,alice.token)).status,401);assert.equal((await a.call('/api/sync/status',null,bob.token)).ok,true);
});

test('encrypted account files survive full process restart without a persisted session',{timeout:30000},async t=>{
 const a=await start(t),owner=await a.call('/api/accounts/register',{username:'restart-owner',password}),bob=await a.call('/api/accounts/register',{username:'restart-other',password});
 assert.equal(owner.descriptor.legacyOwner,undefined);assert.equal(bob.descriptor.legacyOwner,undefined);
 const denied=await a.call('/api/ai/login',{provider:'codex'},bob.token);assert.equal(denied.ok,false);
 const status=await a.call('/api/sync/status',null,owner.token);
 await a.call('/api/sync/exchange',{version:1,serverId:status.serverId,deviceId:'restart-writer',cursor:0,operations:[note('PERSIST-THROUGH-PROCESS-RESTART')]},owner.token);
 await a.stop();const restarted=await start(t,a.directory);
 assert.equal((await restarted.call('/api/sync/status',null,owner.token)).status,401);
 const login=await restarted.call('/api/accounts/login',{username:'restart-owner',password});assert.equal(login.ok,true);
 const restored=await restarted.call('/api/sync/exchange',{version:1,serverId:status.serverId,deviceId:'restart-reader',cursor:0,operations:[]},login.token);
 assert(restored.changes.some(x=>x.value.body==='PERSIST-THROUGH-PROCESS-RESTART'));
});

test('account HTTP boundary enforces Host, JSON, origin, session separation and login rate limits',async t=>{
 const a=await start(t);
 const raw=(route,{method='GET',headers={},body}={})=>new Promise((resolve,reject)=>{
   const req=http.request(a.url+route,{method,headers},res=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,text:Buffer.concat(chunks).toString(),headers:res.headers}));});req.on('error',reject);req.end(body);
 });
 assert.equal((await raw('/api/accounts/status',{headers:{Host:'evil.test'}})).status,403);
 for(const headers of [{Origin:'https://evil.test','Content-Type':'application/json'},{'Sec-Fetch-Site':'cross-site','Content-Type':'application/json'},{'Content-Type':'text/plain'}])assert.equal((await raw('/api/accounts/register',{method:'POST',headers,body:'{}'})).status,403);
 const owner=await a.call('/api/accounts/register',{username:'boundary-owner',password});assert.equal(owner.ok,true);
 for(const headers of [{Cookie:`guanlan-session=${owner.token}`},{Authorization:`Bearer ${owner.token}`},{'x-guanlan-authenticated':'true'}])assert.equal((await raw('/api/ai/settings',{headers})).status,401);
 assert.equal((await raw('/api/ai/settings',{headers:{'X-Guanlan-Session':owner.token}})).status,200);
 assert.equal((await raw('/login')).status,200);assert.equal((await raw('/web-login.html')).status,200);assert.equal((await raw('/missing-static-file.js')).status,404);
 assert.equal((await raw('/api/accounts/lock',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://evil.test','X-Guanlan-Session':owner.token},body:'{}'})).status,403);
 assert.equal((await a.call('/api/sync/status',null,owner.token)).ok,true);
 for(let i=0;i<10;i++)assert.equal((await a.call('/api/accounts/login',{username:'absent-user',password})).status,400);
 assert.equal((await a.call('/api/accounts/login',{username:'boundary-owner',password})).status,429);
});


test('bodyless alert deletion and AI cancellation pass the real authenticated JSON boundary',async t=>{
 const server=await start(t),owner=await server.call('/api/accounts/register',{username:'delete-owner',password});assert.equal(owner.ok,true);
 const nativeFetch=globalThis.fetch;
 const browserFetch=(url,options={})=>nativeFetch(server.url+url,{...options,headers:{...options.headers,'X-Guanlan-Session':owner.token}});
 const source=await readFile(new URL('../prototype/app.js',import.meta.url),'utf8');
 const request=vm.runInNewContext(source.slice(source.indexOf('async function alertRequest('),source.indexOf('function closeChartMoreMenu('))+';alertRequest',{personalSync:null,fetch:browserFetch});
 const created=await request('','POST',{asset:'btc',source:'binance',price:1,condition:'below'});assert.equal(created.ok,true);
 assert.equal((await request('/'+created.record.id,'DELETE')).ok,true);
 assert.equal((await request()).records.some(r=>r.id===created.record.id),false);
 t.mock.method(globalThis,'fetch',browserFetch);
 await assert.rejects(aiRequest('/jobs/00000000-0000-0000-0000-000000000000',{method:'DELETE'}),/任务不存在/);
});
