import {mountMobileProviderSettings} from './mobile-source-settings.js';
import {createRequestScope} from './request-scope.js';
import {TIMEFRAMES as periods,BINANCE_NATIVE_TIMEFRAMES,timeframeLabel} from './timeframes.js';
import {REFRESH_DEFAULTS,refreshSeconds,saveRefreshSettings} from './refresh-policy.js';
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function mountDataSourceSettings(container,{onChanged=()=>{},onError=()=>{}}={}){
  const requests=createRequestScope(60000);
  let sources=[],assets=[],editing=null,controller=null,destroyed=false,busy=false,mappingRows=[{assetId:'btc',symbol:'BTCUSDT'}];
  container.innerHTML=`<style>.ds-settings{display:grid;gap:12px;color:inherit;font-size:12px}.ds-settings h3{margin:0;font-size:15px}.ds-settings p{margin:0;line-height:1.55;color:var(--muted,#a0a9b9)}.ds-settings label{display:grid;gap:5px}.ds-settings input,.ds-settings select,.ds-settings textarea{box-sizing:border-box;width:100%;padding:7px 9px;color:inherit;background:var(--bg,#111721);border:1px solid var(--line,#30394a);border-radius:5px}.ds-settings input[type=checkbox]{width:auto}.ds-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}.ds-settings button{padding:7px 10px;border:1px solid var(--line,#30394a);background:var(--surface,#1b2433);color:inherit;border-radius:5px;cursor:pointer}.ds-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.ds-list{display:grid;gap:6px}.ds-source{padding:10px;border:1px solid var(--line,#30394a);border-radius:6px;display:grid;gap:7px}.ds-mapping{display:grid;grid-template-columns:1fr 1fr auto;gap:7px;border-bottom:1px solid var(--line,#30394a);padding:8px 0}.ds-new-asset{grid-column:1/-1;display:grid;grid-template-columns:repeat(3,1fr);gap:7px}.ds-status{white-space:pre-wrap;line-height:1.6;padding:10px;background:var(--bg,#111721);border-radius:5px}.ds-periods{display:flex;gap:10px;flex-wrap:wrap}.ds-periods label{display:flex;gap:4px}.ds-settings details{border:1px solid var(--line,#30394a);padding:9px;border-radius:5px}.ds-settings summary{cursor:pointer;margin-bottom:8px}@media(max-width:620px){.ds-grid,.ds-new-asset{grid-template-columns:1fr}.ds-mapping{grid-template-columns:1fr}}</style>
    <section class="ds-settings"><details><summary>行情刷新间隔</summary><div class="ds-grid">${Object.keys(REFRESH_DEFAULTS).map(id=>`<label>${escape(id)}（秒）<input data-refresh="${id}" type="number" min="${id==='yahoo'?60:id==='eastmoney'?30:5}" max="300" value="${refreshSeconds(id)}"></label>`).join('')}</div><button type="button" data-refresh-save>保存刷新设置</button><span data-refresh-status role="status"></span><p>报价推送独立更新。K 线按上述间隔拉取；Yahoo 最短 60 秒，Eastmoney 最短 30 秒且默认 60 秒，第三方还遵守接口声明的最短间隔。</p></details><h3>第三方行情数据源</h3><p>保存标准 REST JSON 接口并真实验证后，即可在图表来源中选择。密钥仅送至本机服务保存，不回填到界面。可配置搜索 API 查找未添加的品种，结果可用于主图或叠加。</p>
    <div class="ds-list" data-list></div><div class="ds-actions"><button type="button" data-new>新增来源</button><button type="button" data-preset>填入公开 Binance 示例</button></div>
    <form data-form><div class="ds-grid"><label>来源名称<input name="name" required maxlength="80" placeholder="我的行情服务"></label><label>响应格式<select name="format"><option value="standard-v1">标准 REST JSON v1</option><option value="binance-klines-v1">Binance Klines 原生数组</option></select></label><label>baseURL（仅协议、主机、端口）<input name="baseURL" required placeholder="https://api.example.com"></label><label>接口路径<input name="path" required placeholder="/v1/bars"></label><label>认证方式<select name="authType"><option value="none">无认证</option><option value="bearer">Bearer token</option><option value="header">自定义请求头</option></select></label><label>认证头名称（自定义时）<input name="headerName" value="X-API-Key"></label><label>密钥（编辑留空保留，不显示旧值）<input name="secret" type="password" autocomplete="new-password" placeholder="不会在响应中返回"><span data-secret-status></span></label><label>请求超时（毫秒）<input name="timeoutMs" type="number" min="1000" max="30000" value="12000"></label></div>
    <div class="ds-actions"><label><input name="enabled" type="checkbox" checked>验证成功后启用</label><label><input name="clearSecret" type="checkbox">清除密钥（先停用或改为无认证）</label><label><input name="allowInsecureLocal" type="checkbox">允许本机/私有局域网 HTTP</label></div>
    <p>HTTP 局域网连接不加密；所有重定向均拒绝，认证不会跟随到其他地址。修改目标主机需重新输入密钥。</p>
    <h4>资产与接口 symbol 映射</h4><div data-mappings></div><button type="button" data-add-mapping>添加映射</button>
    <details data-search-config><summary>远程品种搜索 API</summary>
    <label><input name="searchEnabled" type="checkbox">启用远程搜索（验证成功后加入品种搜索的数据源选项）</label>
    <p>搜索返回的代码会直接作为本来源行情接口的 symbol，无须逐一添加映射。保留至少一条上方映射用于验证行情连接。</p>
    <div class="ds-grid">
      <label>搜索 baseURL（留空使用行情主机）<input name="searchBaseURL" placeholder="https://api.example.com"></label>
      <label>搜索接口路径<input name="searchPath" placeholder="/v1/search"></label>
      <label>搜索模式<select name="searchMode"><option value="query">向 API 发送关键词</option><option value="catalog">获取远程目录后匹配</option></select></label>
      <label>搜索认证<select name="searchAuth"><option value="none">无认证</option><option value="inherit">使用行情认证（限同一主机）</option></select></label>
      <label>关键词参数名<input name="searchQueryParam" value="q" placeholder="q 或 keyword"></label>
      <label>数量参数名（可空）<input name="searchLimitParam" placeholder="limit"></label>
      <label>结果数组路径（根数组留空）<input name="searchResultsPath" placeholder="data.items"></label>
      <label>验证关键词<input name="searchTestQuery" placeholder="BTC 或 Apple"></label>
      <label>代码字段路径<input name="searchField_symbol" value="symbol" placeholder="symbol 或 instrument.code"></label>
      <label>名称字段路径<input name="searchField_name" value="name" placeholder="name"></label>
      <label>交易所字段路径（可空）<input name="searchField_exchange" value="exchange"></label>
      <label>类别字段路径（可空）<input name="searchField_type" value="type"></label>
      <label>报价货币字段路径（可空）<input name="searchField_currency" value="currency"></label>
      <label>基础资产字段路径（可空，用于目录匹配）<input name="searchField_baseAsset" placeholder="baseAsset"></label>
      <label>默认交易所<input name="searchDefaultExchange"></label>
      <label>默认类别<select name="searchDefaultType"><option value="other">其他</option><option value="stock">股票</option><option value="index">指数</option><option value="fund">基金 / ETF</option><option value="futures">期货 / 商品</option><option value="crypto">加密资产</option><option value="forex">外汇</option></select></label>
      <label>默认报价货币<input name="searchDefaultCurrency"></label>
      <label>价格小数位<input name="searchDecimals" type="number" min="0" max="10" value="2"></label>
      <label>固定查询参数 JSON<textarea name="searchParams" rows="3">{}</textarea></label>
      <label>结果过滤条件 JSON<textarea name="searchFilters" rows="3" placeholder='{"status":["TRADING"]}'>{}</textarea></label>
    </div><p>字段路径相对于数组中的每项，支持点分嵌套和数字索引，例如 instrument.code 或 0。过滤条件中的多个字段须同时满足。认证密钥填写在上方认证栏。</p></details>
    <h4>可用周期</h4><div class="ds-periods">${periods.map(p=>`<label><input type="checkbox" name="period" value="${p}" checked>${timeframeLabel(p)}</label>`).join('')}</div>
    <details><summary>高级请求参数</summary><div class="ds-grid"><label>单次最大 K 线<input name="maxBars" type="number" min="2" max="1000" value="1000"></label><label><input name="supportsRange" type="checkbox">服务支持 from/to（Unix 秒）</label><label>周期名称映射 JSON<textarea name="timeframeMap" rows="4" placeholder='{"1d":"D"}'>{}</textarea></label><label>查询参数名称 JSON<textarea name="query" rows="4">{}</textarea></label></div></details>
    <details><summary>标准接口契约</summary><p>GET 路径携带 symbol、timeframe、limit；可选 from/to。标准响应必须回显精确 symbol、规范周期（如 1h），以及 bars 数组。time 必须是 Unix 秒；volume 缺失用 null，禁止补模拟柱。支持 quote、delay、metadata。接口错误不会显示上游正文或密钥。</p><pre style="white-space:pre-wrap">${escape(JSON.stringify({symbol:'BTCUSDT',timeframe:'1h',bars:[{time:1700000000,open:100,high:102,low:99,close:101,volume:null}]},null,2))}</pre><p>上方仅是格式示例，不会装载为行情。Binance 格式会按其原始毫秒时间转换成秒。</p></details>
    <div class="ds-actions"><button type="submit" data-save>保存并真实验证</button><button type="button" data-save-only>仅保存（待验证）</button><button type="button" data-cancel hidden>取消验证</button><span data-edit-label></span></div></form><div class="ds-status" data-status role="status">正在读取配置…</div></section>`;
  container.querySelector('[data-refresh-save]').onclick=()=>{saveRefreshSettings(Object.fromEntries([...container.querySelectorAll('[data-refresh]')].map(el=>[el.dataset.refresh,el.value])));container.querySelector('[data-refresh-status]').textContent='已保存';};
  let nativeProviderSettings;if(globalThis.GuanlanMobile){const section=document.createElement('div');container.prepend(section);nativeProviderSettings=mountMobileProviderSettings(section,{onChanged:()=>void refresh(true)});}
  const form=container.querySelector('[data-form]'),status=container.querySelector('[data-status]');
  const setStatus=(message,error=false)=>{status.textContent=message;status.style.color=error?'#ef9696':'inherit';};
  function api(url,options={}){return requests.run(async signal=>{const r=await fetch(url,{...options,signal,headers:{'Content-Type':'application/json',...options.headers}});const data=await r.json();if(!r.ok||data.ok===false&&data.error)throw Error(data.error?.message||'数据源操作失败');return data;},{signal:options.signal});}
  const value=name=>form.elements.namedItem(name).value;
  function renderMappings(){
    container.querySelector('[data-mappings]').innerHTML=mappingRows.map((m,index)=>{
      const isNew=m.assetId==='new'||m.assetId?.startsWith('new:')||Boolean(m.asset),currentCustom=m.asset&&m.assetId!=='new'&&!m.assetId.startsWith('new:');
      return `<div class="ds-mapping" data-index="${index}"><label>工作台资产<select data-map="assetId" aria-label="工作台资产">${assets.filter(a=>!a.id.startsWith('custom_')).map(a=>`<option value="${escape(a.id)}" ${a.id===m.assetId?'selected':''}>${escape(a.name)} · ${escape(a.symbol)}</option>`).join('')}${currentCustom?`<option selected value="${escape(m.assetId)}">${escape(m.asset.name)}（本来源资产）</option>`:''}<option value="new" ${isNew&&!currentCustom?'selected':''}>新增资产…</option></select></label><label>接口 symbol<input data-map="symbol" value="${escape(m.symbol)}" required placeholder="BTCUSDT"></label><button type="button" data-remove="${index}" aria-label="删除映射">移除</button>${isNew?`<div class="ds-new-asset"><label>资产短名<input data-map="slug" value="${escape(m.slug||m.assetId?.replace(/^new:/,''))}" ${currentCustom?'disabled':''} placeholder="sol"></label><label>显示名称<input data-map="name" value="${escape(m.asset?.name||m.name||'')}" required placeholder="Solana"></label><label>显示符号<input data-map="displaySymbol" value="${escape(m.asset?.symbol||m.displaySymbol||m.symbol||'')}" placeholder="SOLUSDT"></label><label>小数位<input data-map="decimals" type="number" min="0" max="10" value="${m.asset?.decimals??m.decimals??2}"></label><label>报价货币<input data-map="currency" value="${escape(m.asset?.currency||m.currency||'')}" placeholder="USD"></label><label>市场分类<input data-map="market" value="${escape(m.asset?.market||m.market||'自定义')}" placeholder="加密资产"></label></div>`:''}</div>`;
    }).join('');
  }
  function readMappings(){return [...container.querySelectorAll('.ds-mapping')].map(row=>{
    const get=k=>row.querySelector(`[data-map="${k}"]`)?.value,id=get('assetId'),symbol=get('symbol');
    if(id==='new'||id.startsWith('custom_'))return {assetId:id==='new'?`new:${get('slug')}`:id,symbol,asset:{name:get('name'),symbol:get('displaySymbol')||symbol,decimals:Number(get('decimals')),currency:get('currency'),market:get('market'),exchange:'自定义'}};
    return {assetId:id,symbol};
  });}
  function fillSearch(s={}){
    form.elements.searchEnabled.checked=s?.enabled===true;
    const values={searchBaseURL:s?.baseURL||'',searchPath:s?.path||'',searchMode:s?.mode||'query',searchAuth:s?.auth||'none',searchQueryParam:s?.queryParam??'q',searchLimitParam:s?.limitParam||'',searchResultsPath:s?.resultsPath||'',searchTestQuery:s?.testQuery||'',searchDefaultExchange:s?.defaults?.exchange||'',searchDefaultType:s?.defaults?.type||'other',searchDefaultCurrency:s?.defaults?.currency||'',searchDecimals:s?.defaults?.decimals??2,searchParams:JSON.stringify(s?.params||{},null,2),searchFilters:JSON.stringify(s?.filters||{},null,2)};
    for(const [key,v]of Object.entries(values))form.elements.namedItem(key).value=v;
    for(const key of ['symbol','name','exchange','type','currency','baseAsset'])form.elements.namedItem(`searchField_${key}`).value=s?.fields?.[key]??(key==='baseAsset'?'':key);
    container.querySelector('[data-search-config]').open=s?.enabled===true;
  }
  function readSearch(){
    let params,filters;try{params=JSON.parse(value('searchParams')||'{}');filters=JSON.parse(value('searchFilters')||'{}');}catch{throw Error('搜索固定参数与过滤条件必须是有效 JSON 对象');}
    return {enabled:form.elements.searchEnabled.checked,baseURL:value('searchBaseURL'),path:value('searchPath'),mode:value('searchMode'),auth:value('searchAuth'),queryParam:value('searchQueryParam'),limitParam:value('searchLimitParam'),resultsPath:value('searchResultsPath'),testQuery:value('searchTestQuery'),params,filters,fields:Object.fromEntries(['symbol','name','exchange','type','currency','baseAsset'].map(k=>[k,value(`searchField_${k}`)])),defaults:{exchange:value('searchDefaultExchange'),type:value('searchDefaultType'),currency:value('searchDefaultCurrency'),decimals:Number(value('searchDecimals'))}};
  }
  function reset(config=null){editing=config?.id||null;form.reset();const defaults={name:'',format:'standard-v1',baseURL:'',path:'/v1/bars',timeoutMs:12000,maxBars:1000,authType:'none',headerName:'X-API-Key'};for(const [k,v]of Object.entries(defaults))form.elements.namedItem(k).value=config?.[k]??v;
    form.elements.authType.value=config?.auth?.type||'none';form.elements.headerName.value=config?.auth?.headerName||'X-API-Key';form.elements.secret.value='';
    for(const k of ['enabled','allowInsecureLocal','supportsRange'])form.elements.namedItem(k).checked=config?Boolean(config[k]):k==='enabled';
    for(const box of form.querySelectorAll('[name="period"]'))box.checked=!config||config.timeframes.includes(box.value);
    form.elements.timeframeMap.value=JSON.stringify(config?.timeframeMap||{},null,2);form.elements.query.value=JSON.stringify(config?.query||{},null,2);
    fillSearch(config?.search);
    mappingRows=config?structuredClone(config.mappings):[{assetId:'btc',symbol:'BTCUSDT'}];renderMappings();container.querySelector('[data-edit-label]').textContent=editing?'正在编辑已保存来源':'新来源';container.querySelector('[data-secret-status]').textContent=config?.auth?.hasSecret?'已有密钥，留空保留':'';
  }
  function renderList(){container.querySelector('[data-list]').innerHTML=sources.length?sources.map(s=>`<div class="ds-source"><strong>${escape(s.name)}</strong><span>${escape(s.baseURL+s.path)} · ${s.enabled&&s.lastCheck?.ok?'已验证并启用':s.enabled?'等待验证':'已停用'} · ${s.auth.hasSecret?'已保存密钥':'无密钥'} · ${s.search?.enabled?(s.lastCheck?.search?.ok?'远程搜索已验证':'远程搜索待验证'):'未启用远程搜索'}</span><div class="ds-actions"><button type="button" data-edit="${s.id}">编辑</button><button type="button" data-test="${s.id}">真实验证</button><button type="button" data-delete="${s.id}">删除</button></div></div>`).join(''):'<p>暂无第三方来源。内置来源继续可用。</p>';}
  async function refresh(notify=false){const [list,catalog]=await Promise.all([api('/api/data-sources'),api('/api/market/catalog')]);if(destroyed)return;sources=list.sources;assets=catalog.assets;renderList();if(!editing)renderMappings();if(notify)await onChanged(catalog);}
  async function testSource(id){
    controller?.abort();controller=new AbortController();container.querySelector('[data-cancel]').hidden=false;setStatus('正在验证真实行情与搜索接口…');
    try{
      const result=await api(`/api/data-sources/${id}/test`,{method:'POST',body:'{}',signal:controller.signal}),r=result.result;
      if(result.ok){
        let message=`行情验证成功：${r.bars} 根真实柱，${r.timeframe}\n范围：${new Date(r.from*1000).toLocaleString()} → ${new Date(r.to*1000).toLocaleString()}\n最后价格：${r.price}；${r.delay?.label||'延迟未知'}`;
        if(r.search)message+=r.search.ok?`\n远程搜索验证成功：「${r.search.query}」匹配 ${r.search.count} 项${r.search.skipped?`，跳过 ${r.search.skipped} 项无效代码`:''}\n${r.search.samples.map(s=>`${s.symbol} · ${s.name}${s.exchange?' · '+s.exchange:''}`).join('\n')}`:`\n远程搜索验证失败：${r.search.error?.message||'未返回匹配结果'}。行情仍可用，远程搜索尚未启用。`;
        message+=`\n${result.source.enabled?'已启用；关闭设置后可在品种搜索中选择此来源。':'此来源保持停用。'}`;setStatus(message,r.search?.ok===false);
      }else setStatus(`行情验证失败：${r.error?.message||'接口无可用数据'}\n配置仍保留，但不会加入可用来源。`,true);
      await refresh(true);
    }finally{if(!destroyed)container.querySelector('[data-cancel]').hidden=true;controller=null;}
  }
  async function save(test){let timeframeMap,query;try{timeframeMap=JSON.parse(value('timeframeMap')||'{}');query=JSON.parse(value('query')||'{}');}catch{throw Error('高级参数必须是有效 JSON 对象');}
    const auth={type:value('authType'),headerName:value('headerName')};if(form.elements.clearSecret.checked)auth.secret=null;else if(value('secret'))auth.secret=value('secret');
    const config={name:value('name'),baseURL:value('baseURL'),path:value('path'),format:value('format'),auth,timeoutMs:Number(value('timeoutMs')),maxBars:Number(value('maxBars')),enabled:form.elements.enabled.checked,allowInsecureLocal:form.elements.allowInsecureLocal.checked,supportsRange:form.elements.supportsRange.checked,timeframes:[...form.querySelectorAll('[name="period"]:checked')].map(e=>e.value),timeframeMap,query,search:readSearch(),mappings:readMappings()};
    const r=await api(editing?`/api/data-sources/${editing}`:'/api/data-sources',{method:editing?'PUT':'POST',body:JSON.stringify(config)});reset(r.source);await refresh(true);if(test)await testSource(r.source.id);else setStatus('配置已保存；需要真实验证通过后才会进入可用来源。');
  }
  const run=fn=>{if(busy)return Promise.resolve();busy=true;for(const button of container.querySelectorAll('button:not([data-cancel]),input,select,textarea')){button.dataset.wasDisabled=String(button.disabled);button.disabled=true;}return Promise.resolve().then(fn).catch(error=>{if(destroyed)return;setStatus(error.name==='AbortError'?'验证已取消。':error.message,true);if(error.name!=='AbortError')onError(error);}).finally(()=>{busy=false;for(const button of container.querySelectorAll('[data-was-disabled]')){button.disabled=button.dataset.wasDisabled==='true';delete button.dataset.wasDisabled;}for(const button of container.querySelectorAll('button'))button.disabled=false;});};
  const click=event=>{const b=event.target.closest('button');if(!b||!container.contains(b))return;
    if(b.hasAttribute('data-new')){reset();setStatus('填写接口与标的映射后保存并验证。');}
    else if(b.hasAttribute('data-preset')){reset();form.elements.name.value='Binance 公共 REST';form.elements.baseURL.value='https://data-api.binance.vision';form.elements.path.value='/api/v3/klines';form.elements.format.value='binance-klines-v1';for(const box of form.querySelectorAll('[name=period]'))box.checked=BINANCE_NATIVE_TIMEFRAMES.includes(box.value);form.elements.query.value=JSON.stringify({timeframe:'interval'},null,2);fillSearch({enabled:true,path:'/api/v3/exchangeInfo',mode:'catalog',resultsPath:'symbols',params:{permissions:'SPOT',showPermissionSets:false,symbolStatus:'TRADING'},fields:{symbol:'symbol',name:'baseAsset',exchange:'',type:'',currency:'quoteAsset',baseAsset:'baseAsset'},defaults:{exchange:'Binance',type:'crypto',decimals:6},filters:{status:['TRADING'],isSpotTradingAllowed:[true]},testQuery:'SOL'});setStatus('已填 Binance 真实行情与远程交易对目录；保存并验证后可搜索未配置的交易对。无需密钥。');}
    else if(b.hasAttribute('data-edit'))reset(sources.find(s=>s.id===b.dataset.edit));
    else if(b.hasAttribute('data-test'))run(()=>testSource(b.dataset.test));
    else if(b.hasAttribute('data-delete'))run(async()=>{await api(`/api/data-sources/${b.dataset.delete}`,{method:'DELETE',body:'{}'});if(editing===b.dataset.delete)reset();await refresh(true);setStatus('来源及本机保存的密钥已删除。');});
    else if(b.hasAttribute('data-add-mapping')){mappingRows=readMappings();mappingRows.push({assetId:'new',slug:`asset${mappingRows.length+1}`,symbol:''});renderMappings();}
    else if(b.hasAttribute('data-remove')){mappingRows=readMappings();mappingRows.splice(Number(b.dataset.remove),1);renderMappings();}
    else if(b.hasAttribute('data-save-only')){if(form.reportValidity())run(()=>save(false));}
    else if(b.hasAttribute('data-cancel'))controller?.abort();
  };
  const change=event=>{if(event.target.matches('[data-map="assetId"]')){const row=event.target.closest('.ds-mapping'),index=Number(row.dataset.index);mappingRows=readMappings();if(event.target.value==='new')mappingRows[index]={assetId:'new',slug:`asset${index+1}`,symbol:row.querySelector('[data-map="symbol"]').value};renderMappings();}};
  const submit=event=>{event.preventDefault();run(()=>save(true));};container.addEventListener('click',click);container.addEventListener('change',change);form.addEventListener('submit',submit);
  run(async()=>{await refresh();reset();setStatus('读取完成。保存后的来源仍需真实验证。');});
  return {refresh:()=>run(()=>refresh()),destroy(){destroyed=true;nativeProviderSettings?.destroy();requests.close();controller?.abort();container.removeEventListener('click',click);container.removeEventListener('change',change);form.removeEventListener('submit',submit);container.innerHTML='';}};
}
