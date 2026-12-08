import {defineDrawing,getDrawingType,LINE_FIELDS} from '@luxalgo/vela/plugin';
export const RANGE_AI_CATALOG=[{type:'airange',label:'AI 区间分析',labelZh:'AI 区间分析',group:'measure',groupZh:'测量与研究'}];
export function registerRangeAI(){
 if(!getDrawingType('airange'))defineDrawing({type:'airange',label:'AI 区间分析',group:'measure',anchors:2,icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M4 3v18M20 3v18M8 16l4-8 4 8M10 13h4"/></svg>',props:{aiResearch:null},style:{lineColor:'#80a4e8',lineWidth:1,lineStyle:'dashed',fillColor:'#80a4e822'},settings:LINE_FIELDS,shapes(ctx){const [a,b]=ctx.points;if(!a||!b)return[];const saved=ctx.props.aiResearch;return [{kind:'line',from:[a[0],0],to:[a[0],ctx.height]},{kind:'line',from:[b[0],0],to:[b[0],ctx.height]},{kind:'line',from:[a[0],a[1]],to:[b[0],a[1]]},{kind:'text',at:[Math.min(a[0],b[0])+5,a[1]-12],text:saved?`AI · ${saved.events?.length||0} 条消息`:'AI 区间分析',size:12,halo:true}];}});
 if(!getDrawingType('ainews'))defineDrawing({type:'ainews',label:'AI 消息标记',group:'annotations',anchors:1,props:{event:null,lane:0},style:{lineColor:'#d8b570',lineWidth:1,lineStyle:'dashed'},settings:LINE_FIELDS,shapes(ctx){
  const a=ctx.points[0],event=ctx.props.event;if(!a||!event)return [];const y=22+(Number(ctx.props.lane)||0)%3*22;
  return [{kind:'line',from:[a[0],y+8],to:[a[0],ctx.height-8]},{kind:'marker',at:[a[0],y],shape:'circle',size:7,fill:ctx.style.lineColor},{kind:'text',at:[a[0]+10,y],text:String(event.title||'消息').slice(0,15),size:11,halo:true}];
 }});
}
