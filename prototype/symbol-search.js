import {MARKET_SOURCES} from './data.js';
import {SEARCH_CATEGORIES,assetCategory,symbolMatchScore} from './symbol-matching.js';

export async function requestSymbolSearch({query,source,category},{signal}={}){
  const params=new URLSearchParams({q:query,source,category,limit:'50'});
  const timeout=AbortSignal.timeout(45000),combined=signal?AbortSignal.any([signal,timeout]):timeout;
  const response=await fetch(`/api/market/search?${params}`,{signal:combined});const value=await response.json();
  if(!response.ok||!value.ok||!Array.isArray(value.results))throw Error(value.error?.message||'品种搜索失败，请重试');
  return value;
}
// A late response (including an upstream that ignores abort) cannot overwrite
// newer input, another provider selection, or a closed picker.
export function createSearchController({search=requestSymbolSearch,onState,delay=300}={}){
  let generation=0,timer,controller,closed=false;
  function update(input){
    const token=++generation;clearTimeout(timer);controller?.abort();controller=new AbortController();
    const state={...input,query:input.query.trim(),loading:input.query.trim()!==''&&input.source!=='local',remote:null,error:null};
    if(closed)return;onState(state);if(!state.loading)return;
    const signal=controller.signal;
    timer=setTimeout(async()=>{try{const remote=await search(state,{signal});if(!closed&&token===generation)onState({...state,remote,loading:false});}catch(error){if(!closed&&token===generation)onState({...state,error:error.message,loading:false});}},delay);
  }
  return {update,destroy(){closed=true;generation++;clearTimeout(timer);controller?.abort();}};
}

export function mountSymbolSearch(container,{inputId,getAssets,onSelect,exclude=()=>[]}={}){
  container.className='symbol-search-panel';
  container.innerHTML=`<div class="modal-search"><input id="${inputId}" placeholder="搜索名称或代码，例如 Apple、茅台、BTC" autocomplete="off" aria-label="搜索品种" maxlength="80"/><kbd>ESC</kbd></div><div class="symbol-search-filters"><label>数据源<select data-search-source><option value="all">全部数据源</option><option value="tradingview">TradingView</option><option value="binance">Binance 现货</option><option value="coinbase">Coinbase 现货</option><option value="alpaca">Alpaca 美股 IEX</option><option value="yahoo">Yahoo Finance</option><option value="eastmoney">东方财富</option><option value="local">已添加（含第三方）</option></select></label><label>类别<select data-search-category>${Object.entries(SEARCH_CATEGORIES).map(([id,label])=>`<option value="${id}">${label}</option>`).join('')}</select></label></div><p class="symbol-search-status" data-search-status role="status" aria-live="polite"></p><div data-search-results></div><div class="symbol-search-errors" data-search-errors></div><button class="secondary-button symbol-search-retry" data-search-retry hidden>重试搜索</button>`;
  const input=container.querySelector('input'),source=container.querySelector('[data-search-source]'),category=container.querySelector('[data-search-category]'),status=container.querySelector('[data-search-status]'),results=container.querySelector('[data-search-results]'),errors=container.querySelector('[data-search-errors]'),retry=container.querySelector('[data-search-retry]');
  for(const entry of MARKET_SOURCES.filter(s=>s.custom&&s.searchable)){const option=document.createElement('option');option.value=entry.id;option.textContent=entry.name;source.insertBefore(option,source.querySelector('[value=local]'));}
  let state,disposed=false,selection=null,selectionGeneration=0,selectionMessage='',composing=false;
  function localResults(){return getAssets().filter(a=>!a.unavailable&&!exclude().includes(a.id)&&(state.source==='all'||state.source==='local'||a.sources?.some(s=>s.id===state.source))&&(state.category==='all'||assetCategory(a)===state.category)).map(asset=>({asset,provider:'local',availability:state.remote?.sources?.find(s=>asset.sources?.[0]?.id===s.id)?.availability,score:symbolMatchScore(asset,state.query)+(state.remote?.sources?.find(s=>asset.sources?.[0]?.id===s.id)?.availability?.state==='unavailable'?100:0)})).filter(x=>Number.isFinite(x.score)).sort((a,b)=>a.score-b.score).slice(0,30);}
  function section(title,items){
    if(!items.length)return;const heading=document.createElement('h3');heading.className='symbol-search-heading';heading.textContent=title;results.append(heading);
    for(const item of items){
      const button=document.createElement('button');button.type='button';button.className='symbol-result';button.dataset.searchAsset=item.asset.id;button.dataset.searchProvider=item.provider;button.disabled=Boolean(selection);
      const text=document.createElement('span');text.className='symbol-search-label';const name=document.createElement('b'),detail=document.createElement('small');
      name.textContent=item.asset.name;detail.textContent=[item.asset.symbol,item.asset.exchange,item.asset.market].filter(Boolean).join(' · ');text.append(name,detail);
      const badge=document.createElement('span');badge.className='symbol-search-provider';badge.textContent=item.provider==='local'?`已添加${item.availability?.state==='unavailable'?' · 来源连接失败':''}`:`${item.providerName}${item.availability?.state==='unavailable'?' · 最近连接失败':''}`;badge.title=item.availability?.message||'';
      button.append(text,badge);button.addEventListener('click',()=>void choose(item));results.append(button);
    }
  }
  function render(){
    if(disposed||!state)return;const local=localResults(),localIds=new Set(local.map(r=>r.asset.id));
    const remote=(state.remote?.results||[]).filter(r=>r?.asset?.id&&!localIds.has(r.asset.id)&&!exclude().includes(r.asset.id));
    const bestLocal=local.length?local[0].score:Infinity;const bestRemote=remote.length?Math.min(...remote.map(r=>symbolMatchScore(r.asset,state.query))):Infinity;results.replaceChildren();if(state.query&&bestRemote<bestLocal){section('数据源结果',remote);section('已添加',local);}else{section('已添加',local);section('数据源结果',remote);}errors.replaceChildren();
    const failures=state.remote?.sources?.filter(s=>s.state==='error')||[];
    for(const failure of failures){const p=document.createElement('p');p.textContent=`${failure.name}：${failure.error?.message||'搜索失败'}`;errors.append(p);}
    retry.hidden=!(state.error||failures.length);
    status.textContent=selectionMessage||state.error||(state.loading?'正在查询数据源…':!state.query?'输入名称、部分代码或交易所:代码，查询数据源。':state.source==='local'?`本机匹配 ${local.length} 项。`:`已添加 ${local.length} 项 · 数据源结果 ${remote.length} 项${state.remote?.limited?'，可细化名称或代码缩小范围':''}。`);
    if(!state.loading&&!local.length&&!remote.length){const empty=document.createElement('p');empty.className='no-results';empty.textContent=state.error||failures.length?'数据源搜索未完成，可重试或按完整代码添加。':state.query?'未找到匹配品种。可尝试名称片段、英文名或代码。':'尚未添加品种。';results.append(empty);}
  }
  async function choose(item){
    if(selection||disposed)return;const token=++selectionGeneration,controller=new AbortController();selection=controller;selectionMessage='正在核验该品种的真实行情…';render();
    try{const message=await onSelect(item,{signal:controller.signal});if(!disposed&&token===selectionGeneration)selectionMessage=message||'已添加。';}
    catch(error){if(!disposed&&token===selectionGeneration)selectionMessage=error.message;}
    finally{if(!disposed&&token===selectionGeneration){selection=null;render();}}
  }
  const controller=createSearchController({onState:value=>{state=value;render();}});
  function search(){selectionGeneration++;selection?.abort();selection=null;selectionMessage='';controller.update({query:input.value,source:source.value,category:category.value});}
  input.addEventListener('compositionstart',()=>{composing=true;});input.addEventListener('compositionend',()=>{composing=false;search();});input.addEventListener('input',()=>{if(!composing)search();});source.addEventListener('change',search);category.addEventListener('change',search);retry.addEventListener('click',search);
  const onKeyDown=event=>{if(disposed||composing||event.isComposing)return;const buttons=[...results.querySelectorAll('button:not(:disabled)')];if(!buttons.length)return;if(event.target===input&&(event.key==='ArrowDown'||event.key==='Enter')){event.preventDefault();if(event.key==='Enter'){if(state?.loading&&(!localResults().length||localResults()[0].score>0))return;buttons[0].click();}else buttons[0].focus();}else if(results.contains(event.target)&&['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();const i=buttons.indexOf(event.target),next=i+(event.key==='ArrowDown'?1:-1);if(next<0)input.focus();else buttons[Math.min(next,buttons.length-1)].focus();}};
  container.addEventListener('keydown',onKeyDown);
  search();return {focus(){input.focus();},destroy(){if(disposed)return;disposed=true;container.removeEventListener('keydown',onKeyDown);controller.destroy();selectionGeneration++;selection?.abort();container.replaceChildren();}};
}
