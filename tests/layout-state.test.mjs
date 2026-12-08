import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutNormalizeState } from '../prototype/layout.js';

test('missing and malformed state produce independent workspace defaults', () => {
  for (const source of [undefined, null, [], 'invalid', { layouts: [] }]) {
    const state = layoutNormalizeState(source);
    assert.equal(state.version, 1);
    assert.equal(state.layouts.global.panels.ai, true);
    assert.equal(state.layouts.compare.sizes.sidebar, 307);
    state.layouts.global.panels.ai = false;
    state.layouts.global.grids['4'].x = 0.3;
    assert.equal(state.layouts.compare.panels.ai, true);
    assert.equal(state.layouts.compare.grids['4'].x, 0.5);
    assert.equal(layoutNormalizeState().layouts.global.panels.ai, true);
  }
});

test('known panel visibility and grid ratios survive without changing the source', () => {
  const source = { layouts: { global: { panels: { watchlist: false, ai: true }, sizes: { sidebar: 420 }, grids: { 4: { x: 0.3, y: 0.65 } } }, compare: { panels: { ai: false }, sizes: { bottom: 220 } } } };
  const before = JSON.stringify(source);
  const state = layoutNormalizeState(source);
  assert.equal(state.layouts.global.panels.watchlist, false);
  assert.equal(state.layouts.global.panels.ai, true);
  assert.equal(state.layouts.compare.panels.ai, false);
  assert.equal(state.layouts.global.sizes.sidebar, 420);
  assert.deepEqual(state.layouts.global.grids['4'], { x: 0.3, y: 0.65 });
  assert.equal(state.layouts.compare.sizes.bottom, 220);
  state.layouts.global.grids['4'].x = 0.8;
  assert.equal(JSON.stringify(source), before);
});

test('out of bounds values are clamped and nonnumeric values cannot enter CSS', () => {
  const state = layoutNormalizeState({ layouts: { global: { panels: { ai: 'false', bottom: null, unknown: true }, sizes: { navigation: -100, sidebar: 1e6, bottom: Infinity, watchlistRatio: NaN }, grids: { 4: { x: -2, y: 20 }, 2: { x: 'calc(100vw)', y: null } } } } });
  assert.equal(state.layouts.global.panels.ai, true);
  assert.equal(state.layouts.global.panels.bottom, true);
  assert.equal(Object.hasOwn(state.layouts.global.panels, 'unknown'), false);
  assert.deepEqual(state.layouts.global.sizes, { navigation: 48, sidebar: 560, bottom: 147, watchlistRatio: 0.43 });
  assert.deepEqual(state.layouts.global.grids['4'], { x: 0.1, y: 0.9 });
  assert.deepEqual(state.layouts.global.grids['2'], { x: 0.5, y: 0.5 });
});

test('state round trip preserves both workspaces and strips unknown properties', () => {
  const state = layoutNormalizeState();
  state.layouts.global.panels.navigation = false;
  state.layouts.global.panels.watchlist = false;
  state.layouts.global.panels.ai = false;
  state.layouts.compare.sizes.watchlistRatio = 0.61;
  state.layouts.compare.grids['2'].x = 0.72;
  state.extra = { unsafe: true };
  const restored = layoutNormalizeState(JSON.parse(JSON.stringify(state)));
  assert.equal(restored.layouts.global.panels.watchlist, false);
  assert.equal(restored.layouts.global.panels.ai, false);
  assert.equal(restored.layouts.compare.sizes.watchlistRatio, 0.61);
  assert.equal(restored.layouts.compare.grids['2'].x, 0.72);
  assert.equal(Object.hasOwn(restored, 'extra'), false);
  assert.equal(Object.hasOwn(restored.layouts.global.panels, 'chart'), false);
});
