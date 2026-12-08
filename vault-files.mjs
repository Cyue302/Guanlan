import * as fs from 'node:fs/promises';
import * as sync from 'node:fs';
import path from 'node:path';
import {randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
import {accountContext} from './account-context.mjs';
export {mkdir,chmod,access,mkdtemp,readdir,rm} from 'node:fs/promises';
const relative=(file,c)=>{const p=path.relative(c.directory,path.resolve(String(file)));return p&&!p.startsWith('..')&&!path.isAbsolute(p)?p.replaceAll('\\','/'):null;};
function aad(c,file){return Buffer.from(`guanlan-file-v1/${c.descriptor.id}/${relative(file,c)}`);}
export function encryptFile(c,file,body){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',c.dataKey,iv);cipher.setAAD(aad(c,file));return JSON.stringify({format:'guanlan-file-v1',iv:iv.toString('base64'),tag:'',ciphertext:Buffer.concat([cipher.update(body),cipher.final()]).toString('base64'),...{tag:cipher.getAuthTag().toString('base64')}});}
export function decryptFile(c,file,body){const b=JSON.parse(body);if(b.format!=='guanlan-file-v1')throw Error('账户文件未加密，拒绝读取');const d=createDecipheriv('aes-256-gcm',c.dataKey,Buffer.from(b.iv,'base64'));d.setAAD(aad(c,file));d.setAuthTag(Buffer.from(b.tag,'base64'));return Buffer.concat([d.update(Buffer.from(b.ciphertext,'base64')),d.final()]);}
export async function readFile(file,options){const c=accountContext();if(!c||!relative(file,c))return fs.readFile(file,options);const bytes=decryptFile(c,file,await fs.readFile(file));const encoding=typeof options==='string'?options:options?.encoding;return encoding?bytes.toString(encoding):bytes;}
export async function writeFile(file,body,options){const c=accountContext();if(c&&relative(file,c))body=encryptFile(c,file,typeof body==='string'?Buffer.from(body,typeof options==='string'?options:options?.encoding||'utf8'):body);return fs.writeFile(file,body,options);}
export async function rename(from,to){const c=accountContext();if(c&&relative(from,c)&&relative(to,c)){const body=await readFile(from),raw=encryptFile(c,to,body);await fs.writeFile(from,raw,{mode:0o600});}return fs.rename(from,to);}
export const unlink=fs.unlink;
export function readFileSync(file,encoding){const c=accountContext();if(!c||!relative(file,c))return sync.readFileSync(file,encoding);const body=decryptFile(c,file,sync.readFileSync(file));return encoding?body.toString(encoding):body;}
export function writeFileSync(file,body,encoding){const c=accountContext();if(c&&relative(file,c))body=encryptFile(c,file,Buffer.isBuffer(body)?body:Buffer.from(body,encoding));sync.writeFileSync(file,body,{mode:0o600});}
export function renameSync(from,to){const c=accountContext();if(c&&relative(from,c)&&relative(to,c))sync.writeFileSync(from,encryptFile(c,to,readFileSync(from)),{mode:0o600});sync.renameSync(from,to);}
