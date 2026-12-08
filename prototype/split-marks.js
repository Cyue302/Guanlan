import {eventTime} from './price-basis.js';
export function splitMarks(source,cutoff=Infinity){
  const basis=source?.priceBasis;if(!basis?.verified)return [];
  return basis.events.filter(e=>eventTime(e,basis.timezone)*1000<=cutoff).map(e=>{
    const label='复权事件';
    const text=`${e.date} · ${label} · ${e.denominator} 股 → ${e.numerator} 股`;
    return {id:`corporate-split:${source.symbol}:${e.date}`,time:eventTime(e,basis.timezone)*1000,group:'corporate-splits',title:`${source.symbol} ${label}`,glyph:{letter:'复',color:'#c89d54'},tooltip:text,
      content:{text:`${text}\n来源：${e.source||basis.eventSource?.provider||source.name}\n${e.url||basis.eventSource?.url||''}\n日期为生效交易日；价格按当前所选复权方式显示。`}};
  });
}
