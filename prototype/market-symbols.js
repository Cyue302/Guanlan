import {SOURCE_TIMEFRAMES} from './timeframes.js';
/** Portable identities: the code contains no credentials and can be restored on another device. */
export function publicAsset(provider,symbol){
  symbol=String(symbol||'').trim().toUpperCase();
  const patterns={eastmoney:/^[012]\.\d{6}$/,tradingview:/^[A-Z0-9_]{1,24}:[A-Z0-9_.!\/-]{1,40}$/,binance:/^[A-Z0-9]{4,30}$/,coinbase:/^[A-Z0-9]{2,16}-[A-Z0-9]{2,10}$/,alpaca:/^[A-Z][A-Z0-9.]{0,11}$/,yahoo:/^[A-Z0-9^][A-Z0-9.^=\-]{0,39}$/};
  if(symbol.includes('://')||!patterns[provider]?.test(symbol)||symbol.length>48)throw Error('请输入有效行情代码：TradingView 如 NASDAQ:AAPL，Binance 如 SOLUSDT，Yahoo 如 MSFT 或 0700.HK');
  let hash=0;for(const c of symbol)hash=(hash*31+c.charCodeAt(0))>>>0;
  const id=`sym_${provider}_${[...symbol].map(c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join('')}`;
  return {id,symbol,name:symbol,market:'自选标的',exchange:provider,color:['#80a4e8','#d8b570','#65c8b2','#d593ad','#ecac67','#aea1e7','#85b8cd'][hash%7],decimals:provider==='binance'?6:/^(FX|FX_IDC|OANDA):[A-Z]{6}$/.test(symbol)?5:2,currency:'',sources:[{id:provider,name:provider,symbol,instrument:symbol,proxy:false,timeframes:SOURCE_TIMEFRAMES[provider]}]};
}
export function customSearchAsset(provider,symbol){
  if(!/^custom_[a-f0-9]{16}$/.test(provider)||typeof symbol!=='string'||!symbol.trim()||/[\x00-\x1f\x7f]/.test(symbol))throw Error('第三方搜索返回的代码无效');
  symbol=symbol.trim();const bytes=new TextEncoder().encode(symbol);
  if(bytes.length>65)throw Error('第三方代码超过 65 字节');
  const alphabet='abcdefghijklmnopqrstuvwxyz234567';let encoded='',bits=0,buffer=0;
  for(const byte of bytes){buffer=(buffer<<8)|byte;bits+=8;while(bits>=5){bits-=5;encoded+=alphabet[(buffer>>>bits)&31];}}if(bits)encoded+=alphabet[(buffer<<(5-bits))&31];
  return {id:`csym_${provider.slice(7)}_${encoded}`,symbol,name:symbol,market:'自定义市场',exchange:provider,color:'#80a4e8',decimals:2,currency:'',sources:[{id:provider,name:provider,symbol,instrument:symbol,proxy:false,custom:true}]};
}
export function assetFromId(id){try{
  const custom=/^csym_([a-f0-9]{16})_([a-z2-7]{2,104})$/.exec(id);
  if(custom){const alphabet='abcdefghijklmnopqrstuvwxyz234567',out=[];let bits=0,buffer=0;for(const char of custom[2]){buffer=(buffer<<5)|alphabet.indexOf(char);bits+=5;if(bits>=8){bits-=8;out.push((buffer>>>bits)&255);}}const bytes=Uint8Array.from(out);const asset=customSearchAsset(`custom_${custom[1]}`,new TextDecoder('utf-8',{fatal:true}).decode(bytes));return asset.id===id?asset:null;}
  const m=/^sym_(tradingview|binance|coinbase|alpaca|yahoo|eastmoney)_([a-f0-9]{2,96})$/.exec(id);if(!m||m[2].length%2)return null;const asset=publicAsset(m[1],m[2].match(/../g).map(x=>String.fromCharCode(parseInt(x,16))).join(''));return asset.id===id?asset:null;
}catch{return null;}}
