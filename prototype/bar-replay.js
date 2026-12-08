const SPEEDS = [0.5, 1, 2, 5, 10];

function findBarIndexAtTime(bars, timeSec) {
  let lo = 0, hi = bars.length - 1, ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time <= timeSec) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

function findNearestBarByX(inst, bars, targetX) {
  if (!inst?.getBarX || !bars.length || !Number.isFinite(targetX)) return -1;
  let bestIdx = -1, bestDist = Infinity;
  for (let i = 0; i < bars.length; i++) {
    const bx = inst.getBarX(bars[i].time);
    if (!Number.isFinite(bx)) continue;
    const d = Math.abs(bx - targetX);
    if (d < bestDist) { bestDist = d; bestIdx = i; }
  }
  return bestIdx;
}

export function createBarReplayController(host) {
  const st = {
    mode: 'idle',
    chartIndex: null,
    assetId: null,
    timeframe: null,
    source: 'auto',
    fullBars: [],
    cursor: 0,
    prevCursor: null,
    speed: 1,
    timer: null,
    hoverIdx: null,
  };

  let barEl = null, overlayEl = null, pickCleanup = null, busy = false, generation = 0;

  const isPicking = () => st.mode === 'picking';
  const isActive = () => st.mode !== 'idle';
  const isReplaying = (index) => st.mode !== 'idle' && (index === undefined || index === st.chartIndex);
  const getBars = (index) => (isReplaying(index) && (st.mode === 'playing' || st.mode === 'paused') && st.fullBars.length)
    ? st.fullBars.slice(0, st.cursor + 1)
    : null;

  const stopTimer = () => { if (st.timer) { clearInterval(st.timer); st.timer = null; } };
  const removeOverlay = () => { pickCleanup?.(); pickCleanup = null; overlayEl?.remove(); overlayEl = null; st.hoverIdx = null; };

  const renderBar = () => {
    if (st.mode !== 'playing' && st.mode !== 'paused') { if (barEl) barEl.hidden = true; return; }
    if (!barEl) {
      barEl = document.createElement('div');
      barEl.className = 'replay-bar';
      barEl.setAttribute('role', 'region');
      barEl.setAttribute('aria-label', 'K线回放控制条');
      barEl.innerHTML = `
        <button type="button" class="replay-btn" data-r-act="repick" title="重新在图表上裁剪起点">✂ 重选</button>
        <div class="replay-sep"></div>
        <button type="button" class="replay-btn" data-r-act="back" title="后退 1 根 K 线 (←)">⏮</button>
        <button type="button" class="replay-btn primary" data-r-act="play" title="播放 / 暂停 (Space)"></button>
        <button type="button" class="replay-btn" data-r-act="fwd" title="前进 1 根 K 线 (→)">⏭</button>
        <select class="replay-speed" data-r-act="speed" aria-label="回放速度" title="每秒播放根数">
          ${SPEEDS.map(v => `<option value="${v}">${v}x</option>`).join('')}
        </select>
        <span class="replay-status" data-r-status></span>
        <div class="replay-sep"></div>
        <button type="button" class="replay-btn" data-r-act="latest" title="恢复完整历史并接入实时行情">跳至最新</button>
        <button type="button" class="replay-btn" data-r-act="exit" aria-label="退出回放" title="退出回放">✕</button>
      `;
      barEl.addEventListener('click', (e) => {
        const b = e.target.closest('[data-r-act]');
        if (!b || b.tagName === 'SELECT') return;
        const act = b.dataset.rAct;
        if (act === 'repick') void repick();
        else if (act === 'back') void stepBackward();
        else if (act === 'play') togglePlay();
        else if (act === 'fwd') stepForward();
        else if (act === 'latest' || act === 'exit') void exit();
      });
      barEl.querySelector('[data-r-act="speed"]').addEventListener('change', (e) => {
        const val = Number(e.target.value);
        if (Number.isFinite(val) && val > 0) {
          st.speed = val;
          if (st.mode === 'playing') { stopTimer(); startTimer(); }
        }
      });
      document.body.appendChild(barEl);
    }
    barEl.hidden = false;
    const playBtn = barEl.querySelector('[data-r-act="play"]');
    const backBtn = barEl.querySelector('[data-r-act="back"]');
    const fwdBtn = barEl.querySelector('[data-r-act="fwd"]');
    const speedSel = barEl.querySelector('[data-r-act="speed"]');
    const statusEl = barEl.querySelector('[data-r-status]');
    const atStart = st.cursor <= 0, atEnd = st.cursor >= st.fullBars.length - 1;
    playBtn.textContent = st.mode === 'playing' ? '⏸ 暂停' : '▶ 播放';
    playBtn.disabled = atEnd && st.mode !== 'playing';
    backBtn.disabled = atStart;
    fwdBtn.disabled = atEnd;
    speedSel.value = String(st.speed);
    const curBar = st.fullBars[st.cursor];
    const tStr = curBar ? host.formatTime(curBar.time) : '';
    statusEl.textContent = `${st.cursor + 1}/${st.fullBars.length}${tStr ? ` · ${tStr}` : ''}`;
  };

  const notifyState = () => host.onStateChange?.(isActive(), st.mode);

  const attachPicker = () => {
    removeOverlay();
    const inst = host.getInstance(st.chartIndex);
    const plot = inst?.getPlotElement?.();
    if (!inst || !plot) return false;
    const cs = globalThis.getComputedStyle?.(plot);
    if (cs?.position === 'static') plot.style.position = 'relative';
    overlayEl = document.createElement('div');
    overlayEl.className = 'replay-pick-overlay';
    const mask = document.createElement('div'); mask.className = 'replay-mask-right';
    const line = document.createElement('div'); line.className = 'replay-scissor-line';
    const tip = document.createElement('div'); tip.className = 'replay-pick-tip';
    tip.textContent = '✂ 移动并点击 K 线选择回放起点 (Esc 取消)';
    mask.hidden = true; line.hidden = true; tip.style.left = '50%';
    overlayEl.append(mask, line, tip);
    plot.appendChild(overlayEl);

    const resolveIndex = (clientX) => {
      const rect = plot.getBoundingClientRect();
      const relX = Math.max(0, Math.min(rect.width, clientX - rect.left));
      let idx = findNearestBarByX(inst, st.fullBars, relX);
      if (idx < 0) {
        const ht = host.getHoverTime?.(st.chartIndex);
        idx = Number.isFinite(ht) ? findBarIndexAtTime(st.fullBars, ht) : Math.floor(st.fullBars.length * 0.65);
      }
      idx = Math.max(0, Math.min(st.fullBars.length - 1, idx));
      const bx = inst.getBarX?.(st.fullBars[idx]?.time);
      const x = Number.isFinite(bx) ? Math.max(0, Math.min(rect.width, bx)) : relX;
      return { idx, x, width: rect.width };
    };
    const paint = (clientX) => {
      const { idx, x, width } = resolveIndex(clientX);
      st.hoverIdx = idx;
      mask.hidden = false; line.hidden = false;
      line.style.left = `${x}px`;
      mask.style.left = `${x}px`;
      tip.style.left = `${Math.max(105, Math.min(width - 105, x))}px`;
      const b = st.fullBars[idx];
      tip.textContent = `✂ 点击从这里回放 · ${b ? host.formatTime(b.time) : ''}`;
    };
    let down = null;
    const onMove = (e) => { if (e.pointerType !== 'touch' || down) paint(e.clientX); };
    const onDown = (e) => {
      if (e.button === 2) { e.preventDefault(); e.stopPropagation(); void cancelPick(); return; }
      if (e.button !== 0) return;
      down = { x: e.clientX, y: e.clientY };
      paint(e.clientX);
    };
    const onUp = (e) => {
      if (!down || e.button !== 0) return;
      const dist = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      down = null;
      if (dist <= 6) {
        e.preventDefault(); e.stopPropagation();
        const { idx } = resolveIndex(e.clientX);
        void cutAt(idx);
      }
    };
    const onCtx = (e) => { e.preventDefault(); e.stopPropagation(); void cancelPick(); };
    plot.addEventListener('pointermove', onMove, true);
    plot.addEventListener('pointerdown', onDown, true);
    plot.addEventListener('pointerup', onUp, true);
    plot.addEventListener('contextmenu', onCtx, true);
    pickCleanup = () => {
      plot.removeEventListener('pointermove', onMove, true);
      plot.removeEventListener('pointerdown', onDown, true);
      plot.removeEventListener('pointerup', onUp, true);
      plot.removeEventListener('contextmenu', onCtx, true);
    };
    return true;
  };

  const startPick = () => {
    if(busy)return false;
    const idx = host.getActiveIndex();
    const c = host.getConfig(idx), inst = host.getInstance(idx), snap = host.getSnapshot(idx);
    const bars = snap?.bars || inst?.options?.bars || [];
    if (!c || !inst || bars.length < 2) { host.toast?.('当前图表 K 线数据不足，请等待加载完成'); return false; }
    generation++;stopTimer(); removeOverlay();
    if (barEl) barEl.hidden = true;
    st.mode = 'picking';
    st.chartIndex = idx;
    st.assetId = c.assetId;
    st.timeframe = c.timeframe;
    st.source = c.source || 'auto';
    st.fullBars = bars.map(b => ({ ...b }));
    st.prevCursor = null;
    inst.cancelDrawing?.();
    attachPicker();
    notifyState();
    host.toast?.('请点击要开始回放的 K 线位置 (右键或 Esc 取消)');
    return true;
  };

  const cutAt = async (index) => {
    if (busy || !st.fullBars.length) return;
    busy = true;const operation=generation;
    try {
      stopTimer(); removeOverlay();
      st.cursor = Math.max(0, Math.min(st.fullBars.length - 1, index));
      st.prevCursor = null;
      st.mode = 'paused';
      const sliced = st.fullBars.slice(0, st.cursor + 1);
      const inst = host.getInstance(st.chartIndex);
      await inst?.setReplayBars?.(sliced, { rightOffset: 12 });
      if(operation!==generation)return;
      host.onBarsChanged?.(st.chartIndex, sliced);
      renderBar();
      notifyState();
    } finally { busy = false; }
  };

  const stepForward = () => {
    if (busy || (st.mode !== 'playing' && st.mode !== 'paused')) return false;
    if (st.cursor >= st.fullBars.length - 1) {
      pause();
      host.toast?.('已回放到最新一根 K 线');
      return false;
    }
    st.cursor += 1;
    const bar = st.fullBars[st.cursor];
    const inst = host.getInstance(st.chartIndex);
    inst?.applyLiveBar?.(bar,{replay:true});
    inst?.ensureBarVisible?.(bar.time);
    host.onBarsChanged?.(st.chartIndex, st.fullBars.slice(0, st.cursor + 1));
    renderBar();
    return true;
  };

  const stepBackward = async () => {
    if (busy || (st.mode !== 'playing' && st.mode !== 'paused')) return false;
    if (st.mode === 'playing') pause();
    if (st.cursor <= 0) { host.toast?.('已是第一根 K 线'); return false; }
    busy = true;const operation=generation;
    try {
      st.cursor -= 1;
      const sliced = st.fullBars.slice(0, st.cursor + 1);
      const inst = host.getInstance(st.chartIndex);
      const rightOffset = inst?.captureViewport?.()?.rightOffset;
      await inst?.setReplayBars?.(sliced, { rightOffset });
      if(operation!==generation)return;
      host.onBarsChanged?.(st.chartIndex, sliced);
      renderBar();
      return true;
    } finally { busy = false; }
  };

  const startTimer = () => {
    stopTimer();
    const ms = Math.max(80, Math.round(1000 / st.speed));
    st.timer = setInterval(() => { stepForward(); }, ms);
  };

  const play = () => {
    if (st.mode !== 'paused' && st.mode !== 'playing') return;
    if (st.cursor >= st.fullBars.length - 1) { host.toast?.('已回放到最新一根 K 线'); return; }
    st.mode = 'playing';
    renderBar();
    notifyState();
    startTimer();
  };

  const pause = () => {
    stopTimer();
    if (st.mode === 'playing') { st.mode = 'paused'; renderBar(); notifyState(); }
  };

  const togglePlay = () => { if (st.mode === 'playing') pause(); else if (st.mode === 'paused') play(); };

  const repick = async () => {
    if (busy || (st.mode !== 'playing' && st.mode !== 'paused')) return;
    busy = true;const operation=generation;
    try {
      pause();
      st.prevCursor = st.cursor;
      st.mode = 'picking';
      if (barEl) barEl.hidden = true;
      const inst = host.getInstance(st.chartIndex);
      await inst?.setReplayBars?.(st.fullBars, { rightOffset: 8 });
      if(operation!==generation)return;
      attachPicker();
      notifyState();
      host.toast?.('请点击新的回放起点 K 线');
    } finally { busy = false; }
  };

  const cancelPick = async () => {
    if (st.mode !== 'picking') return;
    if (st.prevCursor !== null) {
      await cutAt(st.prevCursor);
      return;
    }
    await exit({ silent: true, skipRestore: true });
    host.toast?.('已取消 K 线回放');
  };

  const exit = async ({ silent = false, skipRestore = false } = {}) => {
    generation++;
    const prevIdx = st.chartIndex;
    const wasActive = st.mode !== 'idle';
    const hadCut = st.mode === 'playing' || st.mode === 'paused' || st.prevCursor !== null;
    stopTimer(); removeOverlay();
    if (barEl) barEl.hidden = true;
    const fallbackBars = st.fullBars;
    st.mode = 'idle'; st.chartIndex = null; st.fullBars = []; st.cursor = 0; st.prevCursor = null;
    if (prevIdx !== null && hadCut && !skipRestore) {
      const inst = host.getInstance(prevIdx);
      const latest = host.getSnapshot(prevIdx)?.bars || fallbackBars;
      if (inst && !inst.destroyed && latest?.length) await inst.setReplayBars?.(latest, { rightOffset: 6, replay:false, sourceData:host.getSnapshot(prevIdx) });
      host.onBarsChanged?.(prevIdx, null);
    }
    if (wasActive) {notifyState();host.onExit?.(prevIdx); }
    if (wasActive && !silent) host.toast?.('已退出 K 线回放，恢复实时行情');
  };

  const toggle = () => { if (isActive()) void exit(); else startPick(); };

  const handleKeydown = (e) => {
    if (!isActive()) return false;
    if (st.mode === 'picking' && e.key === 'Escape') { e.preventDefault(); void cancelPick(); return true; }
    if ((st.mode === 'playing' || st.mode === 'paused') && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (e.code === 'Space' || e.key === ' ') { e.preventDefault(); togglePlay(); return true; }
      if (e.key === 'ArrowRight') { e.preventDefault(); stepForward(); return true; }
      if (e.key === 'ArrowLeft') { e.preventDefault(); void stepBackward(); return true; }
    }
    return false;
  };

  return { toggle, startPick, cutAt, stepForward, stepBackward, exit, isActive, isPicking, isReplaying, getBars, handleKeydown };
}
