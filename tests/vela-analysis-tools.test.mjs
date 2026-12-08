import test from 'node:test';
import assert from 'node:assert/strict';
import { createDrawing, drawingTypes, shapeContext, usableShapes } from '@luxalgo/vela/plugin';
import { deserializeDrawing } from '@luxalgo/vela';
import {
  registerAnalysisTools, ANALYSIS_TOOL_CATALOG, installAnalysisData,
  computeAnchoredVolume, computeFixedRangeTPO, profileValueArea,
  projectMeasuredMove, normalizeAnalysisBars, parseSessions, zonedBoundary,
  normalizeTradingViewSession, normalizeVolumeKind,
} from '../prototype/vela-analysis-tools.js';

const MIN = 60000, DAY = 86400000, START = Date.UTC(2026, 11, 4);
const bar = (time, low = 100, high = 100, volume = 10) => ({ time, open: low, low, high, close: high, ...(volume == null ? {} : { volume }) });
const rowsTotal = (result) => result.rows.reduce((sum, row) => sum + row.value, 0);
const sessionOptions = { session: '24x7', timeZone: 'UTC', periodMinutes: 30, barMs: MIN, priceStep: 1 };
const regularBars = Array.from({ length: 60 }, (_, i) => bar(START + i * MIN, 100, 101, 10));
const projector = (bars = regularBars, extra = {}) => ({
  width: 800, height: 500, barMs: MIN, barsKey: 'test-bars',
  xOf: (time) => (time - START) / MIN * 8 + 20,
  yOf: (price) => 400 - (price - 99) * 30,
  pxToPoint: (x, y) => ({ time: START + (x - 20) / 8 * MIN, price: 99 + (400 - y) / 30 }),
  paneIdAtY: () => 'price', paneRect: () => ({ top: 0, height: 500 }),
  barsInRange: (from, to) => bars.filter((item) => item.time >= from && item.time <= to),
  ...extra,
});
const shapes = (drawing, proj = projector()) => drawing.shapes(shapeContext(drawing.shapeData(proj), proj));
registerAnalysisTools();

test('three tools register idempotently and retain complete editable settings on restore', () => {
  const count = drawingTypes().length;
  registerAnalysisTools();
  assert.equal(drawingTypes().length, count);
  assert.deepEqual(ANALYSIS_TOOL_CATALOG.map((tool) => tool.type), ['projection', 'anchoredvp', 'fixedrangetpo']);
  for (const { type } of ANALYSIS_TOOL_CATALOG) {
    const d = createDrawing(type, { paneId: 'price', anchors: [{ time: START, price: 100 }, { time: START + 60 * MIN, price: 101 }, { time: START + 90 * MIN, price: 102 }].slice(0, type === 'anchoredvp' ? 1 : type === 'projection' ? 3 : 2), props: { session: '24x7', timeZone: 'UTC', rows: 20, priceStep: 0.5 } });
    const restored = deserializeDrawing(JSON.parse(JSON.stringify(d.serialize())));
    assert.deepEqual(restored.serialize().props, d.serialize().props);
    assert.deepEqual(restored.anchors, d.anchors);
    assert(restored.schema().fields.length > 0);
    const output = shapes(restored);
    assert(output.length > 0);
    assert.equal(usableShapes(type, output).length, output.length);
  }
});

test('volume allocation conserves actual volume across bins and flat candles', () => {
  const input = [bar(START, 100, 102, 100), bar(START + MIN, 101, 101, 25)];
  const result = computeAnchoredVolume(input, { priceStep: 1, barMs: MIN, volumeKind: 'tradeVolume' });
  assert.equal(result.totalVolume, 125);
  assert(Math.abs(rowsTotal(result) - 125) < 1e-9);
  assert.deepEqual(result.rows.map((row) => row.value), [50, 75]);
  assert.equal(result.estimated, true);
  assert.equal(result.method, 'uniform-ohlcv-range');
});

test('volume profile neither fabricates volume nor calls tick counts traded volume', () => {
  assert.match(computeAnchoredVolume([bar(START, 100, 101, null)], { barMs: MIN }).error, /成交量字段/);
  assert.match(computeAnchoredVolume([bar(START)], { volumeKind: 'none' }).error, /不提供成交量/);
  assert.match(computeAnchoredVolume([bar(START, 100, 101, 0)], {}).error, /成交量为零/);
  const ticks = computeAnchoredVolume([bar(START, 100, 101, 34)], { volumeKind: 'tickVolume', barMs: MIN });
  assert.equal(ticks.volumeKind, 'tickVolume');
  assert.equal(ticks.totalVolume, 34);
  assert.equal(normalizeVolumeKind('tick'), 'tickVolume');
  assert.equal(normalizeVolumeKind('real'), 'tradeVolume');
  assert.equal(normalizeVolumeKind(null), 'unknown');
  assert.equal(computeAnchoredVolume([bar(START)], { volumeKind: 'tick' }).volumeKind, 'tickVolume');
});

test('invalid bars are rejected, duplicates use the final revision without double counting', () => {
  const normalized = normalizeAnalysisBars([bar(START, 100, 101, 10), bar(START, 100, 101, 12), { ...bar(START + MIN), high: 99 }]);
  assert.equal(normalized.duplicates, 1);
  assert.equal(normalized.invalid, 1);
  assert.equal(normalized.bars.length, 1);
  assert.equal(computeAnchoredVolume(normalized.bars).totalVolume, 12);
});

test('volume filters requested history and reports missing leading history', () => {
  const input = [bar(START - MIN, 100, 101, 999), bar(START + 10 * MIN, 100, 101, 50), bar(START + 20 * MIN, 100, 101, 60)];
  const result = computeAnchoredVolume(input, { from: START, to: START + 20 * MIN, barMs: MIN });
  assert.equal(result.totalVolume, 50);
  assert.equal(result.startGapMs, 10 * MIN);
  assert.equal(result.rangeFrom, START + 10 * MIN);
});

test('impossible bin density is rejected rather than silently changing a user price step', () => {
  assert.match(computeAnchoredVolume([bar(START, 1, 1000)], { priceStep: 0.01 }).error, /价格格超过/);
});

test('value area expands contiguously around POC and reaches the target weight', () => {
  const result = profileValueArea([1, 5, 10, 4, 1].map((value) => ({ value })), 70);
  assert.equal(result.pocIndex, 2);
  assert.equal(result.lowIndex, 1);
  assert.equal(result.highIndex, 2);
  assert(result.covered >= result.total * 0.7);
});

test('TPO counts each time-price bin once, not once per candle', () => {
  const input = Array.from({ length: 60 }, (_, i) => bar(START + i * MIN));
  const result = computeFixedRangeTPO(input, { ...sessionOptions, from: START, to: START + 60 * MIN });
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].value, 2);
  assert.deepEqual(result.rows[0].periods.map((period) => period.letter), ['A', 'B']);
  assert.equal(result.coverage, 1);
  assert.equal(result.observedPeriods, 2);
});

test('TPO preserves missing blocks and gaps instead of compacting time or generating bars', () => {
  const result = computeFixedRangeTPO([bar(START), bar(START + 90 * MIN)], { ...sessionOptions, from: START, to: START + 120 * MIN });
  assert.equal(result.expectedPeriods, 4);
  assert.equal(result.observedPeriods, 2);
  assert.equal(result.missingPeriods, 2);
  assert.deepEqual(result.rows[0].periods.map((period) => period.letter), ['A', 'D']);
  assert.equal(result.coveredMs, 2 * MIN);
  assert.equal(result.uncoveredMs, 118 * MIN);
});

test('TPO requires a real session and timezone; unknown stocks are not presumed 24x7', () => {
  assert.match(computeFixedRangeTPO(regularBars, { from: START, to: START + 60 * MIN, barMs: MIN }).error, /真实交易时段/);
  assert.match(computeFixedRangeTPO(regularBars, { ...sessionOptions, timeZone: '', from: START, to: START + 60 * MIN }).error, /交易所时区/);
  assert.match(computeFixedRangeTPO(regularBars, { ...sessionOptions, timeZone: 'Not/AZone', from: START, to: START + 60 * MIN }).error, /时区无效/);
});

test('TPO rejects coarse data and excludes candles that straddle block boundaries', () => {
  const coarse = computeFixedRangeTPO([bar(START), bar(START + 60 * MIN)], { ...sessionOptions, barMs: 60 * MIN, from: START, to: START + 120 * MIN });
  assert.equal(coarse.coarse, true);
  assert.equal(coarse.rows, undefined);
  const crossed = computeFixedRangeTPO([bar(START + 29.5 * MIN), bar(START + 40 * MIN)], { ...sessionOptions, from: START, to: START + 60 * MIN });
  assert.equal(crossed.boundaryBars, 1);
  assert.equal(crossed.barCount, 1);
  assert.equal(crossed.observedPeriods, 1);
});

test('split exchange sessions exclude lunch and report true unfilled trading time', () => {
  const morning = Date.UTC(2026, 11, 4, 1, 30), afternoon = Date.UTC(2026, 11, 4, 5);
  const result = computeFixedRangeTPO([bar(morning), bar(morning + 150 * MIN), bar(afternoon)], { ...sessionOptions, from: morning, to: Date.UTC(2026, 11, 4, 7), session: '09:30-11:30,13:00-15:00', sessionDays: '1,2,3,4,5', timeZone: 'Asia/Shanghai' });
  assert.equal(result.expectedMs, 240 * MIN);
  assert.equal(result.outsideSession, 1);
  assert.equal(result.coveredMs, 2 * MIN);
});

test('overnight sessions use the session-start trading day', () => {
  const from = Date.UTC(2026, 11, 4, 21), to = Date.UTC(2026, 11, 5, 3);
  const result = computeFixedRangeTPO([bar(Date.UTC(2026, 11, 4, 23)), bar(Date.UTC(2026, 11, 5, 1))], { ...sessionOptions, from, to, session: '22:00-02:00', sessionDays: '5', timeZone: 'UTC' });
  assert.equal(result.expectedMs, 4 * 60 * MIN);
  assert.equal(result.barCount, 2);
});

test('DST creates 23/25-hour sessions and repeated wall-clock hours remain distinct blocks', () => {
  for (const [date, hours] of [[{ year: 2026, month: 3, day: 8 }, 23], [{ year: 2026, month: 11, day: 1 }, 25]]) {
    const from = zonedBoundary(date, 0, 'America/New_York'), to = zonedBoundary(date, 1440, 'America/New_York', true);
    assert.equal(to - from, hours * 60 * MIN);
    const input = Array.from({ length: hours * 2 }, (_, i) => bar(from + i * 30 * MIN));
    const result = computeFixedRangeTPO(input, { ...sessionOptions, from, to, barMs: 30 * MIN, timeZone: 'America/New_York' });
    assert.equal(result.observedPeriods, hours * 2);
    assert.equal(result.expectedPeriods, hours * 2);
    assert.equal(result.rows[0].value, hours * 2);
    assert.equal(result.coverage, 1);
  }
  assert.equal(zonedBoundary({ year: 2026, month: 3, day: 8 }, 150, 'America/New_York'), null, 'nonexistent 02:30 must not be invented');
});

test('overlapping and malformed sessions are rejected', () => {
  assert(parseSessions('09:30-12:00,11:00-16:00', '1').error);
  assert(parseSessions('00:00-02:00,22:00-03:00', '1').error);
  assert(parseSessions('25:00-26:00', '1').error);
  assert(parseSessions('09:30-16:00', '').error);
});

test('TradingView session normalization maps weekday numbering and conservatively rejects complex syntax', () => {
  assert.deepEqual(normalizeTradingViewSession('0930-1600:23456'), { session: '09:30-16:00', sessionDays: '1,2,3,4,5' });
  assert.deepEqual(normalizeTradingViewSession('0930-1130,1300-1500:23456'), { session: '09:30-11:30,13:00-15:00', sessionDays: '1,2,3,4,5' });
  assert.deepEqual(normalizeTradingViewSession('1700-1700:23456'), { session: '17:00-17:00', sessionDays: '0,1,2,3,4' });
  assert.deepEqual(normalizeTradingViewSession('0000-0000:23456'), { session: '00:00-00:00', sessionDays: '1,2,3,4,5' });
  assert.equal(normalizeTradingViewSession('24x7').session, '24x7');
  assert(normalizeTradingViewSession('0930-1600').warning);
  assert(normalizeTradingViewSession('1700F3-1600:23456').warning);
  assert(normalizeTradingViewSession('1700-0400,0930-1600:23456').warning);
});

test('source snapshots preserve tick-volume provenance and parse declared TradingView sessions', () => {
  const chart = fakeCharts()();
  const installed = installAnalysisData(chart, { source: () => ({ key: 'tv:X', volumeKind: 'tick', sessionFormat: 'tradingview', session: '0930-1600:23456', timeZone: 'America/New_York' }) });
  const props = chart.drawings.toolDefaults().fixedrangetpo.props;
  assert.equal(props.sourceVolumeKind, 'tickVolume');
  assert.equal(props.sourceVolumeKindRaw, 'tick');
  assert.equal(props.sourceSession, '09:30-16:00');
  assert.equal(props.sourceSessionDays, '1,2,3,4,5');
  installed.dispose();
});

test('linear and log projections implement declared assumptions without reading future bars', () => {
  const points = [{ time: 0, price: 100 }, { time: 10, price: 110 }, { time: 30, price: 120 }];
  assert.deepEqual(projectMeasuredMove(points, { priceRatio: 2, timeRatio: 3 }), { time: 60, price: 140, priceRatio: 2, timeRatio: 3 });
  const log = projectMeasuredMove(points, { scale: 'log', priceRatio: 1, timeRatio: 1 });
  assert(Math.abs(log.price - 132) < 1e-9);
  assert(projectMeasuredMove([{ time: 0, price: 0 }, ...points.slice(1)], { scale: 'log' }).error);
  const d = createDrawing('projection', { paneId: 'price', anchors: points });
  assert(shapes(d).some((shape) => shape.kind === 'text' && shape.text.includes('非真实未来行情')));
});

function fakeCharts() {
  // Tool defaults are intentionally shared, as in the vendor preference registry.
  let defaults = {};
  return () => ({ drawings: { toolDefaults: () => structuredClone(defaults), setToolDefaults: (value) => { defaults = structuredClone(value); } } });
}
function computeContext(drawing) { return { anchors: drawing.anchors, props: drawing.props, bars: projector().barsInRange, timeZone: 'UTC', change: { anchors: true, props: true, bars: 'reset' } }; }

test('per-card contexts remain isolated when drawing IDs and global tool defaults collide', async () => {
  const make = fakeCharts(), a = make(), b = make(), requests = [];
  const source = (key) => ({ key, label: key, timeframe: '1m', barMs: MIN, volumeKind: 'tradeVolume', timeZone: 'UTC', session: '24x7' });
  const loader = async (request) => { requests.push(request.sourceKey); return { bars: regularBars, barMs: MIN, timeframe: '1m', sourceKey: request.sourceKey }; };
  const ia = installAnalysisData(a, { source: () => source('A'), loadBars: loader });
  const da = createDrawing('anchoredvp', { id: 'dw-1', paneId: 'price', anchors: [{ time: START, price: 100 }], props: a.drawings.toolDefaults().anchoredvp.props });
  const ib = installAnalysisData(b, { source: () => source('B'), loadBars: loader });
  const db = createDrawing('anchoredvp', { id: 'dw-1', paneId: 'price', anchors: [{ time: START, price: 100 }], props: b.drawings.toolDefaults().anchoredvp.props });
  const [ra, rb] = await Promise.all([da.compute(computeContext(da)), db.compute(computeContext(db))]);
  assert.deepEqual(requests.sort(), ['A', 'B']);
  assert.equal(ra.provenance.source, 'A');
  assert.equal(rb.provenance.source, 'B');
  assert.notEqual(da.props._analysisScope, db.props._analysisScope);
  ia.prepare();
  assert.equal(a.drawings.toolDefaults().anchoredvp.props.sourceKey, 'A');
  ia.dispose(); ib.dispose();
});

test('restore rebinding is immutable and preserves intentional source identity', () => {
  const chart = fakeCharts()();
  const installed = installAnalysisData(chart, { source: () => ({ key: 'new-source', timeZone: 'UTC', session: '24x7' }) });
  const original = { drawings: [{ type: 'anchoredvp', anchors: [{ time: START, price: 100 }], props: { sourceKey: 'old-source', rows: 50, _analysisScope: 'old-scope' } }] };
  const rebound = installed.rebindDocument(original);
  assert.equal(original.drawings[0].props._analysisScope, 'old-scope');
  assert.equal(rebound.drawings[0].props._analysisScope, installed.scopeKey);
  assert.equal(rebound.drawings[0].props.sourceKey, 'old-source');
  const d = createDrawing('anchoredvp', { paneId: 'price', ...rebound.drawings[0] });
  assert(shapes(d).some((shape) => shape.kind === 'text' && shape.text.includes('来源与当前图表不同')));
  installed.dispose();
});

test('external loader must declare real granularity and must not substitute another symbol', async () => {
  for (const response of [{ bars: regularBars }, { bars: regularBars, barMs: MIN, sourceKey: 'WRONG' }]) {
    const chart = fakeCharts()(), installed = installAnalysisData(chart, { source: () => ({ key: 'A', barMs: MIN }), loadBars: async () => response });
    const d = createDrawing('anchoredvp', { paneId: 'price', anchors: [{ time: START, price: 100 }], props: chart.drawings.toolDefaults().anchoredvp.props });
    const result = await d.compute(computeContext(d));
    assert.equal(result.mode, 'projector');
    assert(result.externalError);
    installed.dispose();
  }
});

test('official lower-timeframe gateway is used without global source lookup', () => {
  const d = createDrawing('anchoredvp', { id: 'dw-1', paneId: 'price', anchors: [{ time: START, price: 100 }], props: { resolution: '1m' } });
  let requested;
  const p = projector([bar(START, 100, 101, 999)], { barMs: 60 * MIN, seriesInRange: (...args) => { requested = args; return { state: 'ready', timeframe: '1', barMs: MIN, bars: regularBars }; } });
  const output = shapes(d, p);
  assert.equal(requested[0], '1');
  assert(output.some((shape) => shape.kind === 'text' && shape.text.includes('60根')));
  assert(output.some((shape) => shape.kind === 'rows'));
});

test('coarse gateway fallback visibly refuses fine TPO instead of fabricating detail', () => {
  const input = [bar(START), bar(START + 60 * MIN)];
  const d = createDrawing('fixedrangetpo', { paneId: 'price', anchors: [{ time: START, price: 100 }, { time: START + 120 * MIN, price: 100 }], props: { session: '24x7', timeZone: 'UTC', periodMinutes: 30 } });
  const output = shapes(d, projector(input, { barMs: 60 * MIN, seriesInRange: () => ({ state: 'unavailable', reason: 'no-source' }) }));
  assert(output.some((shape) => shape.kind === 'text' && shape.text.includes('粗于TPO时段')));
  assert(!output.some((shape) => shape.kind === 'rows'));
});

test('incomplete and coincident placements do not produce invalid shapes', () => {
  for (const { type } of ANALYSIS_TOOL_CATALOG) {
    const d = createDrawing(type, { paneId: 'price' });
    for (let n = 0; n <= d.anchorSchema().min; n += 1) {
      d.anchors = Array.from({ length: n }, () => ({ time: START, price: 100 }));
      const output = shapes(d);
      assert.equal(usableShapes(type, output).length, output.length);
    }
  }
});
