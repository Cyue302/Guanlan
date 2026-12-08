import {TIMEFRAMES} from './timeframes.js';
import {assetFromId} from './market-symbols.js';
import {safeQuoteForBasis,alertBasisId} from './price-basis.js';
const randomUUID=()=>crypto.randomUUID();

export function reconcileAlertBasis(rule,data){
  const basis=data?.source?.priceBasis;if(!basis){rule.error='缺少行情价格口径，未检查触发条件';return false;}
  if(!basis.verified||!Array.isArray(basis.events)||!safeQuoteForBasis(data.quote,basis)){rule.error='复权事件尚未核验到报价日期，未检查触发条件';return false;}
  if(!data.source.id||!data.source.symbol){rule.error='行情来源或品种标识缺失，未检查触发条件';return false;}
  const next={...basis,id:alertBasisId(basis),mode:basis.mode==='not_applicable'?'not_applicable':'raw'};
  const identity=`${data.source.id}:${data.source.symbol}`,old=rule.priceBasis;
  const pause=message=>{rule.status='paused';rule.error=message;rule.waiting=message;return false;};
  if(rule.source&&rule.source!=='auto'&&rule.source!==data.source.id||rule.sourceSymbol&&rule.sourceSymbol!==data.source.symbol)return pause('告警数据源已改变，未混用目标价');
  if(!old){
    if(next.mode!=='not_applicable'&&rule.priceBasisId!==next.id)return pause('告警价格口径未确认或已改变：原目标价已保留，请修改价格并确认后重新启用');
  }else if(rule.priceSource!==identity)return pause('告警数据源已改变，未混用目标价');
  else if(old.id!==next.id){
    if(old.mode!==next.mode)return pause('告警复权方式已改变，请确认目标价');
    const before=new Map((old.events||[]).map(e=>[e.date,e.ratio]));
    if([...before].some(([date,ratio])=>!next.events.some(e=>e.date===date&&e.ratio===ratio)))return pause('复权历史被供应商修订，请确认原告警价格');
    const added=next.events.filter(e=>!before.has(e.date));
    if(!added.length||added.some(e=>e.date<old.checkedDate))return pause('发现追溯补录的复权事件，请确认原告警价格');
    const factor=added.reduce((v,e)=>v/e.ratio,1),original=rule.price;
    rule.price*=factor;if(Number.isFinite(rule.previousPrice))rule.previousPrice*=factor;
    rule.adjustmentHistory=[...(rule.adjustmentHistory||[]),{from:old.id,to:next.id,original,price:rule.price,events:added,at:Date.now()}].slice(-50);
  }
  // A rule needs the denomination history, not repeated source URLs and chart
  // metadata in every ten-second alert response and encrypted save.
  rule.priceBasis={id:next.id,mode:next.mode,revision:next.revision,checkedDate:next.checkedDate,events:next.events.map(({date,ratio})=>({date,ratio}))};rule.priceBasisId=next.id;rule.priceSource=identity;rule.source=data.source.id;rule.sourceSymbol=data.source.symbol;return true;
}

export function alertReached(rule, price, previous) {
  if (!Number.isFinite(price) || !Number.isFinite(rule.price)) return false;
  if (rule.condition === 'above') return price >= rule.price;
  if (rule.condition === 'below') return price <= rule.price;
  return rule.condition === 'cross' && Number.isFinite(previous) && ((previous < rule.price && price >= rule.price) || (previous > rule.price && price <= rule.price));
}

function alertTimeframe(catalog,asset,source){
  if(!catalog)return '15m';
  const portable=assetFromId(asset);if(portable&&!catalog.assets.some(a=>a.id===asset)){const mapped=portable.sources.map(s=>({...s,timeframes:catalog.sources.find(p=>p.id===s.id)?.timeframes||TIMEFRAMES}));catalog={...catalog,assets:[...catalog.assets,{...portable,sources:mapped}]};}
  const mappings=catalog.assets.find(a=>a.id===asset)?.sources?.filter(s=>(source==='auto'&&!s.proxy)||s.id===source)||[];
  const frames=new Set(mappings.flatMap(s=>s.timeframes||[]));
  const chosen=['15m',...TIMEFRAMES.filter(t=>t!=='15m')].find(frame=>frames.has(frame));
  if(!chosen)throw new Error('所选来源没有此品种的可用告警周期');
  return chosen;
}

export function createAlertEngine({fetchMarketBars,getMarketCatalog,load,persist,onEvent=()=>{},scope='本机服务运行期间；单次触发；延迟遵循数据源',intervalMs=10000,fetchTimeoutMs=20000}){
  let records = [], events = [], timer = null, pollTask = null, pollAbort = null, lastPoll = null, saveChain = Promise.resolve(), generation = 0, stopped = false;
  const ready=load().then(saved=>{records=Array.isArray(saved.records)?saved.records.filter(r=>r.status!=='deleted'):[];events=Array.isArray(saved.events)?saved.events.slice(0,200):[];});
  const save=()=>{const value=structuredClone({version:1,records,events});saveChain=saveChain.catch(()=>{}).then(()=>persist(value));return saveChain;};
  async function fetchQuote(asset, source, parentSignal) {
    const controller = new AbortController();
    let rejectAbort;
    const aborted = new Promise((_, reject) => { rejectAbort = reject; });
    const onAbort = () => { controller.abort(); rejectAbort(new Error('行情轮询已停止')); };
    parentSignal.addEventListener('abort', onAbort, { once: true });
    const timeout = setTimeout(() => { controller.abort(); rejectAbort(new Error('行情请求超时')); }, fetchTimeoutMs);
    try {
      if (parentSignal.aborted) onAbort();
      return await Promise.race([aborted, Promise.resolve().then(async () => { const catalog=getMarketCatalog?await getMarketCatalog():null;controller.signal.throwIfAborted(); return fetchMarketBars({ asset, timeframe:alertTimeframe(catalog,asset,source), limit: 2, source, adjustment:'source', signal: controller.signal }); })]);
    } finally { clearTimeout(timeout); parentSignal.removeEventListener('abort', onAbort); }
  }
  async function runPoll(runGeneration, signal) {
    // Each copy identifies the exact armed revision. A pause, delete, rearm, or edit
    // while the feed is pending must not be undone by that older feed response.
    const active = records.filter(r => r.status === 'active').map(r => ({ ...r }));
    const results = new Map();
    const keyOf=r=>`${r.asset}\0${r.source}`;
    await Promise.all([...new Set(active.map(keyOf))].map(async key => {
      const [asset, source] = key.split('\0');
      try { results.set(key, { data: await fetchQuote(asset, source, signal) }); }
      catch (error) { results.set(key, { error: error.message }); }
    }));
    if (stopped || runGeneration !== generation || signal.aborted) return;
    const now = Date.now(); lastPoll = now;
    let changed = false;
    for (const snapshot of active) {
      const r = records.find(record => record.id === snapshot.id);
      if (!r || r.status !== 'active' || r.armedAt !== snapshot.armedAt || (r.revision || 0) !== (snapshot.revision || 0)) continue;
      const result = results.get(keyOf(r)); r.checkedAt = now; changed = true;
      if (!result || result.error) { r.error = result?.error || '行情获取失败'; continue; }
      const data = result.data, q = data?.quote;
      r.sourceName = data?.source?.name; r.delayLabel = data?.delay?.label;
      if (!q || !Number.isFinite(q.price) || !Number.isFinite(q.time) || q.time <= 0) { r.error = '数据源没有可验证时间的报价'; continue; }
      if(!reconcileAlertBasis(r,data))continue;
      r.error = null; r.lastPrice = q.price; r.quoteTime = q.time;
      if (q.time * 1000 < r.armedAt) { r.waiting = '等待启用后的新报价'; continue; }
      r.waiting = null;
      if (q.time <= Number(r.evaluatedTime || 0)) continue;
      const reached = alertReached(r, q.price, r.previousPrice);
      r.previousPrice = q.price; r.evaluatedTime = q.time;
      if (reached) {
        r.status = 'triggered'; r.triggeredAt = now;
        events.unshift({ id: randomUUID(), alertId: r.id, asset: r.asset, price: q.price, target: r.price, condition: r.condition, quoteTime: q.time, time: now, source: r.sourceName, delay: r.delayLabel });
        events = events.slice(0, 200);
        const event=events[0];
        Promise.resolve().then(()=>onEvent(event)).catch(()=>{});
      }
    }
    if (changed) await save();
  }
  async function poll() {
    const beforeReady = generation;
    await ready;
    if (stopped || beforeReady !== generation) return;
    if (pollTask) return pollTask;
    const controller = new AbortController(); pollAbort = controller;
    const task = runPoll(generation, controller.signal); pollTask = task;
    try { await task; }
    finally { if (pollTask === task) { pollTask = null; pollAbort = null; } }
  }
  async function valid(rule) {
    const catalog=getMarketCatalog?await getMarketCatalog():null;
    const assets=catalog?.assets?.map(a=>a.id)||['spx', 'gold', 'btc', 'hsi', 'sh', 'oil', 'dxy', 'eth'];
    const sources=catalog?.sources?.map(s=>s.id)||['auto', 'yahoo', 'binance', 'tradingview', 'eastmoney', 'tencent', 'stooq'];
    if (!assets.includes(rule.asset)&&!assetFromId(rule.asset)) throw new Error('不支持的品种');
    if (!sources.includes(rule.source)) throw new Error('不支持的数据源');
    alertTimeframe(catalog,rule.asset,rule.source);
    if (!Number.isFinite(rule.price) || rule.price <= 0) throw new Error('告警价格必须大于0');
    if (!['above', 'below', 'cross'].includes(rule.condition)) throw new Error('无效的告警条件');
  }
  async function request(method,pathname,input={}){
    const reply=(status,data)=>({status,data:structuredClone(data)});
    try {
      await ready;
      const route = /^\/api\/alerts(?:\/([^/]+))?$/.exec(pathname);
      if (!route) { return reply( 404, { ok: false, error: { message: '告警接口不存在' } }); }
      const id = route[1];
      if (method === 'GET') { return reply( 200, { ok: true, records, events, monitor: { running: Boolean(timer), intervalSeconds: intervalMs / 1000, lastPoll, scope } }); }
      if (method === 'POST' && !id) {
        const b = input;
        if (records.length >= 256) throw new Error('最多256条告警');
        const r = { id: randomUUID(), asset: b.asset, source: b.source || 'auto', price: Number(b.price), condition: b.condition || 'cross', label: String(b.label || '').slice(0, 100), status: 'active', createdAt: Date.now(), armedAt: Date.now(), revision: 0 };
        r.priceBasisId=typeof b.priceBasisId==='string'?b.priceBasisId.slice(0,100):null;
        r.sourceSymbol=typeof b.sourceSymbol==='string'?b.sourceSymbol.slice(0,240):null;
        await valid(r); records.push(r); await save(); void poll().catch(() => {}); return reply(201, {ok:true,record:r});
      }
      const index = records.findIndex(r => r.id === id), r = records[index];
      if (!r) { return reply( 404, { ok: false, error: { message: '告警不存在' } }); }
      if (method === 'DELETE') { records.splice(index, 1); await save(); return reply( 200, { ok: true }); }
      if (method === 'PATCH') {
        const b = input, next = { ...r };
        if (b.price !== undefined) next.price = Number(b.price);
        if(b.price!==undefined){if(b.source&&b.source!==r.source||b.sourceSymbol&&r.sourceSymbol&&b.sourceSymbol!==r.sourceSymbol)throw Error('修改告警必须使用原数据源和品种');if(typeof b.priceBasisId==='string'){next.priceBasisId=b.priceBasisId.slice(0,100);delete next.priceBasis;delete next.priceSource;if(b.sourceSymbol)next.sourceSymbol=b.sourceSymbol.slice(0,240);}}
        if (b.condition !== undefined) next.condition = b.condition;
        if (b.status !== undefined) { if (!['active', 'paused'].includes(b.status)) throw new Error('无效状态'); next.status = b.status; }
        // Stopping an existing rule must remain possible after its source is disabled or removed.
        if(!(b.status==='paused'&&b.price===undefined&&b.condition===undefined))await valid(next);
        next.revision = (r.revision || 0) + 1;
        if (next.status === 'active') { next.armedAt = Date.now(); delete next.previousPrice; delete next.evaluatedTime; delete next.triggeredAt; delete next.waiting; delete next.error; }
        // Request-body reads yield; a concurrent delete must remain a delete.
        const currentIndex = records.findIndex(record => record === r);
        if (currentIndex < 0) { return reply( 409, { ok: false, error: { message: '告警已发生变化，请刷新后重试' } }); }
        records[currentIndex] = next; await save(); return reply( 200, { ok: true, record: next });
      }
      return reply( 405, { ok: false, error: { message: '不支持此操作' } });
    } catch (error) { return reply( 400, { ok: false, error: { message: error.message } }); }
  }
  return {
    request, poll, ready,
    start() { if (!timer) { stopped = false; timer = setInterval(() => void poll().catch(() => {}), intervalMs); timer.unref?.(); void poll().catch(() => {}); } },
    async stop() { stopped = true; generation++; clearInterval(timer); timer = null; pollAbort?.abort(); await pollTask?.catch(() => {}); await saveChain; },
  };
}
