import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INTERACTION_KEY, INTERACTION_DEFAULTS, readInteraction, saveInteraction,
  animationOptions, withGlobalAnimations,
  applyChartInteraction, bindChartInteraction, mountInteractionSettings,
} from '../prototype/interaction-settings.js';

function memoryStorage(initial) {
  const values = new Map(initial ? [[INTERACTION_KEY, JSON.stringify(initial)]] : []);
  return {
    writes: 0, fail: false,
    getItem: key => values.get(key) ?? null,
    setItem(key, value) {
      if (this.fail) throw new Error('storage denied');
      this.writes++; values.set(key, value);
    },
    removeItem: key => values.delete(key),
  };
}

// Emit synchronous config changes like Vela, including when programmatic writes
// happen while another chart is broadcasting a user edit.
function chartFixture() {
  const values = new Map([
    ['zoomAnchor', 'right'], ['animZoom', 70], ['animPan', 110],
    ['animAutoscale', 80], ['animLiveBar', 0], ['intro', 'settle'],
  ]);
  const listeners = new Set(), calls = [];
  const durations = {animZoom: 70, animPan: 110, animAutoscale: 80, animLiveBar: 90};
  const renderer = {
    renderer: {input: {}},
    get: key => values.get(key),
    set(key, value) {
      calls.push([key, value]);
      values.set(key, key in durations ? (value === true ? durations[key] : value === false ? 0 : value) : value);
      for (const listener of listeners) listener();
    },
    onConfigChanged(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
  return {renderer, calls, listeners};
}

function storageEvents() {
  const oldAdd = globalThis.addEventListener, oldRemove = globalThis.removeEventListener;
  const listeners = new Set();
  globalThis.addEventListener = (type, fn) => { if (type === 'storage') listeners.add(fn); };
  globalThis.removeEventListener = (type, fn) => { if (type === 'storage') listeners.delete(fn); };
  return {
    listeners,
    emit(event) { for (const fn of listeners) fn(event); },
    restore() {
      if (oldAdd) globalThis.addEventListener = oldAdd; else delete globalThis.addEventListener;
      if (oldRemove) globalThis.removeEventListener = oldRemove; else delete globalThis.removeEventListener;
    },
  };
}

function settingsContainer() {
  const elements = new Map();
  return {
    innerHTML: '',
    querySelector(selector) {
      if (!elements.has(selector)) elements.set(selector, {value: '', checked: false, textContent: ''});
      return elements.get(selector);
    },
  };
}

const nativeState = flags => ({workspace: {charts: [{rendererConfig: {
  animations: {zoom: flags, pan: flags, autoscale: flags, intro: flags},
  priceScale: {animateLastPrice: flags, mode: 'logarithmic'},
  candles: {upColor: '#123456'},
}}]}});





test('global animation flags override stale native state while retaining other renderer configuration', () => {
  const config = nativeState(true).workspace.charts[0].rendererConfig;
  const merged = withGlobalAnimations(config, {...INTERACTION_DEFAULTS, smoothZoom: false});
  assert.deepEqual(merged.animations, {zoom: false, pan: false, autoscale: false, intro: false});
  assert.deepEqual(merged.priceScale, {animateLastPrice: false, mode: 'logarithmic'});
  assert.deepEqual(merged.candles, {upColor: '#123456'});
  assert.equal(config.animations.zoom, true); assert.equal(config.priceScale.animateLastPrice, true);
});

test('native edits propagate all five animation switches to existing and newly created charts without write loops', () => {
  const storage = memoryStorage(INTERACTION_DEFAULTS), a = chartFixture(), b = chartFixture();
  const boundA = bindChartInteraction(a, {storage}), boundB = bindChartInteraction(b, {storage});
  let boundC;
  try {
    for (const [feature, value] of [['animZoom', false], ['animPan', true], ['animAutoscale', true], ['animLiveBar', true], ['intro', 'settle']]) {
      const before = storage.writes;
      a.renderer.set(feature, value);
      assert.equal(storage.writes, before + 1, `one persisted change for ${feature}`);
      assert.equal(b.renderer.get(feature), a.renderer.get(feature));
    }
    assert.deepEqual(animationOptions(readInteraction(storage)), {zoom: false, pan: true, autoscale: true, liveBar: true, intro: true});
    const c = chartFixture(); boundC = bindChartInteraction(c, {storage});
    for (const feature of ['animZoom', 'animPan', 'animAutoscale', 'animLiveBar', 'intro']) assert.equal(c.renderer.get(feature), a.renderer.get(feature));
    assert.equal(storage.writes, 5, 'initializing a new symbol must not overwrite saved values');
  } finally { boundA.destroy(); boundB.destroy(); boundC?.destroy(); }
});

test('native zoom and workbench smooth zoom share a live value in both directions', () => {
  const storage = memoryStorage(INTERACTION_DEFAULTS), chart = chartFixture(), container = settingsContainer();
  const binding = bindChartInteraction(chart, {storage}), ui = mountInteractionSettings(container, {storage});
  try {
    chart.renderer.set('animZoom', false);
    assert.equal(container.querySelector('#smooth-zoom').checked, false);
    container.querySelector('#smooth-zoom').onchange({target: {checked: true}});
    assert.equal(chart.renderer.get('animZoom'), 70);
    assert.equal(readInteraction(storage).smoothZoom, true);
    chart.renderer.set('animPan', true);
    assert.equal(container.querySelector('#pan-inertia').checked, true);
    container.querySelector('#zoom-step').oninput({target: {value: '19'}});
    assert.equal(readInteraction(storage).panInertia, true, 'editing another setting keeps the latest native change');
  } finally { ui.destroy(); binding.destroy(); }
});

test('reapplying global settings and unrelated config edits never replay an enabled intro', () => {
  const storage = memoryStorage({...INTERACTION_DEFAULTS, progressiveDrawing: true}), chart = chartFixture();
  const binding = bindChartInteraction(chart, {storage});
  try {
    chart.calls.length = 0;
    binding.apply(); applyChartInteraction(chart, readInteraction(storage));
    saveInteraction({...readInteraction(storage), zoomStep: 21, zoomAnchor: 'right'}, storage);
    const writes = storage.writes;
    chart.renderer.set('backgroundColor', '#abcdef');
    assert.equal(storage.writes, writes, 'theme edits do not save animation preferences');
    assert.equal(chart.calls.filter(([key]) => key === 'intro').length, 0);
    saveInteraction({...readInteraction(storage), progressiveDrawing: false}, storage);
    saveInteraction({...readInteraction(storage), progressiveDrawing: true}, storage);
    assert.deepEqual(chart.calls.filter(([key]) => key === 'intro'), [['intro', false], ['intro', 'settle']]);
  } finally { binding.destroy(); }
});

test('cross-tab updates refresh charts and an open settings panel, ignore other storage, and unsubscribe on destroy', () => {
  const events = storageEvents(), storage = memoryStorage(INTERACTION_DEFAULTS), other = memoryStorage();
  const chart = chartFixture(), container = settingsContainer();
  const binding = bindChartInteraction(chart, {storage}), ui = mountInteractionSettings(container, {storage});
  try {
    storage.setItem(INTERACTION_KEY, JSON.stringify({...INTERACTION_DEFAULTS, smoothZoom: false, priceChangeAnimation: true}));
    events.emit({key: INTERACTION_KEY, storageArea: other});
    assert.equal(chart.renderer.get('animZoom'), 70);
    const writes = storage.writes;
    events.emit({key: INTERACTION_KEY, storageArea: storage});
    assert.equal(chart.renderer.get('animZoom'), 0);
    assert.equal(chart.renderer.get('animLiveBar'), 90);
    assert.equal(container.querySelector('#price-change-animation').checked, true);
    assert.equal(storage.writes, writes, 'receiving a storage event must not echo writes');
    storage.removeItem(INTERACTION_KEY); events.emit({key: null, storageArea: storage});
    assert.equal(chart.renderer.get('animZoom'), 70);
    assert.equal(container.querySelector('#price-change-animation').checked, false);
    ui.destroy(); binding.destroy();
    assert.equal(events.listeners.size, 0); assert.equal(chart.listeners.size, 0);
    const calls = chart.calls.length;
    saveInteraction({...INTERACTION_DEFAULTS, smoothZoom: false}, storage);
    assert.equal(chart.calls.length, calls, 'disposed charts are not updated by other charts');
  } finally { ui.destroy(); binding.destroy(); events.restore(); }
});

test('state restoration cannot publish stale animation preferences and reapplies current globals afterward', () => {
  const storage = memoryStorage({...INTERACTION_DEFAULTS, smoothZoom: false}), chart = chartFixture();
  let capture = true;
  const binding = bindChartInteraction(chart, {storage, shouldCapture: () => capture});
  try {
    capture = false;
    chart.renderer.set('animZoom', true); chart.renderer.set('animPan', true);
    assert.equal(storage.writes, 0);
    binding.apply(); capture = true;
    assert.equal(chart.renderer.get('animZoom'), 0); assert.equal(chart.renderer.get('animPan'), 0);
    chart.renderer.set('animZoom', true);
    assert.equal(storage.writes, 1); assert.equal(readInteraction(storage).smoothZoom, true);
  } finally { binding.destroy(); }
});

test('storage failures report unsaved animation changes without broadcasting or replacing saved preferences', () => {
  const storage = memoryStorage(INTERACTION_DEFAULTS), a = chartFixture(), b = chartFixture(), errors = [];
  const bindingA = bindChartInteraction(a, {storage, onError: error => errors.push(error)});
  const bindingB = bindChartInteraction(b, {storage});
  const container = settingsContainer(), ui = mountInteractionSettings(container, {storage});
  try {
    storage.fail = true; a.renderer.set('animZoom', false);
    assert.equal(errors.length, 1); assert.match(errors[0], /保存失败/);
    assert.equal(b.renderer.get('animZoom'), 70);
    assert.equal(readInteraction(storage).smoothZoom, true);
    container.querySelector('#pan-inertia').onchange({target: {checked: true}});
    assert.match(container.querySelector('#interaction-status').textContent, /保存失败/);
    assert.equal(container.querySelector('#pan-inertia').checked, false);
    assert.equal(readInteraction(storage).panInertia, false);
    storage.fail = false; bindingA.apply(); a.renderer.set('animZoom', false);
    assert.equal(readInteraction(storage).smoothZoom, false); assert.equal(b.renderer.get('animZoom'), 0);
  } finally { ui.destroy(); bindingA.destroy(); bindingB.destroy(); }
});

test('quote change basis is an account preference that survives other interaction edits',()=>{
 const storage=memoryStorage();assert.equal(readInteraction(storage).changeBasis,'source');
 saveInteraction({...readInteraction(storage),changeBasis:'day'},storage);
 saveInteraction({...readInteraction(storage),zoomStep:15},storage);
 assert.equal(readInteraction(storage).changeBasis,'day');
 assert.equal(saveInteraction({...readInteraction(storage),changeBasis:'unknown'},storage).changeBasis,'source');
});

test('advanced back adjustment and its fixed date survive reload and animation edits',()=>{
 const storage=memoryStorage(),container=settingsContainer(),ui=mountInteractionSettings(container,{storage});
 try{
  assert.match(container.innerHTML,/<details><summary>高级复权设置/);
  container.querySelector('#back-adjustment').onchange({target:{checked:true}});
  container.querySelector('#adjustment-base-date').onchange({target:{value:'2020-01-01'}});
  saveInteraction({...readInteraction(storage),smoothZoom:false},storage);
  assert.equal(readInteraction(storage).priceAdjustment,'back');assert.equal(readInteraction(storage).adjustmentBaseDate,'2020-01-01');
  assert.equal(saveInteraction({...readInteraction(storage),adjustmentBaseDate:'2022-02-30'},storage).adjustmentBaseDate,'');
  container.querySelector('#back-adjustment').onchange({target:{checked:false}});assert.equal(readInteraction(storage).priceAdjustment,'split');
 }finally{ui.destroy();}
});
