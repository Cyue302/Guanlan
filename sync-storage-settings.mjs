import {readFile,writeFile,rename,unlink} from './vault-files.mjs';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {accountContext} from './account-context.mjs';

export async function configuredStorage(env=process.env){
  const account=accountContext();
  if(account){env={...env};const suffix=account.descriptor.id;
    if(env.GUANLAN_SYNC_S3_BUCKET)env.GUANLAN_SYNC_S3_KEY=`${(env.GUANLAN_SYNC_S3_KEY||'guanlan/workspace-v1.json').replace(/\/+$/,'')}.${suffix}.vault.json`;
    if(env.GUANLAN_SYNC_WEBDAV_URL){const url=new URL(env.GUANLAN_SYNC_WEBDAV_URL);url.pathname+=`.${suffix}.vault.json`;env.GUANLAN_SYNC_WEBDAV_URL=url.href;}
  }
  if(env.GUANLAN_SYNC_S3_BUCKET&&env.GUANLAN_SYNC_WEBDAV_URL)throw Error('个人同步只能配置一个云端存储');
  if(env.GUANLAN_SYNC_S3_BUCKET)return {kind:'s3',store:(await import('./sync-s3.mjs')).s3WorkspaceFromEnv(env)};
  if(env.GUANLAN_SYNC_WEBDAV_URL)return {kind:'webdav',store:(await import('./sync-webdav.mjs')).webdavWorkspaceFromEnv(env)};
  return {kind:'local',store:null};
}

const fields={
  s3:['bucket','region','key','endpoint','accessKeyId','secretAccessKey','sessionToken'],
  webdav:['url','username','password'],
  local:[]
};
const sensitive=new Set(['accessKeyId','secretAccessKey','sessionToken','username','password']);

export function validateStorageSettings(input,previous){
  if(!input||!Object.hasOwn(fields,input.kind))throw Error('请选择可用的存储方式');
  const {kind}=input;
  const config={kind};
  const targetFields=kind==='webdav'?['url']:['bucket','region','endpoint'];
  const sameTarget=previous?.kind===kind&&targetFields.every(key=>(input[key]||'')===(previous[key]||''));
  const changedCredentials=fields[kind].some(key=>sensitive.has(key)&&Boolean(input[key]));
  for(const key of fields[kind]){
    const value=input[key];
    if(value!=null&&(typeof value!=='string'||value.length>4096))throw Error('存储配置字段无效');
    config[key]=value||(sensitive.has(key)&&sameTarget&&!changedCredentials?previous[key]:'')||'';
  }
  if(kind==='s3'&&(!config.bucket.trim()||Boolean(config.accessKeyId)!==Boolean(config.secretAccessKey)||
     config.sessionToken&&!config.accessKeyId))throw Error('请填写桶名并提供完整的 S3 凭据，或使用本机凭据链');
  if(kind==='s3'&&accountContext()&&!accountContext().hostAI&&!config.accessKeyId)throw Error('请填写此账户独立的 S3 凭据；不能继承其他用户的本机凭据链');
  if(kind==='webdav'&&!config.url.trim())throw Error('请填写 WebDAV 文件地址');
  return config;
}

export function publicStorageSettings(config){
  return Object.fromEntries(Object.entries(config).filter(([key])=>!sensitive.has(key)));
}

export function createStorageSettings(directory){
  const filename=path.join(directory,'cloud-storage.json');
  return {
    async read(){
      try{return validateStorageSettings(JSON.parse(await readFile(filename,'utf8')));}
      catch(error){if(error.code==='ENOENT')return {kind:'local'};throw error;}
    },
    async write(config){
      const temporary=`${filename}.${randomUUID()}.tmp`;
      await writeFile(temporary,JSON.stringify(config),{mode:0o600,flag:'wx'});
      try{await rename(temporary,filename);}
      finally{await unlink(temporary).catch(()=>{});}
    }
  };
}

export function storageFromSettings(config){
  switch(config.kind){
    case 's3':return configuredStorage({
      GUANLAN_SYNC_S3_BUCKET:config.bucket,GUANLAN_SYNC_S3_REGION:config.region,
      GUANLAN_SYNC_S3_KEY:config.key,GUANLAN_SYNC_S3_ENDPOINT:config.endpoint,
      ...(config.accessKeyId?{AWS_ACCESS_KEY_ID:config.accessKeyId,AWS_SECRET_ACCESS_KEY:config.secretAccessKey,AWS_SESSION_TOKEN:config.sessionToken}: {})
    });
    case 'webdav':return configuredStorage({
      GUANLAN_SYNC_WEBDAV_URL:config.url,GUANLAN_SYNC_WEBDAV_USER:config.username,GUANLAN_SYNC_WEBDAV_PASSWORD:config.password
    });
    default:return configuredStorage({});
  }
}
