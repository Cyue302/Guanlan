import {readFile,writeFile,rename,mkdir} from './vault-files.mjs';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {seal,open,vaultContext} from './prototype/account-crypto.js';

// Cloud transports never see the workspace plaintext or the password. Preserve
// the transport ETag verbatim: encryption must not turn CAS into last-writer-wins.
export function encryptedWorkspace(transport,context){return {
  async read(){const r=await transport.read();if(!r)return null;const v=r.state;if(v?.account!==context.descriptor.id)throw Error('云端文件属于其他账户，未覆盖');return {etag:r.etag,state:await open(context.master,v.payload,vaultContext(context.descriptor.id,'sync'))};},
  async commit(etag,state){return transport.commit(etag,{format:'guanlan-encrypted-workspace-1',account:context.descriptor.id,payload:await seal(context.master,state,vaultContext(context.descriptor.id,'sync'))});},
  close(){transport.close?.();}
};}
export function localVaultWorkspace(directory){const file=path.join(directory,'workspace.vault.json');let chain=Promise.resolve();const read=async()=>{let body;try{body=await readFile(file,'utf8');}catch(e){if(e.code==='ENOENT')return null;throw e;}return {etag:createHash('sha256').update(body).digest('hex'),state:JSON.parse(body)};};return {read,commit(etag,state){const work=chain.catch(()=>{}).then(async()=>{const existing=await read();if((existing?.etag||undefined)!==(etag||undefined))return false;await mkdir(directory,{recursive:true,mode:0o700});const temp=`${file}.${randomUUID()}.tmp`;await writeFile(temp,JSON.stringify(state),{mode:0o600,flag:'wx'});await rename(temp,file);return true;});chain=work;return work;}};}
