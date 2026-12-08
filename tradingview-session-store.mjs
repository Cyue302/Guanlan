import {open,mkdir,lstat,chmod,rename,unlink} from 'node:fs/promises';
import {constants} from 'node:fs';
import {randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import {accountContext} from './account-context.mjs';
import * as vaultFiles from './vault-files.mjs';

const cookieNames=new Set(['sessionid','sessionid_sign','device_t','csrftoken']);
const domains=new Set(['tradingview.com','www.tradingview.com','cn.tradingview.com','auth.tradingview.com']);
const maxBytes=131072;
function storageError(){const error=new Error('本机 TradingView 会话文件无法读取或保存，请检查本机文件权限');error.code='TV_SESSION_STORE_ERROR';return error;}

// Only the login cookies are retained. Short-lived chart tokens are obtained again
// from the official profile after every process restart.
function normalize(record){
  if(!record||record.version!==1||typeof record.username!=='string'||!record.username.trim()||record.username.length>160||!Number.isFinite(record.savedAt)||record.savedAt<=0||!Array.isArray(record.cookies)||!record.cookies.length||record.cookies.length>16)throw storageError();
  const seen=new Set();
  const cookies=record.cookies.map(c=>{
    if(!c||!cookieNames.has(c.name)||typeof c.value!=='string'||!c.value||c.value.length>8192||/[;\s\x00-\x1f\x7f]/.test(c.value)||typeof c.domain!=='string'||!domains.has(c.domain.replace(/^\./,''))||typeof c.path!=='string'||!c.path.startsWith('/')||c.path.length>1024||/[\r\n]/.test(c.path))throw storageError();
    const identity=[c.name,c.domain,c.path].join('|');if(seen.has(identity))throw storageError();seen.add(identity);
    const result={name:c.name,value:c.value,domain:c.domain,path:c.path,secure:true,httpOnly:c.httpOnly!==false};
    if(Number.isFinite(c.expires))result.expires=c.expires;
    return result;
  });
  return {version:1,username:record.username,cookies,savedAt:record.savedAt};
}

export function createTradingViewSessionStore({directory=process.env.GUANLAN_TV_DIR||path.join(os.homedir(),'.guanlan','tradingview')}={}){
  if(accountContext()){
    const file=path.join(directory,'session.vault.json');let chain=Promise.resolve();
    const run=work=>{const result=chain.catch(()=>{}).then(work);chain=result;return result;};
    return {load:()=>run(async()=>{try{return normalize(JSON.parse(await vaultFiles.readFile(file,'utf8')));}catch(e){if(e.code==='ENOENT')return null;throw storageError();}}),
      save:record=>run(async()=>{const value=normalize(record);await mkdir(directory,{recursive:true,mode:0o700});const temporary=`${file}.tmp`;await vaultFiles.writeFile(temporary,JSON.stringify(value),{mode:0o600});await vaultFiles.rename(temporary,file);}),
      clear:()=>run(()=>unlink(file).catch(e=>{if(e.code!=='ENOENT')throw e;}))};
  }
  const sessionFile=path.join(directory,'session.enc.json'),keyFile=path.join(directory,'session.key');
  let chain=Promise.resolve();
  const queued=work=>{const result=chain.catch(()=>{}).then(work);chain=result.catch(()=>{});return result;};
  async function prepare(){
    await mkdir(directory,{recursive:true,mode:0o700});
    const info=await lstat(directory);if(!info.isDirectory()||info.isSymbolicLink())throw storageError();
    await chmod(directory,0o700);
  }
  async function readPrivate(file,limit=maxBytes){
    const linkInfo=await lstat(file);if(linkInfo.isSymbolicLink())throw storageError();
    const handle=await open(file,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
    try{const info=await handle.stat();if(!info.isFile()||info.size>limit)throw storageError();await handle.chmod(0o600);return await handle.readFile();}finally{await handle.close();}
  }
  async function key(create){
    try{const bytes=await readPrivate(keyFile,32);if(bytes.length!==32)throw storageError();return bytes;}
    catch(error){
      if(error.code!=='ENOENT'||!create)throw error;
      const bytes=randomBytes(32);let handle;
      try{handle=await open(keyFile,'wx',0o600);await handle.writeFile(bytes);await handle.sync();return bytes;}
      catch(e){if(e.code==='EEXIST')return key(false);throw e;}
      finally{await handle?.close();}
    }
  }
  async function save(record){
    const value=normalize(record);await prepare();
    // Never replace a lost key when an older encrypted session still exists.
    let exists=false;try{await lstat(sessionFile);exists=true;}catch(error){if(error.code!=='ENOENT')throw error;}
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',await key(!exists),iv);
    cipher.setAAD(Buffer.from('guanlan.tradingview.session.v1'));
    const encrypted=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
    const body=JSON.stringify({version:1,algorithm:'aes-256-gcm',iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),ciphertext:encrypted.toString('base64')});
    if(Buffer.byteLength(body)>maxBytes)throw storageError();
    const temporary=path.join(directory,`.session-${randomBytes(12).toString('hex')}.tmp`);let handle;
    try{handle=await open(temporary,'wx',0o600);await handle.writeFile(body);await handle.sync();await handle.close();handle=null;await rename(temporary,sessionFile);}
    finally{await handle?.close();await unlink(temporary).catch(error=>{if(error.code!=='ENOENT')throw error;});}
  }
  async function load(){
    let content;
    try{content=await readPrivate(sessionFile);}catch(error){if(error.code==='ENOENT')return null;throw error;}
    await prepare();
    const envelope=JSON.parse(content.toString('utf8'));
    if(envelope.version!==1||envelope.algorithm!=='aes-256-gcm'||!['iv','tag','ciphertext'].every(k=>typeof envelope[k]==='string'&&/^[A-Za-z0-9+/]*={0,2}$/.test(envelope[k])))throw storageError();
    const iv=Buffer.from(envelope.iv,'base64'),tag=Buffer.from(envelope.tag,'base64');if(iv.length!==12||tag.length!==16)throw storageError();
    const decipher=createDecipheriv('aes-256-gcm',await key(false),iv);decipher.setAAD(Buffer.from('guanlan.tradingview.session.v1'));decipher.setAuthTag(tag);
    return normalize(JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext,'base64')),decipher.final()]).toString('utf8')));
  }
  async function clear(){try{await unlink(sessionFile);}catch(error){if(error.code!=='ENOENT')throw error;}}
  const protect=fn=>queued(async()=>{try{return await fn();}catch{throw storageError();}});
  return {load:()=>protect(load),save:record=>protect(()=>save(record)),clear:()=>protect(clear)};
}
