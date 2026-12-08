export const SEARCH_CATEGORIES={all:'全部类型',stock:'股票',index:'指数',fund:'基金 / ETF',futures:'期货 / 商品',crypto:'加密资产',forex:'外汇',other:'其他'};
const compact=value=>String(value??'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
export function assetCategory(asset){
  if(asset.type&&Object.hasOwn(SEARCH_CATEGORIES,asset.type))return asset.type;
  const market=String(asset.market||'');
  if(/加密|crypto/i.test(market))return 'crypto';
  if(/指数|index/i.test(market))return 'index';
  if(/股|stock|equity/i.test(market))return 'stock';
  if(/基金|fund|etf/i.test(market))return 'fund';
  if(/外汇|forex/i.test(market))return 'forex';
  if(/商品|贵金属|能源|期货|futures/i.test(market))return 'futures';
  return 'other';
}
// A single insertion/deletion/substitution or adjacent transposition. This only
// ranks real provider candidates; it never invents a new symbol.
function near(a,b){
  if(a.length<3||Math.abs(a.length-b.length)>1)return false;
  if(a.length>b.length)return near(b,a);
  let i=0;while(i<a.length&&a[i]===b[i])i++;
  if(a.length!==b.length)return a.slice(i)===b.slice(i+1);
  return a.slice(i+1)===b.slice(i+1)||(a[i]===b[i+1]&&a[i+1]===b[i]&&a.slice(i+2)===b.slice(i+2));
}
export function symbolMatchScore(asset,query){
  const q=compact(query);if(!q)return 0;
  const symbol=compact(asset.symbol),ticker=compact(String(asset.symbol||'').split(':').at(-1));
  const base=compact(asset.baseAsset),name=compact(asset.name),parts=String(asset.name||'').split(/\s+/).map(compact);
  if([symbol,ticker,base].includes(q))return 0;
  if([symbol,ticker,base].some(s=>s.startsWith(q)))return 10;
  if([symbol,ticker].some(s=>s.includes(q)))return 20;
  if(name===q)return 25;if(name.startsWith(q))return 30;if(name.includes(q))return 40;
  if(compact(asset.exchange).includes(q)||compact(asset.market).includes(q))return 50;
  if([ticker,base,...parts].some(s=>s&&near(q,s)))return 60;
  return Infinity;
}
