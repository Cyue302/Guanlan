import {createRequestScope} from './request-scope.js';
const fields={
  s3:[
    ['bucket','S3 桶名称','text'],['region','区域','text','us-east-1 / R2 使用 auto'],
    ['key','工作区对象键','text','guanlan/workspace-v1.json'],
    ['endpoint','R2 端点','url','https://<账户ID>.r2.cloudflarestorage.com'],
    ['accessKeyId','Access Key ID','password'],['secretAccessKey','Secret Access Key','password'],
    ['sessionToken','会话令牌（可选）','password']
  ],
  webdav:[
    ['url','WebDAV 工作区文件地址','url','https://dav.example.com/guanlan/workspace-v1.json'],
    ['username','WebDAV 用户名','text'],['password','WebDAV 密码','password']
  ],
  local:[]
};
const labels={local:'本机加密存储',s3:'S3 / Cloudflare R2',webdav:'WebDAV'};

async function storageRequest(body,signal){
  const response=await fetch('/api/sync/storage-settings',body?{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal
  }:{cache:'no-store',signal});
  const data=await response.json();
  if(!response.ok||!data.ok)throw Error(data.error?.message||'无法读取同步存储配置');
  return data;
}

export function mountStorageForm(container,client,connectLocal){
  const scope=createRequestScope(),request=body=>scope.run(signal=>storageRequest(body,signal));
  let disposed=false;
  async function initialize(){
  let settings;
  try{settings=await request();}
  catch(error){if(!disposed)container.textContent=error.message;return;}
  if(!container.isConnected)return;
  if(!settings.editable){
    container.textContent=`同步存储：${labels[settings.config.kind]||'服务器配置'}（由服务器管理员配置）`;
    return;
  }

  container.innerHTML=`<details class="settings-form"><summary>同步存储 · <strong></strong></summary>
    <label class="field-label" for="sync-storage-kind">存储方式</label>
    <select id="sync-storage-kind" class="field-input">
      <option value="local">本机加密存储</option><option value="s3">S3 / Cloudflare R2</option><option value="webdav">WebDAV</option>
    </select>
    <div class="sync-storage-fields"></div>
    <p class="settings-hint">资料按当前观澜账户加密，文件名自动附加账户标识。其他终端须使用相同观澜用户名和密码（或恢复文件）解锁。WebDAV / S3 的登录凭据仅用于连接存储。</p>
    <div class="utility-actions"><button type="button" id="sync-storage-test" class="secondary-button">测试连接</button>
    <button type="button" id="sync-storage-save" class="primary-button">保存并连接</button></div>
    <p role="status" id="sync-storage-result"></p></details>`;
  const $=selector=>container.querySelector(selector);
  const kind=$('#sync-storage-kind');
  const status=$('#sync-storage-result');
  const selectFields=$('.sync-storage-fields');
  const test=$('#sync-storage-test');
  const save=$('#sync-storage-save');
  function render(){
    selectFields.replaceChildren();
    for(const [key,label,type,placeholder] of fields[kind.value]){
      const caption=document.createElement('label');
      caption.className='field-label';caption.textContent=label;caption.htmlFor=`sync-storage-${key}`;
      const input=document.createElement('input');
      input.id=caption.htmlFor;input.name=key;input.type=type;input.className='field-input';input.autocomplete='off';
      input.placeholder=placeholder||'';
      if(kind.value===settings.config.kind)input.value=settings.config[key]||'';
      selectFields.append(caption,input);
    }
    if(kind.value!=='local'){
      const hint=document.createElement('p');
      hint.className='settings-hint';
      hint.textContent='凭据留空时，仅同一目标可沿用已保存凭据。更换目标请重新填写。';
      selectFields.append(hint);
    }
  }
  if(settings.supportedKinds)for(const option of [...kind.options])if(!settings.supportedKinds.includes(option.value))option.remove();
  kind.value=settings.config.kind;
  $('summary strong').textContent=labels[kind.value];
  kind.onchange=()=>{render();status.textContent='';};
  render();
  async function run(action){
    const config={kind:kind.value,...Object.fromEntries([...selectFields.querySelectorAll('input')].map(input=>[input.name,input.value]))};
    for(const control of container.querySelectorAll('button, select, input'))control.disabled=true;
    status.textContent=action==='test'?'正在测试连接…':'正在保存存储配置…';
    try{
      if(action==='save'){
        const current=client.status();
        if(current.busy)throw Error('同步进行中，请稍后再保存');
        if(current.conflicts)throw Error('请先处理现有同步冲突');
        if(current.config){
          const synced=await client.sync();
          const latest=client.status();
          if(!synced||latest.error||latest.pending||latest.conflicts)throw Error('请先完成当前工作区同步，再切换存储');
        }
      }
      scope.check();
      const result=await request({action,config});
      if(action==='test')status.textContent='连接测试通过。保存后才会切换工作区。';
      else{
        settings.config=result.config;
        $('summary strong').textContent=labels[result.config.kind];
        render();
        try{await connectLocal();scope.check();if(client.status().error)throw Error(client.status().error);status.textContent='已保存并连接';}
        catch(error){if(!disposed)status.textContent=`已保存配置，请重新连接：${error.message}`;}
      }
    }catch(error){if(!disposed)status.textContent=error.message;}
    finally{for(const control of container.querySelectorAll('button, select, input'))control.disabled=false;}
  }
  test.onclick=()=>void run('test');
  save.onclick=()=>void run('save');
  }
  void initialize().catch(error=>{if(!disposed)container.textContent=error.message;});
  return {destroy(){disposed=true;scope.close();container.replaceChildren();}};
}
