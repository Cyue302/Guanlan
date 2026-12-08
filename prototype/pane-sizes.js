// Pane IDs change when indicators are recreated. Match by study type and
// occurrence instead, including duplicate RSI/MACD instances independently.
function indicatorKeys(chart) {
  const counts = new Map();
  return new Map(chart.indicators().map(handle => {
    const type = handle.nativeType ? `native:${handle.nativeType}` : `script:${handle.title}`;
    const index = counts.get(type) || 0;
    counts.set(type, index + 1);
    return [handle.id, `${type}:${index}`];
  }));
}

export function capturePaneSizes(chart) {
  const keys = indicatorKeys(chart);
  return (chart.panes?.list() || []).filter(pane => Number.isFinite(pane.heightWeight) && pane.heightWeight > 0).map(pane => ({
    price: pane.kind === 'price',
    indicators: pane.kind === 'price' ? [] : pane.indicators.map(handle => keys.get(handle.id)).filter(Boolean),
    weight: pane.heightWeight,
  }));
}

export function restorePaneSizes(chart, sizes) {
  if (!Array.isArray(sizes) || !chart.panes?.setHeightWeight) return [];
  const keys = indicatorKeys(chart), available = [...sizes];
  for (const pane of chart.panes.list()) {
    const members = pane.indicators.map(handle => keys.get(handle.id));
    const index = available.findIndex(saved => saved && (pane.kind === 'price' ? saved.price === true : saved.price === false && saved.indicators?.some(key => members.includes(key))));
    if (index < 0) continue;
    const {weight} = available.splice(index, 1)[0];
    if (Number.isFinite(weight) && weight > 0 && weight !== pane.heightWeight) chart.panes.setHeightWeight(pane.id, weight);
  }
  return available;
}

// Manual axis ranges live in the renderer, outside Vela's workspace document.
// Match panes and private indicator axes by study type/occurrence, not runtime IDs.
export function capturePriceScales(chart) {
  const scene=chart.renderer?.renderer?.scene;if(!scene)return [];
  const keys=indicatorKeys(chart),panes=chart.panes?.list()||[];
  const result=panes.map(pane=>{
    const native=scene.panes.get(pane.id);if(!native)return null;
    return {price:pane.kind==='price',indicators:pane.indicators.map(h=>keys.get(h.id)).filter(Boolean),
      manual:native.manualScale?{...native.manualScale}:null,
      mode:pane.kind==='price'?scene.scaleMode:native.scaleMode,
      log:pane.kind==='price'?scene.logScale:native.logScale,
      invert:pane.kind==='price'?scene.invertScale:native.invert};
  }).filter(Boolean);
  for(const [id,holder] of scene.indicatorScales||[])if(keys.has(id))result.push({indicator:keys.get(id),manual:holder.manualScale?{...holder.manualScale}:null});
  return result;
}
export function restorePriceScales(chart,saved) {
  if(!Array.isArray(saved))return [];
  const renderer=chart.renderer?.renderer,scene=renderer?.scene;if(!scene)return saved;
  const keys=indicatorKeys(chart),panes=chart.panes?.list()||[];
  const pending=[];
  for(const item of saved){
    if(!item||typeof item!=='object')continue;
    let holder;
    if(item.indicator){const id=[...keys].find(([,key])=>key===item.indicator)?.[0];if(id)holder=scene.indicatorScales?.get(id);}
    else{
      const pane=panes.find(p=>item.price===true?p.kind==='price':p.kind!=='price'&&p.indicators.some(h=>item.indicators?.includes(keys.get(h.id))));
      if(!pane){pending.push(item);continue;}holder=scene.panes.get(pane.id);
      if(['price','percent','indexed'].includes(item.mode))renderer.setPaneScaleMode?.(pane.id,item.mode);
      if(typeof item.log==='boolean')renderer.setPaneLog?.(pane.id,item.log);
      if(typeof item.invert==='boolean')renderer.setPaneInvert?.(pane.id,item.invert);
    }
    if(!holder){pending.push(item);continue;}
    const scale=item.manual;
    if(scale===null)holder.manualScale=null;
    else if(Number.isFinite(scale?.min)&&Number.isFinite(scale?.max)&&scale.min<scale.max){
      renderer.setManualScale?.(holder,{min:scale.min,max:scale.max,...(typeof scale.log==='boolean'?{log:scale.log}:{}),...(typeof scale.invert==='boolean'?{invert:scale.invert}:{})});
    }
  }
  return pending;
}
