import test from 'node:test';
import assert from 'node:assert/strict';
import { createBarReplayController } from '../prototype/bar-replay.js';

function fakeDom() {
  const prevDoc = globalThis.document;
  const prevStyle = globalThis.getComputedStyle;
  const makeEl = (tag) => {
    const el = {
      tagName: String(tag).toUpperCase(),
      className: '',
      children: [],
      style: {},
      hidden: false,
      disabled: false,
      value: '',
      textContent: '',
      _html: '',
      listeners: new Map(),
      attributes: new Map(),
      dataset: {},
      setAttribute(k, v) { this.attributes.set(k, String(v)); },
      addEventListener(type, fn) { this.listeners.set(type, fn); },
      removeEventListener(type) { this.listeners.delete(type); },
      append(...nodes) { this.children.push(...nodes); },
      appendChild(node) { this.children.push(node); return node; },
      remove() {},
      getBoundingClientRect() { return { left: 0, width: 400, top: 0, height: 200 }; },
      querySelector(sel) {
        const m = /\[data-r-act="([^"]+)"\]|\[data-r-status\]/.exec(sel);
        if (!m) return null;
        if (!this._controls) {
          this._controls = {
            play: makeEl('button'), back: makeEl('button'), fwd: makeEl('button'),
            speed: makeEl('select'), status: makeEl('span'),
          };
        }
        if (sel === '[data-r-status]') return this._controls.status;
        return this._controls[m[1]] || makeEl('button');
      },
      set innerHTML(v) { this._html = v; },
      get innerHTML() { return this._html; },
    };
    return el;
  };
  const body = makeEl('body');
  globalThis.document = { body, createElement: makeEl };
  globalThis.getComputedStyle = () => ({ position: 'relative' });
  return {
    plot: makeEl('div'),
    restore() {
      if (prevDoc) globalThis.document = prevDoc; else delete globalThis.document;
      if (prevStyle) globalThis.getComputedStyle = prevStyle; else delete globalThis.getComputedStyle;
    },
  };
}

test('bar-replay controller slices bars, steps forward/backward cleanly, and restores full series on exit', async () => {
  const dom = fakeDom();
  try {
    const fullBars = Array.from({ length: 10 }, (_, i) => ({
      time: 1700000000 + i * 3600, open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i, volume: 500,
    }));
    const calls = [];
    const inst = {
      destroyed: false,
      options: { bars: fullBars },
      getPlotElement: () => dom.plot,
      getBarX: (t) => (t - fullBars[0].time) / 36,
      cancelDrawing() { calls.push('cancelDrawing'); },
      captureViewport: () => ({ barSpacing: 10, rightOffset: 7 }),
      async setReplayBars(bars, opts) { calls.push(['setReplayBars', bars.length, opts?.rightOffset]); },
      applyLiveBar(bar) { calls.push(['applyLiveBar', bar.time]); },
      ensureBarVisible(t) { calls.push(['ensureBarVisible', t]); },
    };
    const states = [], changes = [];
    const ctrl = createBarReplayController({
      getActiveIndex: () => 0,
      getConfig: () => ({ assetId: 'btc', timeframe: '1h', source: 'auto' }),
      getInstance: () => inst,
      getSnapshot: () => ({ bars: fullBars }),
      getHoverTime: () => null,
      formatTime: (t) => String(t),
      toast: () => {},
      onStateChange: (active, mode) => states.push([active, mode]),
      onBarsChanged: (idx, sliced) => changes.push([idx, sliced ? sliced.length : null]),
    });

    assert.equal(ctrl.isActive(), false);
    assert.equal(ctrl.startPick(), true);
    assert.equal(ctrl.isPicking(), true);
    assert.equal(ctrl.isReplaying(0), true);
    assert.equal(ctrl.isReplaying(1), false);
    assert.equal(ctrl.getBars(0), null);

    await ctrl.cutAt(4);
    assert.equal(ctrl.isPicking(), false);
    assert.equal(ctrl.getBars(0).length, 5);
    assert.deepEqual(changes.at(-1), [0, 5]);

    assert.equal(ctrl.stepForward(), true);
    assert.equal(ctrl.getBars(0).length, 6);
    assert.deepEqual(calls.at(-1), ['ensureBarVisible', fullBars[5].time]);

    assert.equal(await ctrl.stepBackward(), true);
    assert.equal(ctrl.getBars(0).length, 5);

    await ctrl.exit({ silent: true });
    assert.equal(ctrl.isActive(), false);
    assert.equal(ctrl.getBars(0), null);
    assert.deepEqual(changes.at(-1), [0, null]);
    assert.deepEqual(calls.at(-1), ['setReplayBars', 10, 6]);
    assert.deepEqual(states.at(-1), [false, 'idle']);
  } finally {
    dom.restore();
  }
});

test('exiting while a replay cut is pending never publishes a stale cut or restores replay UI',async()=>{
 const dom=fakeDom();try{
  let release;const changes=[],bars=Array.from({length:5},(_,i)=>({time:1700000000+i*3600,open:1,high:2,low:1,close:2}));
  const inst={getPlotElement:()=>dom.plot,getBarX:()=>20,cancelDrawing(){},setReplayBars:(_b,o)=>o.replay===false?Promise.resolve():new Promise(r=>{release=r;})};
  const replay=createBarReplayController({getActiveIndex:()=>0,getConfig:()=>({assetId:'btc',timeframe:'1h'}),getInstance:()=>inst,getSnapshot:()=>({bars}),formatTime:String,onBarsChanged:(_i,b)=>changes.push(b)});
  replay.startPick();const cut=replay.cutAt(2);await replay.exit();release();await cut;assert.equal(replay.isActive(),false);assert.deepEqual(changes,[null]);
 }finally{dom.restore();}
});
