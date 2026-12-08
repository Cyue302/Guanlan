export function validNewsURL(value){try{const u=new URL(value);return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password?u.href:null;}catch{return null;}}
export function rangeAnnotationUpdates(document,result,createDrawing){
 const selected=document.drawings.find(d=>d.id===result.drawingId&&d.type==='airange');
 if(!selected)throw Error('原选区已删除；分析保留在研究面板，未向其他图表添加标记');
 const times=selected.anchors.map(a=>a.time/1000).sort((a,b)=>a-b);
 if(times.length!==2||Math.abs(times[0]-result.selection.from)>.001||Math.abs(times[1]-result.selection.to)>.001)throw Error('选区已被修改；分析仍对应原选区，未自动添加标记');
 const existing=new Set(document.drawings.map(d=>d.id)),updates=[];
 for(const [lane,event]of (result.events||[]).entries()){
  if(existing.has(event.id))continue;
  if(!Number.isFinite(event.time)||!Number.isFinite(event.price)||event.time<result.selection.from||event.time>result.selection.to||!event.sources?.length||event.sources.some(s=>!validNewsURL(s.url)))continue;
  updates.push(createDrawing('ainews',{id:event.id,paneId:selected.paneId||'price',anchors:[{time:event.time*1000,price:event.price}],locked:true,visible:true,style:{lineColor:event.sentiment>0?'#65c8b2':event.sentiment<0?'#e77c88':'#d8b570',lineWidth:1,lineStyle:'dashed'},props:{event:structuredClone(event),lane}}).serialize());existing.add(event.id);
 }
 const {body,question,events,news,generatedAt,provider,model,selection,drawingId,scope}=result;
 updates.push({...selected,props:{...selected.props,aiResearch:{body,question,events,news,generatedAt,provider,model,selection,drawingId,scope}}});
 return updates;
}
