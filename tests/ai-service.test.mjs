import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {createAIService} from '../ai-service.mjs';
import {createChatGPTLoopback} from '../chatgpt-loopback.mjs';
async function fixture(t,options={}){const dir=await mkdtemp(path.join(os.tmpdir(),'guanlan-ai-test-')),storagePath=path.join(dir,'settings.json');const service=createAIService({storagePath,...options});t.after(async()=>{await service.close();await rm(dir,{recursive:true,force:true});});return {service,storagePath};}
async function http(service,{method='GET',pathname='/api/ai/settings',body,headers={}}={}){const req=Readable.from(body===undefined?[]:[JSON.stringify(body)]);req.method=method;req.headers={host:'127.0.0.1:4173',...(body!==undefined?{'content-type':'application/json'}:{}),...headers};let response;const res={writeHead(s){this.status=s;},end(v){response=JSON.parse(v);}};await service.handle(req,res,new URL(pathname,'http://127.0.0.1:4173'));return {status:res.status,body:response};}
test('shared API settings persist without exposing keys and preserve parallel edits',async t=>{
 const {service,storagePath}=await fixture(t);await Promise.all([service.save({api:{model:'test',apiKey:'private-key'}}),service.save({timeoutSeconds:30})]);
 const s=await service.settings();assert.equal(s.api.model,'test');assert.equal(s.timeoutSeconds,30);assert.equal(s.api.hasKey,true);assert.equal(s.api.apiKey,undefined);
 const loaded=createAIService({storagePath});try{assert.deepEqual(await loaded.settings(),s);}finally{await loaded.close();}
 await assert.rejects(service.save({provider:'codex'}));await assert.rejects(service.save({provider:'antigravity'}));
 for(const baseUrl of ['http://remote.example/v1','https://user:pass@api.example','https://api.example?key=x'])await assert.rejects(service.save({api:{baseUrl,apiKey:'new'}}));
 await assert.rejects(service.save({api:{baseUrl:'https://other.example'}}));await service.save({api:{clearKey:true}});assert.equal((await service.settings()).api.hasKey,false);
});
test('pre-release API configuration is rejected without importing credentials',async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'guanlan-ai-old-format-')),storagePath=path.join(dir,'ai.json');
 const original=JSON.stringify({provider:'codex',api:{apiKey:'old-test-key'}});await writeFile(storagePath,original);
 const s=createAIService({storagePath});t.after(async()=>{await s.close();await rm(dir,{recursive:true,force:true});});
 await assert.rejects(s.settings(),/Unsupported AI configuration format/);assert.equal(await readFile(storagePath,'utf8'),original);
});
test('API Responses, Gemini and compatible chat use actual request/response protocols',async t=>{
 for(const format of ['responses','chat-completions','gemini']){
  let sent;const {service}=await fixture(t,{fetcher:async(url,o)=>{sent={url,...o};return Response.json(format==='gemini'?{candidates:[{content:{parts:[{text:'answer'}]}}]}:format==='responses'?{output_text:'answer'}:{choices:[{message:{content:'answer'}}]});}});
  await service.save({provider:'api',api:{format,model:'test',apiKey:'key'}});const j=await service.start({prompt:'question'}),done=await service.wait(j.id);assert.equal(done.state,'completed');assert.equal(done.result.text,'answer');assert.equal(sent.headers[format==='gemini'?'x-goog-api-key':'Authorization'],format==='gemini'?'key':'Bearer key');assert(!JSON.stringify(done).includes('question'));
 }
});
test('cancellation and service shutdown abort pending model bodies',async t=>{
 let started;const ready=new Promise(r=>started=r);const {service}=await fixture(t,{maxConcurrent:1,fetcher:async(u,{signal})=>{started();return new Promise((resolve,reject)=>{signal.addEventListener('abort',()=>reject(signal.reason),{once:true});});}});await service.save({provider:'api',api:{model:'m'}});const j=await service.start({prompt:'q'});await ready;await assert.rejects(service.start({prompt:'q2'}));assert.equal((await service.cancel(j.id)).state,'cancelled');await service.close();await assert.rejects(service.start({prompt:'q3'}));
});
test('HTTP owner API rejects foreign origin, invalid methods and legacy providers',async t=>{
 const {service}=await fixture(t);assert.equal((await http(service,{headers:{origin:'https://evil.example'}})).status,403);assert.equal((await http(service,{method:'POST',pathname:'/api/ai/logout',body:{},headers:{'content-type':'text/plain'}})).status,415);assert.equal((await http(service,{pathname:'/api/ai/providers/codex/status'})).status,404);assert.equal((await http(service,{method:'POST',pathname:'/api/ai/settings',body:{}})).status,404);assert.equal((await http(service)).body.settings.provider,'chatgpt');
});
test('OAuth callback accepts only the current state and is one-shot; shutdown releases listener',async()=>{
 const b=createChatGPTLoopback(),state='a'.repeat(43);const {redirectUri}=await b.oauthListen({state});assert.equal((await fetch(redirectUri+'?state=wrong&code=x')).status,400);assert.equal((await fetch(redirectUri+'?'+new URLSearchParams({state,code:'test',client_id:'oaiapp_fixture'}))).status,200);assert.equal((await b.oauthState({state})).state,'complete');assert.equal((await fetch(redirectUri+'?state='+state)).status,400);await b.oauthClose();await assert.rejects(fetch(redirectUri));
});
