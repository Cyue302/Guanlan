import test from 'node:test';
import assert from 'node:assert/strict';
import {indexedDB} from 'fake-indexeddb';
import {createAccount} from '../prototype/account-crypto.js';
import {setVaultSession} from '../prototype/vault-session.js';
import {openAccountStorage,clearAccountMemory,accountStorage,flushAccountStorage} from '../prototype/account-storage.js';
import {createMobileTVAuth,cleanTVCookies} from '../prototype/mobile-tv-auth.js';
import {verifyChatGPTIdentity} from '../prototype/mobile-chatgpt.js';
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
async function account(){globalThis.indexedDB=indexedDB;const session=await createAccount('native-auth-test-'+crypto.randomUUID(),'Disposable-test-123456');setVaultSession(session);await openAccountStorage();return ()=>{clearAccountMemory();session.master.fill(0);session.dataKey.fill(0);setVaultSession(null);};}
const profile=()=>new Response('var user={"username":"test-user","auth_token":"verified-token","pro_plan":""};');
test('native TV persists only verified sessions, restores, and cancels delayed identity responses',async()=>{
 const cleanup=await account();let native={state:'open'},reads=0,gate=null;
 const bridge={tvOpen:async()=>{},tvState:async()=>native,tvClose:async()=>{native={state:'cancelled'};}};
 const auth=createMobileTVAuth({bridge,fetcher:async()=>{reads++;if(gate)await gate.promise;return profile();},verifyMarket:async()=>{}});
 try{
  await auth.operation('start');native={state:'complete',cookie:'sessionid=private; tracking=omit'};
  assert.equal((await auth.operation('status')).connected,true);assert.equal(reads,1);assert(!accountStorage.getItem('guanlan.mobile.tradingview.v1').includes('tracking'));
  await auth.close();assert.equal((await auth.operation('status')).connected,true);assert.equal(reads,2);
  await auth.operation('logout');assert.equal(accountStorage.getItem('guanlan.mobile.tradingview.v1'),null);
  await auth.operation('start');native={state:'complete',cookie:'sessionid=late'};gate=deferred();const pending=auth.operation('status');await new Promise(r=>setImmediate(r));await auth.operation('logout');gate.resolve();await pending;
  assert.equal(accountStorage.getItem('guanlan.mobile.tradingview.v1'),null);assert.equal((await auth.operation('status')).connected,false);
 }finally{await auth.close();cleanup();}
});
test('invalid cookie headers and incomplete official identity never authorize account data',async()=>{
 assert.throws(()=>cleanTVCookies(null));assert.equal(cleanTVCookies('sessionid=x\r\nInjected:yes; csrftoken=safe'),'csrftoken=safe');
 const cleanup=await account();const auth=createMobileTVAuth({bridge:{tvOpen:async()=>{},tvClose:async()=>{},tvState:async()=>({state:'complete',cookie:'sessionid=not-verified'})},fetcher:async()=>new Response('var user={};'),verifyMarket:async()=>{}});
 try{await auth.operation('start');assert.equal((await auth.operation('status')).connected,false);assert.equal(accountStorage.getItem('guanlan.mobile.tradingview.v1'),null);}finally{await auth.close();cleanup();}
});
test('ChatGPT identity validates signature, issuer, audience, expiry and nonce',async()=>{
 const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'test',use:'sig',alg:'RS256'};
 const encode=value=>Buffer.from(typeof value==='string'?value:JSON.stringify(value)).toString('base64url');
 const sign=async claims=>{const data=encode({alg:'RS256',kid:'test'})+'.'+encode(claims);return data+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(data))).toString('base64url');};
 const base={iss:'https://auth.openai.com',aud:'oaiapp_test',sub:'account-1',nonce:'nonce',exp:Date.now()/1000+300};
 const fetcher=async url=>new Response(JSON.stringify(url.endsWith('openid-configuration')?{issuer:'https://auth.openai.com',jwks_uri:'https://auth.openai.com/jwks'}:{keys:[jwk]}));
 const options={fetcher,clientId:'oaiapp_test',nonce:'nonce'};assert.equal((await verifyChatGPTIdentity(await sign(base),options)).subject,'account-1');
 for(const change of [{iss:'https://evil.example'},{aud:'other'},{nonce:'old'},{exp:1}])await assert.rejects(verifyChatGPTIdentity(await sign({...base,...change}),options));
 const jwt=await sign(base);const parts=jwt.split('.');parts[1]=encode({...base,sub:'tampered'});await assert.rejects(verifyChatGPTIdentity(parts.join('.'),options));
});

test('overlapping ChatGPT callback polls exchange once and remain pending until identity is verified',async()=>{
 const {createMobileChatGPT}=await import('../prototype/mobile-chatgpt.js');const cleanup=await account();const previous=globalThis.localStorage;globalThis.localStorage={getItem:()=>null,setItem:()=>{}};
 const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'test'};
 const gate=deferred();let authorization,exchanges=0;const redirectUri='http://127.0.0.1:12345/auth/callback';
 const bridge={oauthClose:async()=>{},oauthListen:async()=>({redirectUri}),openExternal:async({url})=>{authorization=new URL(url);},oauthState:async()=>({state:'complete',callback:redirectUri+'?'+new URLSearchParams({state:authorization.searchParams.get('state'),code:'single-use-test',client_id:'oaiapp_test'})})};
 const fetcher=async url=>{
  if(url.endsWith('/oauth/token')){exchanges++;await gate.promise;const e=v=>Buffer.from(JSON.stringify(v)).toString('base64url');const data=e({alg:'RS256',kid:'test'})+'.'+e({iss:'https://auth.openai.com',aud:'oaiapp_test',sub:'account',nonce:authorization.searchParams.get('nonce'),exp:Date.now()/1000+300});const sig=Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(data))).toString('base64url');return Response.json({access_token:'test-only',token_type:'bearer',expires_in:300,scope:'chatgpt.tokens.use.direct',id_token:data+'.'+sig});}
  return Response.json(url.endsWith('openid-configuration')?{issuer:'https://auth.openai.com',jwks_uri:'https://auth.openai.com/jwks'}:{keys:[jwk]});
 };
 const auth=createMobileChatGPT({bridge,fetcher});try{await auth.start();const first=auth.poll();await new Promise(r=>setImmediate(r));assert.equal(auth.status().pending,true);const second=auth.poll();assert.strictEqual(first,second);gate.resolve();assert.equal((await first).sharing,true);assert.equal(auth.status().pending,false);assert.equal(exchanges,1);}finally{await auth.logout();globalThis.localStorage=previous;cleanup();}
});
