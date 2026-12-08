/**
 * Independent drawing extensions for @luxalgo/vela 0.11.0.
 * Uses its public plugin API and native class behavior; no DMCharts code is copied.
 * Geometry choices and remaining differences are documented in docs/dmcharts-drawing-study.md.
 * Vela itself remains subject to its Apache-2.0 LICENSE and NOTICE.
 */
import {
  defineDrawing, getDrawingType, registerDrawingType,
  LINE_FIELDS, FILL_FIELDS,
} from '@luxalgo/vela/plugin';

const EPS = 1e-8;
const DEFAULT_COLOR = '#5b8ff9';
const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 18 8 6 14 15 21 4"/><circle cx="3" cy="18" r="1.5"/><circle cx="21" cy="4" r="1.5"/></svg>';
const basicStyle = { lineColor: DEFAULT_COLOR, lineWidth: 2, lineStyle: 'solid', fillColor: '#5b8ff9', fillOpacity: 0.12 };
const line = (from, to, extra = {}) => ({ kind: 'line', from, to, ...extra });
const path = (points, extra = {}) => ({ kind: 'path', points, ...extra });
const text = (at, value, extra = {}) => ({ kind: 'text', at, text: globalThis.guanlanTranslate?.(String(value)) ?? String(value), size: 12, align: 'center', baseline: 'middle', halo: true, ...extra });
const midpoint = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const numberField = (key, label, min, max, step = 1) => ({ path: `props.${key}`, label, kind: 'number', min, max, step });
const boolField = (key, label) => ({ path: `props.${key}`, label, kind: 'boolean' });
const clamp = (v, min, max) => Math.min(max, Math.max(min, Number(v) || 0));
const pointMarker = (at) => ({ kind: 'marker', at, shape: 'circle', size: 5 });
const finitePoint = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const finiteAnchor = (anchor) => anchor && Number.isFinite(anchor.time) && Number.isFinite(anchor.price);
const pointsOf = (ctx) => (Array.isArray(ctx.points) ? ctx.points : []).filter(finitePoint);
const nativeSettings = [...LINE_FIELDS, ...FILL_FIELDS];

function labelsOnPath(ctx, labels, extra = []) {
  const p = pointsOf(ctx);
  if (!p.length) return [];
  const out = p.length > 1 ? [path(p)] : [pointMarker(p[0])];
  if (ctx.props.showLabels !== false) {
    p.forEach((at, i) => {
      const previous = p[i - 1] ?? p[i + 1];
      const above = !previous || at[1] <= previous[1];
      out.push(text([at[0], at[1] + (above ? -14 : 14)], labels[i] ?? String(i)));
    });
  }
  return [...out, ...extra];
}

function pattern(type, label, labels, moreShapes) {
  return {
    type, label, group: 'patterns', icon: ICON, anchors: labels.length,
    placementHint: `依次放置 ${labels.length} 个转折点：${labels.join(' → ')}`,
    style: basicStyle, props: { showLabels: true },
    settings: [...nativeSettings, boolField('showLabels', '显示波浪标签')],
    shapes: (ctx) => labelsOnPath(ctx, labels, moreShapes?.(ctx) ?? []),
  };
}

function extensionRatio(a, b, c) {
  const denominator = Math.abs(b - a);
  return denominator > EPS ? Math.abs(c - b) / denominator : null;
}

const definitions = [
  pattern('elliotttriangle', '艾略特三角浪 ABCDE', ['0', 'A', 'B', 'C', 'D', 'E']),
  pattern('elliottdoublecombo', '艾略特双重组合浪 WXY', ['0', 'W', 'X', 'Y']),
  pattern('elliotttriplecombo', '艾略特三重组合浪 WXYXZ', ['0', 'W', 'X', 'Y', 'X', 'Z']),
  pattern('threedrives', '三驱动形态', ['X', 'A', '1', 'B', '2', 'C', '3'], (ctx) => {
    const out = [];
    // Seven editable coordinates: two context points, then drive / retracement pivots.
    // Ratios describe the chosen points; they do not certify a trade or predict reversal.
    for (const i of [2, 4]) {
      if (!ctx.anchors[i + 2] || !ctx.points[i + 2]) continue;
      const ratio = extensionRatio(ctx.anchors[i].price, ctx.anchors[i + 1].price, ctx.anchors[i + 2].price);
      if (ratio != null) out.push(text(midpoint(ctx.points[i + 1], ctx.points[i + 2]), `${ratio.toFixed(3)}×`, { plate: true, size: 10 }));
    }
    return out;
  }),
  pattern('trianglepattern', '三角形态', ['A', 'B', 'C', 'D'], (ctx) => {
    const p = pointsOf(ctx);
    if (p.length < 4) return [];
    return [
      path([p[0], p[1], p[3], p[2]], { closed: true, fill: true, stroke: null, opacity: 0.35 }),
      line(p[0], p[2], { extend: 'right', stroke: { dash: 'dashed', width: 1 } }),
      line(p[1], p[3], { extend: 'right', stroke: { dash: 'dashed', width: 1 } }),
    ];
  }),
  {
    type: 'pitchfan', label: '分叉扇形', group: 'pitchforks', icon: ICON,
    anchors: [{ role: '原点' }, { role: '边界一' }, { role: '边界二' }],
    placementHint: '选择扇形原点，再选择两条外侧射线的参考点',
    style: basicStyle,
    props: { levels: [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1].map((ratio) => ({ ratio, enabled: true, color: DEFAULT_COLOR })) },
    levels: true,
    shapes(ctx) {
      const p = pointsOf(ctx);
      if (p.length < 2) return p.length ? [pointMarker(p[0])] : [];
      if (p.length < 3) return [line(p[0], p[1], { extend: 'right' })];
      return ctx.props.levels.filter((level) => level.enabled && Number.isFinite(level.ratio)).flatMap((level) => {
        const r = level.ratio;
        const end = [p[1][0] + r * (p[2][0] - p[1][0]), p[1][1] + r * (p[2][1] - p[1][1])];
        return [line(p[0], end, { extend: end[0] >= p[0][0] ? 'right' : 'left', stroke: level.color }), text(end, r.toFixed(3), { size: 10, plate: true })];
      });
    },
  },
  {
    type: 'doublecurve', label: '双曲线', group: 'shapes', icon: ICON,
    anchors: [{ role: '起点' }, { role: '终点' }, { role: '起点控制柄' }, { role: '终点控制柄' }],
    placementHint: '先放置起点和终点，再放置两个贝塞尔控制柄', style: basicStyle,
    shapes(ctx) {
      const p = pointsOf(ctx);
      if (p.length < 2) return p.length ? [pointMarker(p[0])] : [];
      if (p.length < 3) return [line(p[0], p[1])];
      const d = p.length < 4
        ? [['M', ...p[0]], ['Q', ...p[2], ...p[1]]]
        : [['M', ...p[0]], ['C', ...p[2], ...p[3], ...p[1]]];
      const out = [{ kind: 'curve', d }];
      if (ctx.view.selected || ctx.view.placing) {
        out.push(line(p[0], p[2], { stroke: { dash: 'dotted', width: 1 }, hit: false }));
        if (p[3]) out.push(line(p[1], p[3], { stroke: { dash: 'dotted', width: 1 }, hit: false }));
      }
      return out;
    },
  },
  {
    type: 'arrowmarker', label: '箭头指示标记', group: 'shapes', icon: ICON,
    anchors: 2, angleSnap: true, style: basicStyle, props: { width: 8, headSize: 22 },
    settings: [...nativeSettings, numberField('width', '箭杆宽度', 2, 40), numberField('headSize', '箭头大小', 8, 80)],
    shapes(ctx) {
      const [a, b] = pointsOf(ctx);
      if (!a) return [];
      if (!b) return [pointMarker(a)];
      const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
      if (length < 1) return [pointMarker(a)];
      const ux = dx / length, uy = dy / length, nx = -uy, ny = ux;
      const half = clamp(ctx.props.width, 2, 40) / 2, head = Math.min(length * 0.65, clamp(ctx.props.headSize, 8, 80));
      const neck = [b[0] - ux * head, b[1] - uy * head];
      const offset = (p, v) => [p[0] + nx * v, p[1] + ny * v];
      return [path([offset(a, half), offset(neck, half), offset(neck, head / 2), b, offset(neck, -head / 2), offset(neck, -half), offset(a, -half)], { closed: true, fill: ctx.style.lineColor })];
    },
  },
];

function cycleXs(ctx) {
  const [a, b] = pointsOf(ctx);
  if (!a || !b) return [];
  const period = Math.abs(b[0] - a[0]);
  if (period < 2) return [];
  const first = Math.ceil(-a[0] / period), last = Math.floor((ctx.width - a[0]) / period);
  const count = Math.min(300, last - first + 1);
  return Array.from({ length: Math.max(0, count) }, (_, i) => a[0] + (first + i) * period);
}

definitions.push(
  {
    type: 'cycliclines', label: '周期线', group: 'measure', icon: ICON, anchors: 2, timeExtent: 'all',
    placementHint: '放置两个时间点，间距定义一个周期', style: basicStyle,
    shapes(ctx) {
      const p = pointsOf(ctx);
      if (p.length < 2) return p.length ? [line([p[0][0], 0], [p[0][0], ctx.height])] : [];
      return cycleXs(ctx).map((x) => line([x, 0], [x, ctx.height]));
    },
  },
  {
    type: 'timecycles', label: '时间周期', group: 'measure', icon: ICON, anchors: 2, timeExtent: 'all',
    placementHint: '两次点击确定一个周期的宽度与基线', style: basicStyle, props: { heightRatio: 0.5 },
    settings: [...LINE_FIELDS, numberField('heightRatio', '高度 / 周期宽度', 0.05, 2, 0.05)],
    shapes(ctx) {
      const [a, b] = pointsOf(ctx);
      if (!a || !b) return a ? [pointMarker(a)] : [];
      const period = Math.abs(b[0] - a[0]);
      if (period < 2) return [pointMarker(a)];
      return cycleXs(ctx).map((x) => ({ kind: 'ellipse', center: [x + period / 2, a[1]], rx: period / 2, ry: period * clamp(ctx.props.heightRatio, 0.05, 2), from: Math.PI, to: 2 * Math.PI }));
    },
  },
  {
    type: 'sineline', label: '正弦线', group: 'measure', icon: ICON, anchors: 3, timeExtent: 'all',
    placementHint: '依次选择基线起点、一个完整周期终点、振幅', style: basicStyle,
    shapes(ctx) {
      const [a, b, c] = pointsOf(ctx);
      if (!a || !b) return a ? [pointMarker(a)] : [];
      if (!c) return [line(a, b)];
      const period = Math.abs(b[0] - a[0]);
      if (period < 2) return [pointMarker(a)];
      const amplitude = a[1] - c[1], samples = Math.min(1800, Math.max(32, Math.ceil(ctx.width / Math.max(1, period / 24))));
      return [path(Array.from({ length: samples + 1 }, (_, i) => {
        const x = i * ctx.width / samples;
        return [x, a[1] - amplitude * Math.sin(2 * Math.PI * (x - a[0]) / period)];
      }))];
    },
  },
);

function durationLabel(ms) {
  const minutes = Math.abs(ms) / 60000;
  if (minutes >= 1440) return `${(minutes / 1440).toFixed(1)} 天`;
  if (minutes >= 60) return `${(minutes / 60).toFixed(1)} 小时`;
  return `${minutes.toFixed(1)} 分钟`;
}

definitions.push(
  {
    type: 'daterange', label: '日期区间', group: 'measure', icon: ICON,
    anchors: [{ role: '起点', free: 'both' }, { role: '终点', free: 'x' }], style: basicStyle,
    shapes(ctx) {
      const [a, b] = pointsOf(ctx);
      if (!a || !b) return a ? [pointMarker(a)] : [];
      const end = [b[0], a[1]], mid = midpoint(a, end);
      const bars = ctx.proj.barsBetween?.(ctx.anchors[0].time, ctx.anchors[1].time);
      const label = `${durationLabel(ctx.anchors[1].time - ctx.anchors[0].time)}${Number.isFinite(bars) ? ` · ${Math.abs(bars)} 根` : ''}`;
      return [line(a, end, { arrows: 'both' }), line([a[0], a[1] - 8], [a[0], a[1] + 8]), line([end[0], end[1] - 8], [end[0], end[1] + 8]), text([mid[0], mid[1] - 15], label, { plate: true })];
    },
    constrain(_index, anchors) { if (anchors[1]) anchors[1].price = anchors[0].price; },
    place(step) { if (step.index === 1) return { time: step.point.time, price: step.anchors[0].price }; },
  },
  {
    type: 'pricerange', label: '价格区间', group: 'measure', icon: ICON,
    anchors: [{ role: '起点', free: 'both' }, { role: '终点', free: 'y' }], style: basicStyle,
    shapes(ctx) {
      const [a, b] = pointsOf(ctx);
      if (!a || !b) return a ? [pointMarker(a)] : [];
      const end = [a[0], b[1]], delta = ctx.anchors[1].price - ctx.anchors[0].price;
      const pct = Math.abs(ctx.anchors[0].price) > EPS ? ` (${(delta / Math.abs(ctx.anchors[0].price) * 100).toFixed(2)}%)` : '';
      return [line(a, end, { arrows: 'both' }), line([a[0] - 8, a[1]], [a[0] + 8, a[1]]), line([end[0] - 8, end[1]], [end[0] + 8, end[1]]), text([a[0] + 12, (a[1] + end[1]) / 2], `${delta >= 0 ? '+' : ''}${ctx.price(delta)}${pct}`, { align: 'left', plate: true })];
    },
    constrain(_index, anchors) { if (anchors[1]) anchors[1].time = anchors[0].time; },
    place(step) { if (step.index === 1) return { time: step.anchors[0].time, price: step.point.price }; },
  },
);

for (const [type, label, glyph] of [['emoji', '表情符号', '📌'], ['icon', '图标', '★']]) {
  definitions.push({
    type, label, group: 'stamps', icon: ICON, anchors: 1, props: { glyph, size: 28 }, style: basicStyle,
    settings: [{ path: 'props.glyph', label: '字符 / 表情', kind: 'text', quick: true }, numberField('size', '大小', 8, 120), ...LINE_FIELDS],
    shapes(ctx) { const [at] = pointsOf(ctx); return at ? [{ kind: 'marker', at, glyph: String(ctx.props.glyph).slice(0, 32), size: clamp(ctx.props.size, 8, 120), fill: ctx.style.lineColor }] : []; },
  });
}

/** Only bars after the source and no later than the deadline count as target touches. */
export function evaluateForecast(anchors, bars, barMs = 0) {
  if (!Array.isArray(anchors) || anchors.length < 2) return 'pending';
  const [source, target] = anchors;
  if (!finiteAnchor(source) || !finiteAnchor(target)) return 'invalid';
  if (target.time <= source.time) return 'invalid';
  const known = (Array.isArray(bars) ? bars : []).filter((bar) => bar &&
    ['time', 'high', 'low'].every((key) => Number.isFinite(bar[key])) && bar.low <= bar.high
  ).sort((a, b) => a.time - b.time);
  // Candle timestamps are opening times. A candle extending beyond the deadline cannot
  // prove that its high/low was reached before it; exclude that ambiguous candle.
  const interval = Number.isFinite(Number(barMs)) ? Math.max(0, Number(barMs)) : 0;
  const within = known.filter((bar) => bar.time > source.time && bar.time + interval <= target.time);
  const reached = within.some((bar) => target.price >= source.price ? bar.high >= target.price : bar.low <= target.price);
  if (reached) return 'reached';
  return known.length && known.at(-1).time >= target.time ? 'expired' : 'pending';
}

definitions.push({
  type: 'forecast', label: '目标价格预测', group: 'measure', icon: ICON, anchors: 2, style: basicStyle,
  placementHint: '第一点为起始价格，第二点为未来目标价格和截止时间',
  shapes(ctx) {
    const [a, b] = pointsOf(ctx);
    if (!a || !b) return a ? [pointMarker(a)] : [];
    const state = evaluateForecast(ctx.anchors, ctx.bars(ctx.anchors[0].time, Number.MAX_SAFE_INTEGER), ctx.proj.barMs);
    const names = { pending: '待验证', reached: '完整K线内已触达', expired: '完整K线内未触达', invalid: '起止价格和时间须有效，截止时间须晚于起点' };
    const color = state === 'reached' ? '#22ab94' : state === 'expired' || state === 'invalid' ? '#f7525f' : ctx.style.lineColor;
    const delta = ctx.anchors[1].price - ctx.anchors[0].price;
    return [line(a, b, { arrows: 'end', stroke: color }), text([a[0], a[1] + 16], `起点 ${ctx.price(ctx.anchors[0].price)}`, { plate: true }), text([b[0], b[1] - 17], `目标 ${ctx.price(ctx.anchors[1].price)}`, { plate: true }), text(midpoint(a, b), `${names[state]} · ${delta >= 0 ? '+' : ''}${ctx.price(delta)}`, { plate: true, color })];
  },
});

/** A copy, so future feed updates cannot change a saved historical pattern. */
export function snapshotBars(bars, limit = 240) {
  return (Array.isArray(bars) ? bars : []).filter((bar) => bar && ['time', 'open', 'high', 'low', 'close'].every((key) => Number.isFinite(bar[key])))
    .slice(0, limit).map(({ time, open, high, low, close }) => ({ time, open, high, low, close }));
}

function candleShapes(ctx, bars, opacity = 0.75) {
  const out = [];
  bars.forEach((bar, i) => {
    const x = ctx.x(bar.time), yOpen = ctx.y(bar.open), yClose = ctx.y(bar.close), yHigh = ctx.y(bar.high), yLow = ctx.y(bar.low);
    // Log scales and missing panes may not project every synthetic OHLC value.
    if (![x, yOpen, yClose, yHigh, yLow].every(Number.isFinite)) return;
    const candidateX = i + 1 < bars.length ? ctx.x(bars[i + 1].time) : i ? x + (x - ctx.x(bars[i - 1].time)) : x + 8;
    const nextX = Number.isFinite(candidateX) ? candidateX : x + 8;
    const width = Math.max(1.5, Math.min(22, Math.abs(nextX - x) * 0.62));
    const color = bar.close >= bar.open ? ctx.theme.up : ctx.theme.down;
    out.push(line([x, yHigh], [x, yLow], { stroke: { color, width: 1 }, opacity }));
    out.push({ kind: 'rect', from: [x - width / 2, Math.min(yOpen, yClose)], to: [x + width / 2, Math.max(yOpen, yClose) + 0.6], fill: color, stroke: color, opacity });
  });
  return out;
}

definitions.push({
  type: 'barspattern', label: 'K线形态复制', group: 'measure', icon: ICON,
  anchors: [{ role: '范围起点' }, { role: '范围终点', free: 'x' }], props: { sourceBars: [], mirrored: false }, style: basicStyle,
  placementHint: '点击历史区间的起止时间，保存最多240根K线，再拖动整组进行比较',
  settings: [...LINE_FIELDS, boolField('mirrored', '上下镜像')],
  place(step) {
    if (step.index === 1 && !step.preview) {
      const from = Math.min(step.anchors[0].time, step.point.time), to = Math.max(step.anchors[0].time, step.point.time);
      const selected = step.bars(from, to);
      step.set({ sourceBars: snapshotBars(selected), truncated: selected.length > 240 });
    }
  },
  shapes(ctx) {
    const [a, b] = ctx.anchors;
    if (!a || !b) return pointsOf(ctx).map(pointMarker);
    const captured = ctx.props.sourceBars;
    if (!Array.isArray(captured) || captured.length < 2) return [line(ctx.points[0], ctx.points[1]), text(midpoint(ctx.points[0], ctx.points[1]), '所选区间至少需要两根K线', { plate: true })];
    const first = captured[0], duration = captured.at(-1).time - first.time;
    if (Math.abs(duration) < EPS) return [];
    const sign = ctx.props.mirrored ? -1 : 1;
    const bars = captured.map((bar) => {
      const price = (value) => a.price + sign * (value - first.close);
      const high = price(bar.high), low = price(bar.low);
      return { time: a.time + (bar.time - first.time) / duration * (b.time - a.time), open: price(bar.open), high: Math.max(high, low), low: Math.min(high, low), close: price(bar.close) };
    });
    return [...candleShapes(ctx, bars), text([ctx.x(a.time), ctx.y(a.price) - 18], `历史形态 · ${bars.length} 根${ctx.props.truncated ? '（所选区间前240根）' : ''}`, { align: 'left', plate: true })];
  },
});

/** Deterministic scenario candles, deliberately distinct from observed market bars. */
export function makeGhostBars(anchors, count = 24, range = 1, variance = 0.35, seed = 17) {
  if (!Array.isArray(anchors) || anchors.length < 2 || !anchors.every(finiteAnchor) ||
    anchors.some((anchor, i) => i > 0 && anchor.time <= anchors[i - 1].time)) return [];
  const n = Math.round(clamp(count, 4, 160)), width = Number.isFinite(Number(range)) ? Math.max(EPS, Math.abs(Number(range))) : 1;
  let value = (Number(seed) >>> 0) || 17;
  const random = () => { value = (Math.imul(value, 1664525) + 1013904223) >>> 0; return value / 4294967296; };
  const totalSegments = anchors.length - 1, out = [];
  let previous = anchors[0].price;
  for (let i = 1; i <= n; i += 1) {
    const progress = i / n * totalSegments, segment = Math.min(totalSegments - 1, Math.floor(progress));
    const t = progress - segment, a = anchors[segment], b = anchors[segment + 1];
    const center = a.price + (b.price - a.price) * t;
    const close = center + (random() - 0.5) * width * clamp(variance, 0, 3) * Math.sin(Math.PI * t);
    const wick = width * (0.15 + random() * 0.35);
    out.push({ time: a.time + (b.time - a.time) * t, open: previous, high: Math.max(previous, close) + wick, low: Math.min(previous, close) - wick, close });
    previous = close;
  }
  return out;
}

definitions.push({
  type: 'ghostfeed', label: '模拟K线路径', group: 'measure', icon: ICON, anchors: { min: 2, max: 32 },
  placementHint: '按时间递增放置假设路径转折点，Enter或双击完成；这是情景模拟，不是行情预测',
  style: basicStyle, props: { count: 24, rangePercent: 0.4, variance: 0.35, seed: 17 },
  settings: [...LINE_FIELDS, numberField('count', '模拟K线数量', 4, 160), numberField('rangePercent', '影线范围 / 起点价格 %', 0.01, 20, 0.05), numberField('variance', '路径扰动', 0, 3, 0.05), numberField('seed', '情景编号', 1, 100000)],
  shapes(ctx) {
    if (ctx.anchors.length < 2) return pointsOf(ctx).map(pointMarker);
    const range = Math.max(Math.abs(ctx.anchors[0].price), EPS) * clamp(ctx.props.rangePercent, 0.01, 20) / 100;
    const bars = makeGhostBars(ctx.anchors, ctx.props.count, range, ctx.props.variance, ctx.props.seed);
    if (!bars.length) return [path(ctx.points), text([ctx.points[0][0], ctx.points[0][1] - 20], '路径时间须逐点递增', { align: 'left', plate: true })];
    return [...candleShapes(ctx, bars, 0.5), text([ctx.points[0][0], ctx.points[0][1] - 20], '情景模拟 · 非真实行情', { align: 'left', plate: true })];
  },
});

// Native behavior reuse is through the public registry; the original implementation stays
// in the installed licensed package. The native painter recognizes the inherited class.
function registerPosition(type, label, direction) {
  const meta = getDrawingType('position');
  if (!meta) throw new Error('Vela position tool is unavailable');
  const Native = meta.create({ paneId: 'price' }).constructor;
  class DirectionalPosition extends Native {
    constructor(init) { super(init); this.type = type; if (this.anchors.length >= 3) this.direction = direction; }
    onPlaced(proj) { super.onPlaced(proj); this.direction = direction; }
    constrainHandleDrag(index) { super.constrainHandleDrag(index); this.direction = direction; }
  }
  registerDrawingType({ ...meta, type, label, create: (init) => new DirectionalPosition(init) });
}

function registerFixedSquare() {
  const meta = getDrawingType('gannsquare');
  if (!meta) throw new Error('Vela Gann square tool is unavailable');
  const Native = meta.create({ paneId: 'price' }).constructor;
  class FixedGannSquare extends Native {
    constructor(init) { super(init); this.type = 'gannsquarefixed'; }
    squarePoint(index, x, y, proj) {
      const opposite = this.anchors[1 - index];
      if (!opposite) return false;
      const ox = proj.xOf(opposite.time), oy = proj.yOf(opposite.price, this.paneId);
      if (![ox, oy, x, y].every(Number.isFinite)) return false;
      const side = Math.max(1, Math.abs(x - ox), Math.abs(y - oy));
      const point = proj.pxToPoint(ox + (x >= ox ? 1 : -1) * side, oy + (y >= oy ? 1 : -1) * side, this.paneId);
      if (!finiteAnchor(point)) return false;
      this.anchors[index] = point;
      return true;
    }
    onPlaced(proj) {
      if (this.anchors.length < 2) return;
      const p = this.anchors[1], y = proj.yOf(p.price, this.paneId);
      if (y != null) this.squarePoint(1, proj.xOf(p.time), y, proj);
    }
    dragHandlePx(index, x, y, proj) { return index < 2 ? this.squarePoint(index, x, y, proj) : false; }
  }
  registerDrawingType({ ...meta, type: 'gannsquarefixed', label: '固定江恩方形', placementHint: '两点确定方形；创建和拖动端点时保持屏幕正方形，保存后锚定时间与价格', create: (init) => new FixedGannSquare(init) });
}

const nativeExtras = [
  { type: 'long-position', label: '多头仓位图', group: 'measure' },
  { type: 'short-position', label: '空头仓位图', group: 'measure' },
  { type: 'gannsquarefixed', label: '固定江恩方形', group: 'fibonacci' },
];

export const EXTRA_TOOL_CATALOG = Object.freeze([
  ...definitions.map(({ type, label, group, placementHint }) => Object.freeze({ type, label, labelZh: label, group, placementHint, implementation: 'independent-plugin' })),
  ...nativeExtras.map((tool) => Object.freeze({ ...tool, labelZh: tool.label, implementation: 'native-behavior-extension' })),
]);

/** Call before constructing a workspace and before reading drawingTypes(). */
export function registerExtraDrawingTools() {
  for (const def of definitions) if (!getDrawingType(def.type)) defineDrawing({
    ...def,
    shapes(ctx) {
      // shapeContext drops anchors with an unavailable y projection. Reproject without
      // compacting indices so controls and labels cannot attach to a different anchor.
      const points = ctx.anchors.map((anchor) => ctx.point(anchor));
      if (!points.every(finitePoint)) return [];
      return def.shapes({ ...ctx, points });
    },
  });
  if (!getDrawingType('long-position')) registerPosition('long-position', '多头仓位图', 'long');
  if (!getDrawingType('short-position')) registerPosition('short-position', '空头仓位图', 'short');
  if (!getDrawingType('gannsquarefixed')) registerFixedSquare();
  return EXTRA_TOOL_CATALOG;
}
