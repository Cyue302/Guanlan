// Shared vault format for Node, browsers and Electron. No password or raw key is persisted.
import {argon2id} from './vendor/argon2.js';
const enc=new TextEncoder(),dec=new TextDecoder();
export const VAULT_FORMAT='guanlan-vault-1.0';
export const KDF=Object.freeze({algorithm:'argon2id',version:19,memorySize:65536,iterations:3,parallelism:4,hashLength:32});
export const b64=bytes=>{let s='';for(const b of new Uint8Array(bytes))s+=String.fromCharCode(b);return btoa(s);};
export const unb64=value=>{if(typeof value!=='string'||value.length>100_000_000||! /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))throw Error('加密数据格式无效');return Uint8Array.from(atob(value),c=>c.charCodeAt(0));};
export function username(value){const name=String(value||'').normalize('NFKC').trim().toLowerCase();if(!/^[a-z0-9][a-z0-9_.@-]{2,63}$/.test(name))throw Error('用户名须为 3–64 位英文字母、数字或 _ . @ -');return name;}
export function checkPassword(value){if(typeof value!=='string'||value.length<14||value.length>256)throw Error('密码须为 14–256 个字符');return value;}
export async function accountId(name){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode('guanlan/account/1.0/'+username(name))))].map(x=>x.toString(16).padStart(2,'0')).join('');}
export async function credentialKey(name,password){
  checkPassword(password);
  // The stable, domain-separated username salt deliberately identifies the same personal
  // account on independent offline terminals. Random data keys and IVs remain per vault.
  // Usernames are public, and a weak password is NOT made quantum-safe by this KDF.
  const salt=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode('guanlan/argon2id/account/1.0/'+username(name))));
  return argon2id({password,salt,...KDF,outputType:'binary'});
}
export async function seal(key,value,context){if(key?.byteLength!==32)throw Error('需要 256 位密钥');const iv=crypto.getRandomValues(new Uint8Array(12)),k=await crypto.subtle.importKey('raw',key,'AES-GCM',false,['encrypt']);return {format:VAULT_FORMAT,algorithm:'AES-256-GCM',iv:b64(iv),ciphertext:b64(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(context),tagLength:128},k,enc.encode(JSON.stringify(value))))};}
export async function open(key,box,context){
  if(key?.byteLength!==32)throw Error('需要 256 位密钥');
  if(box?.format!==VAULT_FORMAT||box.algorithm!=='AES-256-GCM')throw Error('不是受支持的加密资料，未写入或覆盖原文件');
  const iv=unb64(box.iv),data=unb64(box.ciphertext);if(iv.length!==12||data.length<16)throw Error('加密数据格式无效');
  try{const k=await crypto.subtle.importKey('raw',key,'AES-GCM',false,['decrypt']);return JSON.parse(dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:enc.encode(context),tagLength:128},k,data)));}catch{throw Error('账户密钥不匹配，或加密资料已损坏');}
}
const context=(id,type)=>`${VAULT_FORMAT}/${id}/${type}`;
export async function createAccount(name,password){name=username(name);const id=await accountId(name),master=await credentialKey(name,password),dataKey=crypto.getRandomValues(new Uint8Array(32)),recovery=crypto.getRandomValues(new Uint8Array(32));
  const descriptor={format:VAULT_FORMAT,username:name,id,kdf:{...KDF},password:await seal(master,{dataKey:b64(dataKey)},context(id,'password')),recovery:await seal(recovery,{master:b64(master)},context(id,'recovery'))};
  return {descriptor,master,dataKey,recoveryKey:b64(recovery)};
}
export async function unlockWithMaster(descriptor,master){if(descriptor?.format!==VAULT_FORMAT||descriptor.id!==await accountId(descriptor.username)||Object.keys(descriptor.kdf||{}).length!==Object.keys(KDF).length||!Object.keys(KDF).every(k=>descriptor.kdf?.[k]===KDF[k]))throw Error('账户资料格式无效');const value=await open(master,descriptor.password,context(descriptor.id,'password')),dataKey=unb64(value.dataKey);if(dataKey.length!==32)throw Error('账户密钥无效');return {descriptor,master,dataKey};}
export async function unlockAccount(descriptor,password){return unlockWithMaster(descriptor,await credentialKey(descriptor.username,password));}
export async function recoverAccount(descriptor,recoveryKey,packageDescriptor=descriptor){if(packageDescriptor?.id!==descriptor?.id)throw Error('恢复文件不属于此账户');const value=await open(unb64(recoveryKey),packageDescriptor.recovery,context(descriptor.id,'recovery'));return unlockWithMaster(descriptor,unb64(value.master));}
export const vaultContext=context;
