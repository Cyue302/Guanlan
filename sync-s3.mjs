import {GetObjectCommand, PutObjectCommand, S3Client} from '@aws-sdk/client-s3';

import {MAX_WORKSPACE_BYTES} from './prototype/sync-protocol.js';

export function s3WorkspaceFromEnv(env = process.env) {
  if (!env.GUANLAN_SYNC_S3_BUCKET) return null;
  const Bucket = env.GUANLAN_SYNC_S3_BUCKET;
  const Key = env.GUANLAN_SYNC_S3_KEY || 'guanlan/workspace-v1.json';
  const endpoint = env.GUANLAN_SYNC_S3_ENDPOINT;
  if (endpoint && !/^https:\/\/[a-f0-9]{32}\.r2\.cloudflarestorage\.com\/?$/i.test(endpoint)) {
    throw Error('个人同步目前仅支持 AWS S3 和 Cloudflare R2 的标准端点');
  }
  // An explicit endpoint prevents SDK endpoint environment overrides from selecting another provider.
  const region = env.GUANLAN_SYNC_S3_REGION || (endpoint ? 'auto' : 'us-east-1');
  if (!endpoint && !/^[a-z]{2}(?:-[a-z]+)+-\d+$/.test(region)) throw Error('无效的 S3 区域');
  const awsDomain = region.startsWith('cn-') ? 'amazonaws.com.cn' : 'amazonaws.com';
  const client = new S3Client({
    region, endpoint: endpoint || `https://s3.${region}.${awsDomain}`,
    forcePathStyle:true, maxAttempts:2,
    ...(env!==process.env&&env.AWS_ACCESS_KEY_ID?{credentials:{
      accessKeyId:env.AWS_ACCESS_KEY_ID,secretAccessKey:env.AWS_SECRET_ACCESS_KEY,
      ...(env.AWS_SESSION_TOKEN?{sessionToken:env.AWS_SESSION_TOKEN}:{})
    }}:{})
  });
  return createS3Workspace(client,{Bucket,Key});
}

export function createS3Workspace(client,{Bucket,Key}) {
  let cached;
  return {
    async read() {
      const previous = cached;
      let response;
      try {
        response = await client.send(new GetObjectCommand({Bucket,Key,IfNoneMatch:previous?.etag}), {abortSignal:AbortSignal.timeout(25_000)});
      } catch (error) {
        if (error.$metadata?.httpStatusCode === 304 && previous) return previous;
        if (error.name === 'NoSuchKey') {
          cached = undefined;
          return null;
        }
        throw error;
      }
      const {Body,ETag,ContentLength} = response;
      if (!Body || !ETag || !Number.isSafeInteger(ContentLength) || ContentLength < 0 || ContentLength > MAX_WORKSPACE_BYTES) {
        Body?.destroy();
        throw Error('云端工作区无法读取或已超过容量上限');
      }
      const chunks=[];let bytes=0;
      try{for await(const chunk of Body){const data=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);bytes+=data.length;if(bytes>MAX_WORKSPACE_BYTES)throw Error('云端工作区已超过容量上限');chunks.push(data);}}
      finally{Body.destroy?.();}
      cached = {etag:ETag,state:JSON.parse(Buffer.concat(chunks,bytes).toString('utf8'))};
      return cached;
    },
    async commit(etag, state) {
      const Body = JSON.stringify(state);
      if (Buffer.byteLength(Body) > MAX_WORKSPACE_BYTES) {
        throw Object.assign(Error('云端工作区已达到 64 MiB，同步修改仍保留在本机'),{status:507});
      }
      try {
        await client.send(new PutObjectCommand({
          Bucket,Key,Body,ContentType:'application/json',
          ...(etag ? {IfMatch:etag} : {IfNoneMatch:'*'})
        }), {abortSignal:AbortSignal.timeout(25_000)});
        return true;
      } catch (error) {
        if ([409,412].includes(error.$metadata?.httpStatusCode)) return false;
        throw error;
      }
    },
    close() { client.destroy(); }
  };
}
