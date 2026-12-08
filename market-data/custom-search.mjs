import {MarketError} from './common.mjs';
import {normalizeCustomEndpoint,requestCustomJSON} from './custom-http.mjs';
import {customSearchAsset} from '../prototype/market-symbols.js';
import {SEARCH_CATEGORIES,symbolMatchScore} from '../prototype/symbol-matching.js';

const fail=message=>{throw new MarketError('CUSTOM_SEARCH_CONFIG',message,400);};
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const plain=v=>typeof v==='string'||typeof v==='number'?String(v).replace(/<[^>]*>/g,'').trim().slice(0,160):'';
const parameter=v=>typeof v==='string'&&/^[A-Za-z][A-Za-z0-9_.-]{0,59}$/.test(v);
function fieldPath(v){
  if(typeof v!=='string'||v.length>180||v&&!/^(?:[A-Za-z_][A-Za-z0-9_]*|\d+)(?:\.(?:[A-Za-z_][A-Za-z0-9_]*|\d+))*$/.test(v)||v.split('.').some(k=>['__proto__','prototype','constructor'].includes(k)))fail('搜索字段使用点分路径，例如 data.items、instrument.symbol；根数组路径留空');
  return v;
}
function at(value,path){if(path==='')return value;for(const part of path.split('.')){if(value===null||typeof value!=='object'||!Object.hasOwn(value,part))return undefined;value=value[part];}return value;}
const aliases={equity:'stock',etf:'fund',mutualfund:'fund',future:'futures',commodity:'futures',currency:'forex',spot:'crypto',cryptocurrency:'crypto'};
export function normalizeSearchConfig(input,config){
  if(input==null)return {enabled:false};
  if(!object(input))fail('search 必须是对象');
  if(!input.enabled&&!input.path)return {enabled:false};
  const endpoint=normalizeCustomEndpoint(input.baseURL||config.baseURL,input.path,config.allowInsecureLocal);
  const mode=input.mode||'query';if(!['query','catalog'].includes(mode))fail('搜索模式为 query 或 catalog');
  const auth=input.auth||'none';if(!['none','inherit'].includes(auth))fail('搜索认证为 none 或 inherit');
  if(auth==='inherit'&&endpoint.baseURL!==config.baseURL)fail('继承认证时，搜索接口必须与行情接口同一主机');
  const queryParam=input.queryParam??'q',limitParam=input.limitParam??'';
  if(mode==='query'&&!parameter(queryParam)||limitParam&&!parameter(limitParam)||mode==='query'&&queryParam===limitParam)fail('搜索关键词和数量参数名无效或重复');
  const params=input.params??{};if(!object(params)||Object.keys(params).length>20||Object.entries(params).some(([k,v])=>!parameter(k)||!['string','number','boolean'].includes(typeof v)||String(v).length>200||/[\x00-\x1f]/.test(String(v))))fail('搜索固定参数最多 20 个，只支持短字符串、数字或布尔值');
  if(mode==='query'&&Object.hasOwn(params,queryParam)||limitParam&&Object.hasOwn(params,limitParam))fail('固定参数不能覆盖搜索关键词或数量参数');
  const fields={symbol:'symbol',name:'name',exchange:'exchange',type:'type',currency:'currency',baseAsset:'',...input.fields};
  if(input.fields!==undefined&&!object(input.fields)||Object.keys(fields).some(k=>!['symbol','name','exchange','type','currency','baseAsset'].includes(k)))fail('搜索字段映射无效');
  for(const [key,value]of Object.entries(fields)){fieldPath(value);if(key==='symbol'&&!value)fail('必须填写搜索结果的代码字段');}
  const defaults={exchange:'',type:'other',currency:'',decimals:2,...input.defaults};
  if(input.defaults!==undefined&&!object(input.defaults)||!Object.hasOwn(SEARCH_CATEGORIES,defaults.type)||defaults.type==='all'||!Number.isInteger(defaults.decimals)||defaults.decimals<0||defaults.decimals>10||typeof defaults.exchange!=='string'||defaults.exchange.length>80||typeof defaults.currency!=='string'||defaults.currency.length>20)fail('搜索默认类别、小数位或市场信息无效');
  const filters=input.filters??{};if(!object(filters)||Object.keys(filters).length>10)fail('搜索过滤条件必须是对象，最多 10 项');
  for(const [key,values]of Object.entries(filters)){if(!fieldPath(key)||!Array.isArray(values)||!values.length||values.length>20||values.some(v=>!['string','number','boolean'].includes(typeof v)||String(v).length>100))fail('过滤条件格式为 {"status":["TRADING"]}；多个字段须同时满足');}
  const testQuery=input.testQuery??config.mappings?.[0]?.symbol??'';
  if(typeof testQuery!=='string'||!testQuery.trim()||testQuery.length>80||/[\x00-\x1f\x7f]/.test(testQuery))fail('请输入 1–80 字符的搜索验证关键词');
  return {enabled:input.enabled===true,...endpoint,mode,auth,queryParam:mode==='query'?queryParam:'',limitParam,params,resultsPath:fieldPath(input.resultsPath??''),fields,defaults:{exchange:defaults.exchange,type:defaults.type,currency:defaults.currency,decimals:defaults.decimals},filters,testQuery:testQuery.trim()};
}
export async function fetchCustomSearch(config,{query,secret='',fetcher=fetch,signal}={}){
  const s=config.search;if(!s?.enabled)throw new MarketError('CUSTOM_SEARCH_DISABLED','此来源未启用远程搜索',400);
  const url=new URL(s.path,s.baseURL);
  for(const [key,value]of Object.entries(s.params))url.searchParams.set(key,String(value));
  if(s.mode==='query')url.searchParams.set(s.queryParam,query);
  if(s.limitParam)url.searchParams.set(s.limitParam,'100');
  const payload=await requestCustomJSON(config,url,{secret,fetcher,signal,authenticate:s.auth==='inherit'});
  const rows=at(payload,s.resultsPath);
  if(!Array.isArray(rows))throw new MarketError('CUSTOM_SEARCH_SCHEMA','搜索结果路径没有对应数组，请检查数组路径与接口响应');
  if(rows.length>20000)throw new MarketError('CUSTOM_SEARCH_SIZE','搜索目录超过 20000 项，请改用关键词查询接口');
  const results=[];let invalid=0,eligible=0;
  for(const row of rows){
    if(!row||typeof row!=='object'){invalid++;continue;}
    if(!Object.entries(s.filters).every(([key,values])=>values.includes(at(row,key))))continue;
    eligible++;
    const read=key=>s.fields[key]?plain(at(row,s.fields[key])):'';
    // Symbols are exact request identifiers; never strip HTML or change their case.
    const code=at(row,s.fields.symbol);
    try{
      if(typeof code!=='string'&&typeof code!=='number')throw Error();
      const asset=customSearchAsset(config.id,String(code));
      if(secret&&JSON.stringify(row).includes(secret))throw Error();
      const rawType=read('type').toLowerCase(),type=Object.hasOwn(SEARCH_CATEGORIES,rawType)&&rawType!=='all'?rawType:(Object.hasOwn(aliases,rawType)?aliases[rawType]:s.defaults.type);
      Object.assign(asset,{name:read('name')||asset.symbol,exchange:read('exchange')||s.defaults.exchange||config.name,type,market:SEARCH_CATEGORIES[type],currency:read('currency')||s.defaults.currency,decimals:s.defaults.decimals,baseAsset:read('baseAsset')});
      Object.assign(asset.sources[0],{name:config.name,timeframes:config.timeframes});
      results.push({asset,provider:config.id,providerName:config.name,primary:false});
    }catch{invalid++;}
  }
  if(rows.length&&invalid&&(eligible===0||!results.length))throw new MarketError('CUSTOM_SEARCH_FIELDS','搜索结果没有可用代码，请检查 symbol 字段映射（代码最长 65 字节）');
  return {results:[...new Map(results.map(r=>[r.asset.id,r])).values()],upstreamMore:s.mode==='query'&&rows.length>=100,skipped:invalid,fetchedAt:Date.now()};
}
export function filterCustomSearch(value,config,query){
  return {...value,results:config.search.mode==='catalog'?value.results.filter(r=>Number.isFinite(symbolMatchScore(r.asset,query))):value.results};
}
