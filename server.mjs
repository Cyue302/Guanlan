import http from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createAccountManager} from './account-manager.mjs';
import {parseStartupCliOptions} from './refresh-config.mjs';
const root=process.env.GUANLAN_STATIC_DIR||path.join(path.dirname(fileURLToPath(import.meta.url)),'prototype');
const accounts=await createAccountManager(),origin=process.env.GUANLAN_WEB_ORIGIN;
if(origin){const u=new URL(origin);if(u.origin!==origin||u.protocol!=='https:'&&!['localhost','127.0.0.1','[::1]'].includes(u.hostname))throw Error('远程账户服务须使用 HTTPS');}
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon'};
const send=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));};
async function body(req){let text='',bytes=0;req.setEncoding?.('utf8');for await(const chunk of req){bytes+=Buffer.byteLength(chunk);if(bytes>32768)throw Error('请求过大');text+=chunk;}return JSON.parse(text);}
const rates=new Map();let activeLogins=0;
const server=http.createServer(async(req,res)=>{
  try{
    if(process.env.GUANLAN_DESKTOP_TOKEN&&req.headers['x-guanlan-desktop']!==process.env.GUANLAN_DESKTOP_TOKEN)return send(res,403,{ok:false});
    if(origin?req.headers.host!==new URL(origin).host:! /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(req.headers.host||''))return send(res,403,{ok:false});
    const url=new URL(req.url,'http://localhost'),route=url.pathname;
    const sameOrigin=(!req.headers.origin||req.headers.origin===(origin||`http://${req.headers.host}`))&&req.headers['sec-fetch-site']!=='cross-site';
    if(!['GET','HEAD','OPTIONS'].includes(req.method)&&(!sameOrigin||! /^application\/json(?:;|$)/i.test(req.headers['content-type']||'')))return send(res,403,{ok:false,error:{message:'仅接受本站 JSON 请求'}});
    const token=String(req.headers['x-guanlan-session']||''),session=accounts.session(token);
    if(route==='/api/market/logo'&&req.method==='GET'){const {handleLogoRequest}=await import('./market-data/live-extras.mjs');await handleLogoRequest(res,url.searchParams.get('symbol'));return;}
    if(route==='/api/accounts/status'&&req.method==='GET')return send(res,200,{ok:true,configured:(await accounts.list()).length>0,authenticated:!!session,username:session?.username,local:!origin,idleTimeout:session?.timeout??900000});
    if(['/api/accounts/register','/api/accounts/login','/api/accounts/recover','/api/accounts/unlock'].includes(route)&&req.method==='POST'){
      const ip=req.socket.remoteAddress,time=Date.now();for(const [k,r]of rates)if(time-r.start>600000)rates.delete(k);const rate=rates.get(ip)||{start:time,count:0};
      if(rate.count>=10||activeLogins>=2)return send(res,429,{ok:false,error:{message:'尝试次数过多，请稍后重试'}});
      rates.set(ip,rate);rate.count++;activeLogins++;
      try{const input=await body(req);let result;
        if(route.endsWith('/register')){if(origin&&(await accounts.list()).length&&!session)throw Error('请先登录已有账户，再添加新用户');result=await accounts.register(input.username,input.password);}
        else if(route.endsWith('/recover'))result=await accounts.recover(input.username,input.recoveryKey,input.descriptor);
        else if(route.endsWith('/unlock'))result=await accounts.unlock(input.username,input.master);
        else result=await accounts.login(input.username,input.password);
        rates.delete(ip);return send(res,200,result);
      }catch(e){return send(res,400,{ok:false,error:{message:e.message}});}finally{activeLogins--;}
    }
    if(route==='/api/accounts/lock'&&req.method==='POST'){await accounts.lock(token);return send(res,200,{ok:true});}
    if(route==='/api/accounts/activity'&&req.method==='POST'){try{const ok=accounts.touch(token,await body(req));return send(res,ok?200:401,{ok});}catch(error){return send(res,400,{ok:false,error:{message:error.message}});}}
    if(route==='/api/web-auth/status')return send(res,200,{ok:true,enabled:true,authenticated:!!session,username:session?.username});
    if(route.startsWith('/api/')){
      if(!session)return send(res,401,{ok:false,error:{code:'ACCOUNT_LOCKED',message:'请登录或解锁账户'}});
      const target=session.runtime;
      const headers={...req.headers,host:`127.0.0.1:${target.port}`,origin:`http://127.0.0.1:${target.port}`,'x-guanlan-desktop':target.token};delete headers['x-guanlan-session'];delete headers.cookie;delete headers['sec-fetch-site'];
      session.responses.add(res);res.on('close',()=>session.responses.delete(res));
      const forward=http.request({hostname:'127.0.0.1',port:target.port,path:req.url,method:req.method,headers},upstream=>{res.writeHead(upstream.statusCode,upstream.headers);upstream.pipe(res);});
      req.on('aborted',()=>forward.destroy());res.on('close',()=>forward.destroy());forward.on('error',()=>{if(!res.headersSent)send(res,502,{ok:false,error:{message:'账户服务连接中断，请重新登录'}});else res.destroy();});req.pipe(forward);return;
    }
    if(!['GET','HEAD'].includes(req.method))return send(res,405,{ok:false});
    const pathname=decodeURIComponent(route==='/'||route==='/login'||route==='/web-login.html'?'/index.html':route),file=path.resolve(root,'.'+pathname);
    if(!file.startsWith(root+path.sep)||!(await stat(file)).isFile())return send(res,404,{ok:false});
    res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' https: http:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'"});res.end(req.method==='HEAD'?undefined:await readFile(file));
  }catch(error){if(!res.headersSent)send(res,error.code==='ENOENT'?404:500,{ok:false,error:{message:'请求未完成，原有资料未覆盖'}});else res.destroy();}
});
server.listen(parseStartupCliOptions().port,'127.0.0.1',()=>{const port=server.address().port;console.log(`观澜服务已启动： http://127.0.0.1:${port}`);process.parentPort?.postMessage({type:'ready',port});});
let closing=false;async function close(){if(closing)return;closing=true;server.close();await accounts.close();process.exit(0);}
process.parentPort?.on('message',e=>{if(e.data?.type==='shutdown')void close();});process.on('SIGINT',close);process.on('SIGTERM',close);
