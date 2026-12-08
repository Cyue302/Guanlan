import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDrawing, drawingTypes, shapeContext, usableShapes,
} from '@luxalgo/vela/plugin';
import { deserializeDrawing } from '@luxalgo/vela';
import {
  registerExtraDrawingTools, EXTRA_TOOL_CATALOG,
  evaluateForecast, snapshotBars, makeGhostBars,
} from '../prototype/vela-extra-tools.js';

const START = Date.UTC(2026, 11, 4), HOUR = 3600000;
const bars = Array.from({ length: 24 }, (_, i) => ({ time: START + i * HOUR, open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i, volume: 1000 + i }));
const proj = {
  width: 900, height: 500, barMs: HOUR,
  xOf: (time) => 50 + (time - START) / HOUR * 24,
  yOf: (price) => 350 - (price - 100) * 7,
  pxToPoint: (x, y) => ({ time: START + (x - 50) / 24 * HOUR, price: 100 + (350 - y) / 7 }),
  paneIdAtY: () => 'price', paneRect: () => ({ top: 0, height: 500 }),
  barsBetween: (a, b) => Math.round((b - a) / HOUR),
  barsInRange: (a, b) => bars.filter((bar) => bar.time >= a && bar.time <= b),
};
const values = [100, 109, 102, 115, 108, 120, 112];
const anchorsFor = (count) => Array.from({ length: count }, (_, i) => ({ time: START + i * HOUR * 2, price: values[i % values.length] }));
const shapeList = (drawing) => drawing.shapes(shapeContext(drawing.shapeData(proj), proj, { view: { selected: true }, price: (n) => n.toFixed(2) }));
const numbersAreFinite = (value) => typeof value === 'number'
  ? Number.isFinite(value)
  : value && typeof value === 'object' ? Object.values(value).every(numbersAreFinite) : true;
registerExtraDrawingTools();

test('registration is complete, unique, idempotent,', () => {
  const before = drawingTypes().length;
  registerExtraDrawingTools();
  assert.equal(drawingTypes().length, before);
  assert.equal(EXTRA_TOOL_CATALOG.length, 21);
  assert.equal(new Set(EXTRA_TOOL_CATALOG.map((tool) => tool.type)).size, 21);
  const registered = new Set(drawingTypes().map((tool) => tool.type));
  for (const tool of EXTRA_TOOL_CATALOG) assert(registered.has(tool.type), tool.type);
});

for (const { type } of EXTRA_TOOL_CATALOG) {
  test(`${type}: create, place, serialize, restore, and produce finite geometry`, () => {
    const drawing = createDrawing(type, { paneId: 'price' });
    assert(drawing);
    const minimum = drawing.anchorSchema().min;
    const points = anchorsFor(minimum);
    drawing.anchors = points;
    if (type === 'barspattern') drawing.applyProps({ sourceBars: snapshotBars(bars.slice(0, 5)), mirrored: false });
    drawing.onPlaced(proj);
    const original = drawing.serialize();
    const restored = deserializeDrawing(JSON.parse(JSON.stringify(original)));
    assert(restored);
    assert.equal(restored.type, type);
    assert.deepEqual(restored.serialize().anchors, original.anchors);
    assert.deepEqual(restored.serialize().props, original.props);
    const bounds = restored.bounds(proj);
    assert(bounds && [bounds.x, bounds.y, bounds.w, bounds.h].every(Number.isFinite), type);
    if (typeof restored.shapes === 'function') {
      const shapes = shapeList(restored);
      assert(shapes.length > 0, type);
      assert.equal(usableShapes(type, shapes).length, shapes.length, `${type} emitted an invalid shape`);
      assert(numbersAreFinite(shapes), `${type} emitted a non-finite number`);
    }
  });
}

test('every custom shape tolerates placement previews and coincident anchors', () => {
  for (const { type } of EXTRA_TOOL_CATALOG) {
    const drawing = createDrawing(type, { paneId: 'price' });
    if (typeof drawing.shapes !== 'function') continue;
    for (let count = 0; count <= drawing.anchorSchema().min; count += 1) {
      drawing.anchors = Array.from({ length: count }, () => ({ time: START, price: 100 }));
      const shapes = shapeList(drawing);
      assert.equal(usableShapes(type, shapes).length, shapes.length, `${type}, ${count} coincident points`);
    }
  }
});

test('Elliott definitions include an origin and all requested waves', () => {
  for (const [type, labels] of [
    ['elliotttriangle', ['0', 'A', 'B', 'C', 'D', 'E']],
    ['elliottdoublecombo', ['0', 'W', 'X', 'Y']],
    ['elliotttriplecombo', ['0', 'W', 'X', 'Y', 'X', 'Z']],
  ]) {
    const d = createDrawing(type, { paneId: 'price', anchors: anchorsFor(labels.length) });
    assert.deepEqual(shapeList(d).filter((shape) => shape.kind === 'text').map((shape) => shape.text), labels);
  }
});

test('double curve connects endpoints with two independently editable control points', () => {
  const d = createDrawing('doublecurve', { paneId: 'price', anchors: anchorsFor(4) });
  const curve = shapeList(d).find((shape) => shape.kind === 'curve');
  assert.equal(curve.d[1][0], 'C');
  assert.deepEqual(curve.d[0].slice(1), [proj.xOf(d.anchors[0].time), proj.yOf(d.anchors[0].price)]);
  assert.deepEqual(curve.d[1].slice(-2), [proj.xOf(d.anchors[1].time), proj.yOf(d.anchors[1].price)]);
  const before = JSON.stringify(curve);
  d.anchors[2].price += 10;
  assert.notEqual(JSON.stringify(shapeList(d).find((shape) => shape.kind === 'curve')), before);
});

test('fixed square preserves a square on placement and endpoint resize, then saves data anchors', () => {
  const d = createDrawing('gannsquarefixed', { paneId: 'price', anchors: anchorsFor(2) });
  const equalSides = () => {
    const [a, b] = d.anchors;
    assert(Math.abs(Math.abs(proj.xOf(b.time) - proj.xOf(a.time)) - Math.abs(proj.yOf(b.price) - proj.yOf(a.price))) < 0.001);
  };
  d.onPlaced(proj); equalSides();
  assert(d.dragHandlePx(1, 220, 170, proj)); equalSides();
  const restored = deserializeDrawing(d.serialize());
  assert.deepEqual(restored.anchors, d.anchors);
});

test('long and short native position extensions have opposite stop/target geometry', () => {
  for (const [type, direction] of [['long-position', 1], ['short-position', -1]]) {
    const d = createDrawing(type, { paneId: 'price', anchors: anchorsFor(2) });
    d.onPlaced(proj);
    const [entry, stop, target] = d.anchors;
    assert((target.price - entry.price) * direction > 0);
    assert((stop.price - entry.price) * direction < 0);
    const restored = deserializeDrawing(d.serialize());
    assert.equal(restored.direction, direction > 0 ? 'long' : 'short');
    assert(restored.rr() > 0);
  }
});

test('range handles constrain only the intended axis during placement and edits', () => {
  for (const [type, fixed] of [['daterange', 'price'], ['pricerange', 'time']]) {
    const d = createDrawing(type, { paneId: 'price', anchors: anchorsFor(1) });
    const placed = d.placeAnchor(1, anchorsFor(2)[1], proj, false);
    assert.equal(placed[fixed], d.anchors[0][fixed]);
    d.anchors.push(placed);
    d.anchors[0][fixed] += 3;
    d.constrainHandleDrag(0);
    assert.equal(d.anchors[1][fixed], d.anchors[0][fixed]);
  }
});

test('bars pattern captures a copy at placement and preserves it in its document', () => {
  const d = createDrawing('barspattern', { paneId: 'price', anchors: [{ time: START, price: 100 }] });
  const end = { time: START + 4 * HOUR, price: 104 };
  d.placeAnchor(1, end, proj, true);
  assert.equal(d.props.sourceBars.length, 0, 'preview must not capture data');
  d.placeAnchor(1, end, proj, false);
  d.anchors.push(end);
  assert.equal(d.props.sourceBars.length, 5);
  const recorded = d.props.sourceBars[0].close;
  const external = bars[0].close;
  bars[0].close = 999;
  assert.equal(d.props.sourceBars[0].close, recorded);
  bars[0].close = external;
  assert.deepEqual(deserializeDrawing(d.serialize()).props.sourceBars, d.props.sourceBars);
  assert.equal(shapeList(d).filter((shape) => shape.kind === 'rect').length, 5);
});

test('forecast is based on known bars in the forecast interval, with an explicit deadline', () => {
  const anchors = [{ time: 10, price: 100 }, { time: 30, price: 110 }];
  assert.equal(evaluateForecast(anchors, [{ time: 9, high: 999, low: 0 }]), 'pending');
  assert.equal(evaluateForecast(anchors, [{ time: 20, high: 105, low: 99 }]), 'pending');
  assert.equal(evaluateForecast(anchors, [{ time: 20, high: 111, low: 99 }]), 'reached');
  assert.equal(evaluateForecast(anchors, [{ time: 20, high: 105, low: 99 }, { time: 30, high: 109, low: 99 }]), 'expired');
  assert.equal(evaluateForecast(anchors, [{ time: 31, high: 999, low: 0 }]), 'expired');
  assert.equal(evaluateForecast(anchors, [{ time: 25, high: 999, low: 0 }, { time: 30, high: 105, low: 99 }], 10), 'expired', 'a candle crossing the deadline cannot prove a timely target touch');
  assert.equal(evaluateForecast(anchors, [{ time: 20, high: 111, low: 99 }], 10), 'reached', 'a complete candle ending at the deadline can prove a touch');
  assert.equal(evaluateForecast([{ time: 30, price: 100 }, { time: 10, price: 110 }], []), 'invalid');
});

test('ghost feed is deterministic, bounded, visibly synthetic, and preserves OHLC invariants', () => {
  const anchors = anchorsFor(3), generated = makeGhostBars(anchors, 24, 2, 0.35, 17);
  assert.deepEqual(generated, makeGhostBars(anchors, 24, 2, 0.35, 17));
  assert.equal(generated.length, 24);
  assert.equal(generated.at(-1).time, anchors.at(-1).time);
  assert(Math.abs(generated.at(-1).close - anchors.at(-1).price) < 1e-10);
  for (const bar of generated) {
    assert(bar.high >= Math.max(bar.open, bar.close));
    assert(bar.low <= Math.min(bar.open, bar.close));
  }
  assert.equal(makeGhostBars(anchors, 100000, 2).length, 160);
  const d = createDrawing('ghostfeed', { paneId: 'price', anchors });
  assert(shapeList(d).some((shape) => shape.kind === 'text' && shape.text.includes('非真实行情')));
});

test('exported catalog entries cannot be mutated through a frozen array', () => {
  for (const catalog of [EXTRA_TOOL_CATALOG]) {
    assert(Object.isFrozen(catalog));
    for (const entry of catalog) assert(Object.isFrozen(entry));
    const original = catalog[0].type;
    assert.throws(() => { catalog[0].type = 'changed'; }, TypeError);
    assert.equal(catalog[0].type, original);
  }
});

test('unavailable projections produce no malformed geometry or relabeled anchors', () => {
  for (const { type, implementation } of EXTRA_TOOL_CATALOG) {
    if (implementation !== 'independent-plugin') continue;
    const drawing = createDrawing(type, { paneId: 'price' });
    drawing.anchors = anchorsFor(drawing.anchorSchema().min);
    for (const yOf of [() => null, price => price === drawing.anchors[0].price ? null : proj.yOf(price)]) {
      const unavailable = { ...proj, yOf };
      assert.deepEqual(drawing.shapes(shapeContext(drawing.shapeData(unavailable), unavailable)), [], type);
    }
    const unavailableX = { ...proj, xOf: () => NaN };
    assert.deepEqual(drawing.shapes(shapeContext(drawing.shapeData(unavailableX), unavailableX)), [], type);
  }
});

test('synthetic candle OHLC outside a log scale is skipped without NaN geometry', () => {
  const drawing = createDrawing('barspattern', { paneId: 'price', anchors: [{ time: START, price: 1 }, { time: START + HOUR, price: 1 }] });
  drawing.applyProps({ sourceBars: [
    { time: START, open: 1, high: 2, low: -1, close: 1 },
    { time: START + HOUR, open: 1, high: 3, low: 0.5, close: 2 },
  ] });
  const logarithmic = { ...proj, yOf: price => price > 0 ? 100 - Math.log(price) * 20 : null };
  const shapes = drawing.shapes(shapeContext(drawing.shapeData(logarithmic), logarithmic));
  assert.equal(shapes.filter(shape => shape.kind === 'rect').length, 1);
  assert(numbersAreFinite(shapes));
  assert.equal(usableShapes(drawing.type, shapes).length, shapes.length);
});

test('fixed square does not save invalid points when projection is unavailable', () => {
  const drawing = createDrawing('gannsquarefixed', { paneId: 'price', anchors: anchorsFor(2) });
  const before = structuredClone(drawing.anchors);
  assert.equal(drawing.dragHandlePx(1, 220, 170, { ...proj, xOf: () => NaN }), false);
  assert.equal(drawing.dragHandlePx(1, 220, 170, { ...proj, pxToPoint: () => ({ time: NaN, price: 1 }) }), false);
  assert.deepEqual(drawing.anchors, before);
});

test('forecast rejects invalid anchors and ignores corrupt candle extrema', () => {
  const anchors = [{ time: 10, price: 100 }, { time: 30, price: 110 }];
  assert.equal(evaluateForecast([{ time: 10, price: 100 }, { time: 30, price: NaN }], [{ time: 40, high: 120, low: 100 }]), 'invalid');
  assert.equal(evaluateForecast(anchors, [null, { time: 20, high: Infinity, low: 99 }, { time: 30, high: 100, low: 200 }], 10), 'pending');
  assert.equal(evaluateForecast(anchors, [{ time: 20, high: 111, low: 99 }], 10), 'reached');
  assert.equal(evaluateForecast([{ time: 10, price: 100 }, { time: 30, price: 90 }], [{ time: 20, high: 101, low: 89 }], 10), 'reached');
});

test('ghost interpolation requires increasing time and stays on the chosen path without noise', () => {
  assert.deepEqual(makeGhostBars([{ time: 10, price: 100 }, { time: 10, price: 120 }]), []);
  assert.deepEqual(makeGhostBars([{ time: 20, price: 100 }, { time: 10, price: 120 }]), []);
  const anchors = [{ time: 10, price: 100 }, { time: 30, price: 120 }, { time: 100, price: 80 }];
  const candles = makeGhostBars(anchors, 7, 1, 0);
  candles.forEach((bar, i) => {
    assert(bar.time > (i ? candles[i - 1].time : anchors[0].time));
    const [a, b] = bar.time <= 30 ? anchors.slice(0, 2) : anchors.slice(1);
    const expected = a.price + (b.price - a.price) * (bar.time - a.time) / (b.time - a.time);
    assert(Math.abs(bar.close - expected) < 1e-10);
  });
  assert.equal(candles.at(-1).time, 100);
  assert.equal(candles.at(-1).close, 80);
  const drawing = createDrawing('ghostfeed', { paneId: 'price', anchors: [{ time: START, price: 100 }, { time: START, price: 120 }] });
  const shapes = shapeList(drawing);
  assert.equal(shapes.filter(shape => shape.kind === 'rect').length, 0);
  assert(shapes.some(shape => shape.kind === 'text' && shape.text.includes('时间须逐点递增')));
});
