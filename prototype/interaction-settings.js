import {validBasisDate} from './price-basis.js';
import {accountStorage as localStorage} from './account-storage.js';
export const INTERACTION_KEY='research.terminal.interaction.v1';
export const INTERACTION_DEFAULTS=Object.freeze({zoomStep:11.6,zoomAnchor:'cursor',smoothZoom:true,panInertia:false,priceScaleAnimation:false,priceChangeAnimation:false,progressiveDrawing:false,marketCategories:'tabs',changeBasis:'source',mobileCharts:2,mobileDrawing:'auto',priceAdjustment:'split',adjustmentBaseDate:''});
const ANIMATION_FEATURES={smoothZoom:'animZoom',panInertia:'animPan',priceScaleAnimation:'animAutoscale',priceChangeAnimation:'animLiveBar',progressiveDrawing:'intro'};
const listeners=new Set();
export function normalizeInteraction(value){
  const n=Number(value?.zoomStep);
  return {zoomStep:Number.isFinite(n)&&n>=5&&n<=25?Math.round(n*10)/10:11.6,zoomAnchor:value?.zoomAnchor==='right'?'right':'cursor',smoothZoom:value?.smoothZoom!==false,panInertia:value?.panInertia===true,priceScaleAnimation:value?.priceScaleAnimation===true,priceChangeAnimation:value?.priceChangeAnimation===true,progressiveDrawing:value?.progressiveDrawing===true,marketCategories:value?.marketCategories==='list'?'list':'tabs',changeBasis:value?.changeBasis==='day'?'day':'source',mobileCharts:value?.mobileCharts===1?1:2,mobileDrawing:['auto','on','off'].includes(value?.mobileDrawing)?value.mobileDrawing:'auto',priceAdjustment:['source','raw','split','back'].includes(value?.priceAdjustment)?value.priceAdjustment:'split',adjustmentBaseDate:validBasisDate(value?.adjustmentBaseDate)?value.adjustmentBaseDate:''};
}
export function readInteraction(storage=localStorage){try{return normalizeInteraction(JSON.parse(storage?.getItem(INTERACTION_KEY)||'null'));}catch{return {...INTERACTION_DEFAULTS};}}
export function saveInteraction(value,storage=localStorage){
  const settings=normalizeInteraction(value);storage?.setItem(INTERACTION_KEY,JSON.stringify(settings));
  for(const listener of listeners)if(listener.storage===storage)listener.apply(settings);
  return settings;
}
export function animationOptions(settings=readInteraction()){
  const s=normalizeInteraction(settings);return {zoom:s.smoothZoom,pan:s.panInertia,autoscale:s.priceScaleAnimation,liveBar:s.priceChangeAnimation,intro:s.progressiveDrawing};
}
export function withGlobalAnimations(config={},settings=readInteraction()){
  const a=animationOptions(settings);
  return {...config,animations:{...config.animations,zoom:a.zoom,pan:a.pan,autoscale:a.autoscale,intro:a.intro},priceScale:{...config.priceScale,animateLastPrice:a.liveBar}};
}
export const zoomCoefficient=step=>Math.log1p(normalizeInteraction({zoomStep:step}).zoomStep/100)/100;
const enabled=value=>value!==false&&value!==0&&value!=null;
export function applyChartInteraction(chart,settings=readInteraction()){
  const s=normalizeInteraction(settings),renderer=chart?.renderer;
  if(renderer?.get?.('zoomAnchor')!==s.zoomAnchor)renderer?.set?.('zoomAnchor',s.zoomAnchor);
  for(const [key,feature] of Object.entries(ANIMATION_FEATURES)){
    if(enabled(renderer?.get?.(feature))!==s[key])renderer?.set?.(feature,feature==='intro'?(s[key]?'settle':false):s[key]);
  }
  const input=renderer?.renderer?.input;if(input)input.guanlanWheelZoomK=zoomCoefficient(s.zoomStep);
}
export function bindChartInteraction(chart,{storage=localStorage,shouldCapture=()=>true,onError=()=>{}}={}){
  let applying=false;
  const read=()=>Object.fromEntries(Object.entries(ANIMATION_FEATURES).map(([key,feature])=>[key,enabled(chart.renderer.get(feature))]));
  let previous=read();
  const apply=settings=>{applying=true;try{applyChartInteraction(chart,settings);previous=read();}finally{applying=false;}};
  const listener={storage,apply};listeners.add(listener);
  const unsubscribe=chart.renderer.onConfigChanged?.(()=>{
    const next=read(),patch={};
    for(const key of Object.keys(next))if(next[key]!==previous[key])patch[key]=next[key];
    previous=next;
    if(applying||!shouldCapture()||!Object.keys(patch).length)return;
    try{saveInteraction({...readInteraction(storage),...patch},storage);}catch{onError('动画设置保存失败，请检查浏览器存储权限');}
  });
  const onStorage=event=>{if((event.key===INTERACTION_KEY||event.key===null)&&(!event.storageArea||event.storageArea===storage))apply(readInteraction(storage));};
  globalThis.addEventListener?.('storage',onStorage);apply(readInteraction(storage));
  return {apply:()=>apply(readInteraction(storage)),destroy(){listeners.delete(listener);unsubscribe?.();globalThis.removeEventListener?.('storage',onStorage);}};
}
export function mountInteractionSettings(container,{onChange,storage=localStorage}={}){
  let current=readInteraction(storage);
  container.innerHTML=`<div class="settings-form"><label for="zoom-step">滚轮缩放幅度 <output id="zoom-step-value"></output><input id="zoom-step" type="range" min="5" max="25" step="0.1" /></label><p class="settings-hint">按标准滚轮增量计算，数值越大缩放越快；触控板按滑动量连续变化。最大蜡烛间距仍限制为 48px。</p><label>缩放锚点<select id="zoom-anchor"><option value="cursor">鼠标位置</option><option value="right">图表右侧</option></select></label><label><input id="smooth-zoom" type="checkbox" /> 平滑缩放动画</label><label><input id="pan-inertia" type="checkbox" /> 平移惯性</label><label><input id="price-scale-animation" type="checkbox" /> 价格坐标动画</label><label><input id="price-change-animation" type="checkbox" /> 价格变动动画</label><label><input id="progressive-drawing" type="checkbox" /> 加载时逐步绘制</label><p class="settings-hint">动画设置对本浏览器的所有品种和图表生效，与图表设置中的动画选项同步。</p><label>移动设备图表布局<select id="mobile-charts"><option value="1">单图＋叠加</option><option value="2">自动检测</option></select></label><p class="settings-hint">普通手机及折叠合拢时仅显示单图。折叠屏展开及平板显示双图，第二张图的品种、指标和叠加配置会在折叠屏折叠后保留，展开后恢复。可以点击图表右上全屏按钮切换单双图。</p><label>移动设备绘图工具<select id="mobile-drawing"><option value="auto">自动</option><option value="on">始终开启</option><option value="off">始终关闭</option></select></label><p class="settings-hint">自动模式下，普通手机及折叠合拢关闭绘图工具，折叠展开及平板开启。仅控制工具开关，已有绘图保留；手动选择按账户保存。</p><label>市场分类显示<select id="market-category-display"><option value="tabs">标签</option><option value="list">下拉列表</option></select></label><p class="settings-hint">列表模式通过市场列表标题切换分类。设置立即生效并保存在此浏览器，不改变分类或品种内容。</p><label>股票复权<select id="price-adjustment"><option value="split">前复权（仅股本调整）</option><option value="raw">不复权（保留名义跳空）</option><option value="source">数据源原口径</option><option value="back" hidden disabled>后复权（高级）</option></select></label><p id="price-adjustment-effects" class="settings-hint"></p><details><summary>高级复权设置</summary><label><input id="back-adjustment" type="checkbox" /> 使用后复权（图表价格可能不同于实际报价）</label><label>固定基准日<input id="adjustment-base-date" type="date" /></label><p class="settings-hint">后复权：价格与成交量换算到固定基准日的股本口径，图表价格可能不同于实际报价。正常新增的复权事件不改变已显示的历史价格和成交量；数据源修订旧事件时仍会变化。基准日留空使用来源声明的起始交易日，不随历史补载改变。报价和告警使用实际价格。</p></details><p class="settings-hint">仅处理股本复权，不包含现金分红、配股或分拆。全部图表与叠加品种使用同一选项；切换后重新加载行情并计算指标。绘图按数据源、复权方式、基准日和事件版本分别保存；旧图保留在原版本中，切回同一版本可恢复。来源不能提供该口径时明确报错。复权不适用于指数、外汇、期货及普通加密现货。</p><label>涨跌幅基准<select id="quote-change-basis"><option value="source">数据源（采用来源提供的涨跌）</option><option value="day">K 线（前一交易日收盘价）</option></select></label><p class="settings-hint">应用于自选列表、顶部行情和图表报价的涨跌额、涨跌幅及排序。K 线模式使用同来源日线；缺少对应日线时显示 —。十字光标的单根 K 线涨跌及盘前后报价保留各自口径。</p><button type="button" class="secondary-button" id="reset-interaction">恢复默认交互设置</button><p id="interaction-status" role="status"></p></div>`;
  const animationInputs={'smooth-zoom':'smoothZoom','pan-inertia':'panInertia','price-scale-animation':'priceScaleAnimation','price-change-animation':'priceChangeAnimation','progressive-drawing':'progressiveDrawing'};
  const find=s=>container.querySelector(s),render=()=>{find('#zoom-step').value=current.zoomStep;find('#zoom-step-value').textContent=`${current.zoomStep}%`;find('#zoom-anchor').value=current.zoomAnchor;for(const [id,key] of Object.entries(animationInputs))find('#'+id).checked=current[key];find('#mobile-charts').value=current.mobileCharts;find('#mobile-drawing').value=current.mobileDrawing;find('#market-category-display').value=current.marketCategories;find('#quote-change-basis').value=current.changeBasis;find('#price-adjustment').value=current.priceAdjustment;find('#price-adjustment-effects').textContent=({split:'前复权：当前价格保持实际报价，历史价格按当前股本换算，成交量反向调整。新增复权事件后历史数值可能改变，指标也会重新计算；真实市场涨跌仍保留。',back:'已启用后复权：图表显示固定基准下的复权价格，顶部报价和告警仍使用实际价格。',raw:'不复权：保留当时记录的价格和成交量，股本变化造成的名义跳空也会保留，技术指标按这组价格计算。',source:'数据源原口径：由来源决定实际复权方式，具体口径显示在图表品种信息下方；不同来源可能不同。'})[current.priceAdjustment];find('#back-adjustment').checked=current.priceAdjustment==='back';find('#adjustment-base-date').value=current.adjustmentBaseDate;};
  const save=next=>{try{current=saveInteraction(next,storage);onChange?.(current);find('#interaction-status').textContent='已保存';}catch{find('#interaction-status').textContent='设置保存失败，请检查浏览器存储权限';}render();};
  find('#zoom-step').oninput=e=>save({...readInteraction(storage),zoomStep:e.target.value});
  find('#zoom-anchor').onchange=e=>save({...readInteraction(storage),zoomAnchor:e.target.value});
  for(const [id,key] of Object.entries(animationInputs))find('#'+id).onchange=e=>save({...readInteraction(storage),[key]:e.target.checked});
  find('#mobile-charts').onchange=e=>save({...readInteraction(storage),mobileCharts:Number(e.target.value)});
  find('#mobile-drawing').onchange=e=>save({...readInteraction(storage),mobileDrawing:e.target.value});
  find('#market-category-display').onchange=e=>save({...readInteraction(storage),marketCategories:e.target.value});
  find('#back-adjustment').onchange=e=>save({...readInteraction(storage),priceAdjustment:e.target.checked?'back':'split'});
  find('#adjustment-base-date').onchange=e=>save({...readInteraction(storage),adjustmentBaseDate:e.target.value});
  find('#price-adjustment').onchange=e=>save({...readInteraction(storage),priceAdjustment:e.target.value});
  find('#quote-change-basis').onchange=e=>save({...readInteraction(storage),changeBasis:e.target.value});
  find('#reset-interaction').onclick=()=>save(INTERACTION_DEFAULTS);render();
  const listener={storage,apply:settings=>{current=settings;render();}};listeners.add(listener);
  const onStorage=event=>{if((event.key===INTERACTION_KEY||event.key===null)&&(!event.storageArea||event.storageArea===storage))listener.apply(readInteraction(storage));};
  globalThis.addEventListener?.('storage',onStorage);
  return {destroy(){listeners.delete(listener);globalThis.removeEventListener?.('storage',onStorage);}};
}
