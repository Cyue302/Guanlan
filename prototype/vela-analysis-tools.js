/** Independent OHLCV analysis tools. No DMCharts implementation is copied.
 * All times are Unix milliseconds; requested ranges are [from, to).
 * Volume-at-price is an explicitly labelled OHLCV estimate, never tick reconstruction.
 */
import { defineDrawing, getDrawingType, LINE_FIELDS } from '@luxalgo/vela/plugin';

const MINUTE = 60000, DAY = 86400000, MAX_BARS = 20000, MAX_ROWS = 400;
const TYPES = new Set(['projection', 'anchoredvp', 'fixedrangetpo']);
const contexts = new Map();
const preparedCharts = new WeakMap();
const formatterCache = new Map();
const renderCache = new WeakMap();
let scopeSequence = 0;
const clamp = (v, a, b) => Math.max(a, Math.min(b, Number(v) || 0));
const numeric = (v) => typeof v === 'number' && Number.isFinite(v);
const field = (name, label, kind = 'number', extra = {}) => ({ path: `props.${name}`, label, kind, ...extra });
const select = (name, label, options) => field(name, label, 'select', { options: options.map(([value, text]) => ({ value, label: text })) });
const textShape = (at, text, extra = {}) => ({ kind: 'text', at, text: globalThis.guanlanTranslate?.(text) ?? text, size: 11, align: 'left', baseline: 'top', halo: true, plate: true, maxWidth: 420, ...extra });
const line = (from, to, extra = {}) => ({ kind: 'line', from, to, ...extra });
const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 3v18h17M5 7h12M5 11h16M5 15h9M5 19h6"/></svg>';
const style = { lineColor: '#69a0ff', lineWidth: 1, lineStyle: 'solid' };

export function normalizeVolumeKind(value) {
  const key = String(value || '').toLowerCase().replace(/[-_\s]/g, '');
  if (['tick', 'ticks', 'tickvolume'].includes(key)) return 'tickVolume';
  if (['real', 'trade', 'traded', 'tradevolume', 'tradedvolume', 'base', 'quote', 'contracts', 'shares'].includes(key)) return 'tradeVolume';
  return ['none', 'unavailable', 'novolume'].includes(key) ? 'none' : 'unknown';
}

export function timeframeMs(value) {
  if (numeric(value)) return value > 0 ? value : 0;
  const raw = String(value || '').trim();
  if (/^\d+$/.test(raw)) return Number(raw) * MINUTE;
  const match = /^(\d+(?:\.\d+)?)(s|m|h|d|w)$/i.exec(raw);
  return match ? Number(match[1]) * ({ s: 1000, m: MINUTE, h: 60 * MINUTE, d: DAY, w: 7 * DAY })[match[2].toLowerCase()] : raw === 'D' ? DAY : 0;
}

export function normalizeAnalysisBars(input) {
  const unique = new Map();
  let invalid = 0, duplicates = 0;
  for (const item of Array.isArray(input) ? input : []) {
    if (!item || !['time', 'open', 'high', 'low', 'close'].every((key) => numeric(item[key])) || item.high < item.low || item.high < Math.max(item.open, item.close) || item.low > Math.min(item.open, item.close)) { invalid += 1; continue; }
    if (unique.has(item.time)) duplicates += 1;
    unique.set(item.time, { time: item.time, open: item.open, high: item.high, low: item.low, close: item.close, ...(numeric(item.volume) && item.volume >= 0 ? { volume: item.volume } : {}) });
  }
  return { bars: [...unique.values()].sort((a, b) => a.time - b.time), invalid, duplicates };
}

function inferInterval(bars) {
  let smallest = Infinity;
  for (let i = 1; i < bars.length; i += 1) if (bars[i].time > bars[i - 1].time) smallest = Math.min(smallest, bars[i].time - bars[i - 1].time);
  return Number.isFinite(smallest) ? smallest : 0;
}

function rowGrid(bars, options) {
  if (!bars.length) return { error: '所选区间没有可用K线' };
  let low = Infinity, high = -Infinity;
  for (const bar of bars) { low = Math.min(low, bar.low); high = Math.max(high, bar.high); }
  const tick = Math.max(0, Number(options.tickSize) || 0);
  const requested = Number(options.priceStep) || 0;
  const desiredRows = Math.round(clamp(options.rows || 48, 4, 200));
  let step = requested > 0 ? requested : Math.max((high - low) / desiredRows, tick || Math.max(Math.abs(low), 1) * 1e-5);
  if (tick > 0) step = Math.max(tick, Math.ceil(step / tick - 1e-10) * tick);
  const base = Math.floor(low / step + 1e-10) * step;
  const count = Math.max(1, Math.ceil((high - base) / step - 1e-10));
  if (!Number.isFinite(count) || count > MAX_ROWS) return { error: `价格格超过${MAX_ROWS}行，请增大每格价格或改为自动分箱` };
  return { base, step, count, low, high, rows: Array.from({ length: count }, (_, i) => ({ low: base + i * step, high: base + (i + 1) * step, value: 0 })) };
}

export function profileValueArea(rows, percent = 70) {
  const weights = rows.map((row) => Math.max(0, row.value || 0));
  const total = weights.reduce((sum, value) => sum + value, 0);
  if (!(total > 0)) return { total, pocIndex: -1, lowIndex: -1, highIndex: -1, covered: 0 };
  const center = (rows.length - 1) / 2;
  let pocIndex = 0;
  for (let i = 1; i < weights.length; i += 1) if (weights[i] > weights[pocIndex] || weights[i] === weights[pocIndex] && Math.abs(i - center) < Math.abs(pocIndex - center)) pocIndex = i;
  let lowIndex = pocIndex, highIndex = pocIndex, covered = weights[pocIndex];
  const target = total * clamp(percent, 1, 100) / 100;
  while (covered < target && (lowIndex > 0 || highIndex < weights.length - 1)) {
    const lower = lowIndex > 0 ? weights[lowIndex - 1] : -1;
    const upper = highIndex < weights.length - 1 ? weights[highIndex + 1] : -1;
    if (upper >= lower) covered += weights[++highIndex]; else covered += weights[--lowIndex];
  }
  return { total, pocIndex, lowIndex, highIndex, covered };
}

/** Uniform volume density inside each candle's high–low range: explicit approximation. */
export function computeAnchoredVolume(input, options = {}) {
  const normalized = normalizeAnalysisBars(input);
  const from = numeric(options.from) ? options.from : -Infinity, to = numeric(options.to) ? options.to : Infinity;
  const bars = normalized.bars.filter((bar) => bar.time >= from && bar.time < to);
  const meta = { ...normalized, bars: undefined, barCount: bars.length, barMs: options.barMs || inferInterval(bars), volumeKind: normalizeVolumeKind(options.volumeKind), method: 'uniform-ohlcv-range', estimated: true };
  if (bars.length > MAX_BARS) return { ...meta, error: `区间超过${MAX_BARS}根，请缩小范围或选择更粗的计算粒度` };
  if (meta.volumeKind === 'none') return { ...meta, error: '该数据源不提供成交量，无法计算成交量分布' };
  const grid = rowGrid(bars, options);
  if (grid.error) return { ...meta, ...grid };
  let totalVolume = 0, missingVolume = 0;
  for (const bar of bars) {
    if (!numeric(bar.volume)) { missingVolume += 1; continue; }
    if (bar.volume === 0) continue;
    totalVolume += bar.volume;
    const span = bar.high - bar.low;
    if (span <= Math.max(1, Math.abs(bar.high)) * 1e-12) {
      const index = Math.max(0, Math.min(grid.count - 1, Math.floor((bar.close - grid.base) / grid.step)));
      grid.rows[index].value += bar.volume;
      continue;
    }
    const overlaps = grid.rows.map((row) => Math.max(0, Math.min(row.high, bar.high) - Math.max(row.low, bar.low)));
    const covered = overlaps.reduce((sum, value) => sum + value, 0);
    if (covered > 0) overlaps.forEach((overlap, index) => { if (overlap) grid.rows[index].value += bar.volume * overlap / covered; });
  }
  if (!(totalVolume > 0)) return { ...meta, rows: grid.rows, missingVolume, totalVolume, error: missingVolume ? 'K线没有有效成交量字段，未生成估算分布' : '所选区间成交量为零' };
  return { ...meta, ...grid, totalVolume, missingVolume, ...profileValueArea(grid.rows, options.valueArea), rangeFrom: bars[0].time, rangeTo: bars.at(-1).time + meta.barMs, startGapMs: Number.isFinite(from) ? Math.max(0, bars[0].time - from) : 0 };
}

function formatter(zone) {
  if (!formatterCache.has(zone)) formatterCache.set(zone, new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
  return formatterCache.get(zone);
}
function localParts(time, zone) {
  const parts = Object.fromEntries(formatter(zone).formatToParts(time).filter((part) => part.type !== 'literal').map((part) => [part.type, Number(part.value)]));
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour, minute: parts.minute };
}
function dateNumber(parts) { return Date.UTC(parts.year, parts.month - 1, parts.day); }
function dateParts(value) { const d = new Date(value); return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() }; }
function calendarKey(parts) { return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`; }

/** Resolves wall-clock session boundaries; DST gaps have no invented substitute time. */
export function zonedBoundary(date, minutes, zone, chooseLast = false) {
  const naive = Date.UTC(date.year, date.month - 1, date.day, 0, minutes);
  const targetDate = new Date(naive);
  const target = { year: targetDate.getUTCFullYear(), month: targetDate.getUTCMonth() + 1, day: targetDate.getUTCDate(), hour: targetDate.getUTCHours(), minute: targetDate.getUTCMinutes() };
  const offsets = new Set([-36, 0, 36].map((hours) => {
    const probe = naive + hours * 3600000, p = localParts(probe, zone);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - probe;
  }));
  const matches = [...offsets].map((offset) => naive - offset).filter((candidate) => {
    const p = localParts(candidate, zone);
    return ['year', 'month', 'day', 'hour', 'minute'].every((key) => p[key] === target[key]);
  }).sort((a, b) => a - b);
  return matches.length ? matches[chooseLast ? matches.length - 1 : 0] : null;
}

function clockMinutes(value, allow24 = false) {
  const match = /^(\d{2}):?(\d{2})$/.exec(String(value).trim());
  if (!match) return null;
  const h = Number(match[1]), m = Number(match[2]);
  if (allow24 && h === 24 && m === 0) return 1440;
  return h < 24 && m < 60 ? h * 60 + m : null;
}

/** Conservative subset of TradingView session strings. Never guesses omitted weekdays.
 * TV weekdays: Sunday=1. Normalized weekdays: Sunday=0. For an overnight session TV
 * names the END trading day; this module schedules by the START calendar day.
 */
export function normalizeTradingViewSession(value, explicitDays) {
  const raw = String(value || '').trim();
  if (raw.toLowerCase() === '24x7') return { session: '24x7', sessionDays: '0,1,2,3,4,5,6' };
  const match = /^([0-9]{4}-[0-9]{4}(?:,[0-9]{4}-[0-9]{4})*)(?::([1-7]+))?$/.exec(raw);
  if (!match) return { session: '', sessionDays: '', warning: '数据源交易时段含尚未支持的TradingView语法，请手填时段与交易日' };
  let days = match[2] ? [...new Set([...match[2]].map((digit) => Number(digit) - 1))] : Array.isArray(explicitDays) ? explicitDays : String(explicitDays || '').split(',').filter(Boolean).map(Number);
  if (!days.length || days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) return { session: '', sessionDays: '', warning: '数据源未明确交易日，请手填；没有默认假设股票每日开市' };
  const parts = match[1].split(',').map((segment) => segment.split('-'));
  const times = parts.map(([a, b]) => [clockMinutes(a), clockMinutes(b, true)]);
  if (times.some(([a, b]) => a == null || b == null)) return { session: '', sessionDays: '', warning: 'TradingView时段时钟值无效，请手填' };
  const overnight = times.map(([a, b]) => a > 0 && b <= a);
  if (overnight.some(Boolean) && !overnight.every(Boolean)) return { session: '', sessionDays: '', warning: '混合跨日TradingView时段需单独配置，未猜测日期归属' };
  if (overnight.every(Boolean)) days = days.map((day) => (day + 6) % 7);
  const session = parts.map(([a, b]) => `${a.slice(0, 2)}:${a.slice(2)}-${b.slice(0, 2)}:${b.slice(2)}`).join(',');
  const sessionDays = [...new Set(days)].sort().join(',');
  const parsed = parseSessions(session, sessionDays);
  return parsed.error ? { session: '', sessionDays: '', warning: parsed.error } : { session, sessionDays };
}

export function parseSessions(value, daysValue) {
  const raw = String(value || '').trim();
  if (!raw) return { error: '请设置真实交易时段；未默认按全天交易计算' };
  const continuous = raw.toLowerCase() === '24x7';
  const segments = [];
  for (const pair of (continuous ? '00:00-24:00' : raw).split(',')) {
    const split = pair.trim().split('-');
    const start = clockMinutes(split[0]), end = clockMinutes(split[1], true);
    if (split.length !== 2 || start == null || end == null) return { error: '时段格式应为09:30-11:30,13:00-15:00，或明确24x7' };
    segments.push({ start, end: end <= start ? end + 1440 : end });
  }
  segments.sort((a, b) => a.start - b.start);
  if (segments.some((segment, i) => i && segment.start < segments[i - 1].end) || segments.length > 1 && segments.at(-1).end > 1440 + segments[0].start) return { error: '交易时段重叠，请分别设置非重叠时段' };
  const days = continuous ? [0, 1, 2, 3, 4, 5, 6] : String(daysValue || '').split(',').map((day) => Number(day.trim()));
  if (!daysValue && !continuous || !days.length || days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) return { error: '请设置交易日：0为周日，1至5为周一至周五' };
  return { segments, days: [...new Set(days)], continuous };
}

function sessionWindows(from, to, options) {
  const parsed = parseSessions(options.session, options.sessionDays);
  if (parsed.error) return parsed;
  if (!options.timeZone) return { error: '请设置交易所时区；未假定图表显示时区就是交易时区' };
  let first, last;
  try { first = dateNumber(localParts(from, options.timeZone)) - DAY; last = dateNumber(localParts(to, options.timeZone)); }
  catch { return { error: '交易所时区无效，请使用Asia/Shanghai等IANA时区' }; }
  if (last - first > 3660 * DAY) return { error: 'TPO区间过长，请缩小至十年以内' };
  const windows = [];
  let invalidBoundaries = 0;
  for (let date = first; date <= last; date += DAY) {
    if (!parsed.days.includes(new Date(date).getUTCDay())) continue;
    const parts = dateParts(date);
    parsed.segments.forEach((segment, index) => {
      const start = zonedBoundary(parts, segment.start, options.timeZone), end = zonedBoundary(parts, segment.end, options.timeZone, true);
      if (start == null || end == null || end <= start) { invalidBoundaries += 1; return; }
      if (end > from && start < to) windows.push({ start, end, key: `${calendarKey(parts)}/${index}`, date: calendarKey(parts) });
    });
  }
  return { windows: windows.sort((a, b) => a.start - b.start), invalidBoundaries, ...parsed };
}

function unionDuration(intervals) {
  if (!intervals.length) return 0;
  const ordered = intervals.slice().sort((a, b) => a[0] - b[0]);
  let start = ordered[0][0], end = ordered[0][1], sum = 0;
  for (const pair of ordered.slice(1)) {
    if (pair[0] <= end) end = Math.max(end, pair[1]);
    else { sum += end - start; [start, end] = pair; }
  }
  return sum + end - start;
}

/** One TPO per (session block, price bin), regardless of how many source bars visit it. */
export function computeFixedRangeTPO(input, options = {}) {
  const normalized = normalizeAnalysisBars(input), source = normalized.bars;
  const barMs = Number(options.barMs) || inferInterval(source), periodMs = clamp(options.periodMinutes || 30, 1, 1440) * MINUTE;
  const from = numeric(options.from) ? options.from : source[0]?.time;
  const to = numeric(options.to) ? options.to : source.at(-1)?.time + barMs;
  const base = { invalid: normalized.invalid, duplicates: normalized.duplicates, barMs, periodMs, from, to, method: 'one-hit-per-time-price-bin' };
  if (!numeric(from) || !numeric(to) || to <= from) return { ...base, error: '请确定有效起止时间，并载入真实K线' };
  const sessions = sessionWindows(from, to, options);
  if (sessions.error) return { ...base, error: sessions.error };
  if (!(barMs > 0)) return { ...base, error: '源K线粒度未知，无法计算TPO时段' };
  if (barMs > periodMs) return { ...base, error: `源K线${formatInterval(barMs)}粗于TPO时段${formatInterval(periodMs)}；请取更细数据或增大时段`, coarse: true };
  const bars = source.filter((bar) => bar.time >= from && bar.time < to);
  if (bars.length > MAX_BARS) return { ...base, error: `数据超过${MAX_BARS}根，请缩小范围` };
  const accepted = [], visits = new Map(), coverage = [], periods = [];
  let outsideSession = 0, boundaryBars = 0, windowIndex = 0, sequence = 0;
  for (const window of sessions.windows) {
    const firstBlock = Math.max(0, Math.floor((Math.max(window.start, from) - window.start) / periodMs));
    const lastBlock = Math.ceil((Math.min(window.end, to) - window.start) / periodMs) - 1;
    for (let block = firstBlock; block <= lastBlock; block += 1) {
      if (periods.length >= 40000) return { ...base, error: 'TPO时段超过40000个，请增大时段或缩小范围' };
      periods.push({ start: window.start + block * periodMs, end: Math.min(window.end, window.start + (block + 1) * periodMs), sessionKey: window.key, index: sequence++ });
    }
  }
  if (periods.length > 40000) return { ...base, error: 'TPO时段超过40000个，请增大时段或缩小范围' };
  const periodByStart = new Map(periods.map((period) => [period.start, period]));
  for (const bar of bars) {
    while (windowIndex < sessions.windows.length && sessions.windows[windowIndex].end <= bar.time) windowIndex += 1;
    const window = sessions.windows[windowIndex];
    if (!window || bar.time < window.start || bar.time >= window.end) { outsideSession += 1; continue; }
    const blockStart = window.start + Math.floor((bar.time - window.start) / periodMs) * periodMs;
    const period = periodByStart.get(blockStart);
    if (!period || bar.time + barMs > Math.min(period.end, to) + 0.5) { boundaryBars += 1; continue; }
    accepted.push({ bar, period });
    coverage.push([bar.time, bar.time + barMs]);
  }
  const expectedMs = sessions.windows.reduce((sum, window) => sum + Math.max(0, Math.min(window.end, to) - Math.max(window.start, from)), 0);
  const coveredMs = unionDuration(coverage);
  const quality = { expectedMs, coveredMs, coverage: expectedMs ? coveredMs / expectedMs : 0, uncoveredMs: Math.max(0, expectedMs - coveredMs), outsideSession, boundaryBars, invalidBoundaries: sessions.invalidBoundaries, barCount: accepted.length, expectedPeriods: periods.length };
  const grid = rowGrid(accepted.map(({ bar }) => bar), options);
  if (grid.error) return { ...base, ...quality, error: boundaryBars ? 'K线跨越TPO时段/区间边界，无法定位各时段触价；请使用更细数据' : grid.error };
  grid.rows.forEach((row) => { row.periods = []; });
  for (const { bar, period } of accepted) {
    const key = period.start;
    let set = visits.get(key);
    if (!set) { set = new Set(); visits.set(key, set); }
    const low = Math.max(0, Math.min(grid.count - 1, Math.floor((bar.low - grid.base) / grid.step + 1e-10)));
    const high = Math.max(0, Math.min(grid.count - 1, Math.floor((bar.high - grid.base) / grid.step + 1e-10)));
    for (let index = low; index <= high; index += 1) set.add(index);
  }
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  for (const [start, set] of visits) {
    const period = periodByStart.get(start);
    for (const index of set) {
      grid.rows[index].value += 1;
      grid.rows[index].periods.push({ start, sessionKey: period.sessionKey, index: period.index, letter: alphabet[period.index % alphabet.length] });
    }
  }
  return { ...base, ...quality, ...grid, ...profileValueArea(grid.rows, options.valueArea), observedPeriods: visits.size, missingPeriods: periods.length - visits.size, timeZone: options.timeZone, session: options.session };
}

export function projectMeasuredMove(anchors, options = {}) {
  if (anchors.length < 3) return null;
  const [a, b, c] = anchors, priceRatio = clamp(options.priceRatio ?? 1, -10, 10), timeRatio = clamp(options.timeRatio ?? 1, 0.05, 10);
  if (!anchors.every((point) => numeric(point.time) && numeric(point.price))) return null;
  if (options.scale === 'log' && [a, b, c].some((point) => point.price <= 0)) return { error: '对数投影要求三个价格均为正' };
  const price = options.scale === 'log' ? c.price * Math.exp(Math.log(b.price / a.price) * priceRatio) : c.price + (b.price - a.price) * priceRatio;
  if (!Number.isFinite(price)) return { error: '投影结果溢出，请缩小倍率' };
  return { time: c.time + Math.abs(b.time - a.time) * timeRatio, price, priceRatio, timeRatio };
}

function formatInterval(ms) {
  if (!(ms > 0)) return '未知粒度';
  return ms >= DAY ? `${+(ms / DAY).toFixed(2)}日` : ms >= 3600000 ? `${+(ms / 3600000).toFixed(2)}小时` : `${+(ms / MINUTE).toFixed(2)}分`;
}

function sourceSnapshot(meta = {}) {
  const normalizedSession = meta.sessionFormat === 'tradingview' ? normalizeTradingViewSession(meta.session, meta.sessionDays) : { session: String(meta.session || ''), sessionDays: Array.isArray(meta.sessionDays) ? meta.sessionDays.join(',') : String(meta.sessionDays || '') };
  return {
    sourceKey: String(meta.key || ''), sourceLabel: String(meta.label || ''), sourceTimeframe: String(meta.timeframe || ''), sourceBarMs: Number(meta.barMs) || timeframeMs(meta.timeframe),
    sourceVolumeKind: normalizeVolumeKind(meta.volumeKind), sourceVolumeKindRaw: String(meta.volumeKind || ''), sourceTimeZone: String(meta.timeZone || meta.timezone || ''),
    sourceSession: normalizedSession.session, sourceSessionDays: normalizedSession.sessionDays, sourceSessionWarning: normalizedSession.warning || '', sourceSessionRaw: String(meta.session || ''), sourceSessionFormat: String(meta.sessionFormat || ''), sourceTickSize: Number(meta.tickSize) || 0,
  };
}

function analysisOptions(props, extra = {}) {
  return { rows: props.rows, priceStep: props.priceStep, valueArea: props.valueArea, periodMinutes: props.periodMinutes,
    timeZone: props.timeZone || props.sourceTimeZone || '', session: props.session || props.sourceSession || '', sessionDays: props.sessionDays || props.sourceSessionDays || '',
    volumeKind: props.sourceVolumeKind || 'unknown', tickSize: props.tickSize || props.sourceTickSize || 0, ...extra };
}

function rangeFor(type, anchors, bars, barMs) {
  if (!anchors.length || type === 'fixedrangetpo' && anchors.length < 2) return null;
  const from = type === 'anchoredvp' ? anchors[0].time : Math.min(anchors[0].time, anchors[1].time);
  const to = type === 'anchoredvp' ? (bars.at(-1)?.time ?? from) + barMs : Math.max(anchors[0].time, anchors[1].time);
  return { from, to };
}

function requestedTimeframe(value, range) {
  if (value !== 'auto') return value || '1m';
  const minimum = Math.max(MINUTE, (range.to - range.from) / MAX_BARS);
  return [1, 5, 15, 30, 60, 240, 1440].find((minutes) => minutes * MINUTE >= minimum)?.toString() || 'D';
}

async function computeExternal(type, ctx) {
  const scope = contexts.get(ctx.props._analysisScope);
  if (!scope?.loadBars || ctx.props.resolution === 'chart') return { mode: 'projector' };
  const chartBars = normalizeAnalysisBars(ctx.bars(-Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)).bars;
  const chartMs = (scope.source?.() || {}).barMs || ctx.props.sourceBarMs || inferInterval(chartBars);
  const range = rangeFor(type, ctx.anchors, chartBars, chartMs);
  if (!range || range.to <= range.from) return { mode: 'projector' };
  const controller = new AbortController();
  scope.requests.add(controller);
  try {
    const response = await scope.loadBars({ sourceKey: ctx.props.sourceKey, ...range, preferredTimeframe: requestedTimeframe(ctx.props.resolution, range), maxBars: MAX_BARS, signal: controller.signal });
    if (!response || !Array.isArray(response.bars)) throw new Error('数据接口没有返回bars');
    if (response.sourceKey && response.sourceKey !== ctx.props.sourceKey) throw new Error('返回数据的来源与绘图来源不符');
    const barMs = Number(response.barMs) || timeframeMs(response.timeframe);
    if (!(barMs > 0)) throw new Error('数据接口没有声明K线粒度');
    const result = type === 'anchoredvp' ? computeAnchoredVolume(response.bars, analysisOptions(ctx.props, { ...range, barMs, volumeKind: response.volumeKind || ctx.props.sourceVolumeKind })) : computeFixedRangeTPO(response.bars, analysisOptions(ctx.props, { ...range, barMs }));
    return { mode: 'external', ...result, provenance: { source: response.sourceLabel || ctx.props.sourceLabel || ctx.props.sourceKey, timeframe: response.timeframe, barMs, truncated: Boolean(response.truncated), fallback: false }, warnings: [response.truncated ? '接口返回历史不完整' : '', response.warning || ''].filter(Boolean) };
  } catch (error) {
    return { mode: 'projector', externalError: error?.name === 'AbortError' ? '请求已取消' : String(error?.message || error) };
  } finally { scope.requests.delete(controller); }
}

function resolveProfile(type, ctx) {
  if (ctx.state?.mode === 'external') return ctx.state;
  const currentSource = contexts.get(ctx.props._analysisScope)?.source?.();
  if (currentSource?.key && ctx.props.sourceKey && currentSource.key !== ctx.props.sourceKey) return { error: '绘图保存的数据来源与当前图表不同，未使用当前行情替代' };
  const chartBars = normalizeAnalysisBars(ctx.bars(-Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)).bars;
  const chartMs = ctx.proj.barMs || ctx.props.sourceBarMs || inferInterval(chartBars);
  const range = rangeFor(type, ctx.anchors, chartBars, chartMs);
  if (!range || range.to <= range.from) return { error: '请选择有效的时间区间' };
  let bars = chartBars, barMs = chartMs, gateway, fallback = true;
  const request = requestedTimeframe(ctx.props.resolution, range);
  if (request !== 'chart' && ctx.proj.seriesInRange) {
    const canonical = /m$/.test(request) ? request.slice(0, -1) : /h$/.test(request) ? String(parseFloat(request) * 60) : request;
    gateway = ctx.proj.seriesInRange(canonical, range.from, range.to - 1);
    if (gateway?.state === 'ready' && gateway.bars?.length) { bars = gateway.bars; barMs = gateway.barMs; fallback = false; }
  }
  const signature = JSON.stringify([type, ctx.anchors, ctx.props, ctx.proj.barsKey, gateway?.state, bars.length, bars[0], bars.at(-1), barMs]);
  const cached = renderCache.get(ctx.props);
  if (cached?.signature === signature) return cached.result;
  const result = type === 'anchoredvp' ? computeAnchoredVolume(bars, analysisOptions(ctx.props, { ...range, barMs })) : computeFixedRangeTPO(bars, analysisOptions(ctx.props, { ...range, barMs }));
  const output = { ...result, provenance: { source: ctx.props.sourceLabel || ctx.props.sourceKey || '当前图表数据（来源未标注）', barMs, fallback, timeframe: gateway?.timeframe || ctx.props.sourceTimeframe }, warnings: [ctx.state?.externalError ? `低周期请求失败：${ctx.state.externalError}` : '', gateway?.state === 'loading' ? '低周期数据加载中，暂用图表粒度' : '', fallback ? `当前按${formatInterval(barMs)}K线计算` : ''].filter(Boolean) };
  renderCache.set(ctx.props, { signature, result: output });
  return output;
}

function drawProfile(type, ctx) {
  if (!ctx.points.length) return [];
  const result = resolveProfile(type, ctx), width = clamp(ctx.props.width || 160, 50, 400);
  const anchorX = ctx.props.side === 'right' && ctx.points[1] ? ctx.points[1][0] : ctx.points[0][0];
  const x = clamp(anchorX, 0, Math.max(0, ctx.width - 30));
  const title = type === 'anchoredvp' ? '锚定成交量分布 · OHLCV估算' : '固定区间 TPO';
  const lines = [title];
  if (result.provenance) lines.push(`${result.provenance.source} · ${formatInterval(result.provenance.barMs)}`);
  if (ctx.pending) lines.push('正在更新低周期数据');
  if (type === 'fixedrangetpo' && !ctx.props.session && ctx.props.sourceSessionWarning) lines.push(ctx.props.sourceSessionWarning);
  if (result.error) return [textShape([Math.min(x + 5, Math.max(4, ctx.width - 350)), 12], [...lines, result.error, ...(result.warnings || [])].join('\n'), { color: '#d6a551' })];
  const unit = result.volumeKind === 'tickVolume' ? 'Tick数量加权估算' : result.volumeKind === 'unknown' ? '量字段单位未确认' : '非逐笔分价成交量';
  if (type === 'anchoredvp') {
    lines.push(`${unit} · ${result.barCount}根${result.missingVolume ? ` · ${result.missingVolume}根缺量` : ''}`);
    if (result.startGapMs > result.barMs * 1.5) lines.push(`首条数据 ${new Date(result.rangeFrom).toISOString().slice(0, 16)} UTC；起点前段无数据（含休市）`);
  }
  else lines.push(`${result.observedPeriods}/${result.expectedPeriods}时段 · 覆盖${(100 * result.coverage).toFixed(1)}%`, `${result.session} · ${result.timeZone}`, result.uncoveredMs > 0 ? '未覆盖部分含休市/缺数，未填补' : '已提供数据覆盖所选交易时段');
  lines.push(...(result.warnings || []));
  lines.push(`每格 ${ctx.price(result.step)} · VA ${ctx.props.valueArea || 70}%`);
  const maximum = Math.max(1, ...result.rows.map((row) => row.value));
  const rows = result.rows.map((row, index) => {
    const y1 = ctx.y(row.low), y2 = ctx.y(row.high);
    return { y: Math.min(y1, y2), h: Math.max(0.5, Math.abs(y2 - y1)), w: row.value / maximum * width, fill: index >= result.lowIndex && index <= result.highIndex ? '#5b8ff9aa' : '#8092ad55' };
  });
  const out = [{ kind: 'rows', x, rows, stroke: null }];
  const poc = result.rows[result.pocIndex];
  if (poc) {
    const price = (poc.low + poc.high) / 2, y = ctx.y(price);
    out.push(line([x, y], [x + width, y], { stroke: { color: '#e2bc6d', width: 1.5 } }), textShape([x + width + 4, y - 8], `POC ${ctx.price(price)}`, { size: 10 }));
  }
  if (type === 'fixedrangetpo' && ctx.props.letters) {
    result.rows.forEach((row, index) => {
      if (rows[index].h >= 11 && row.periods.length <= 32) out.push(textShape([x + 3, rows[index].y], row.periods.map((period) => period.letter).join(''), { size: 10, plate: false, maxWidth: width }));
    });
  }
  out.push(textShape([Math.min(x + 5, Math.max(4, ctx.width - 350)), 12], lines.join('\n')));
  return out;
}

const sourceSettings = [
  select('resolution', '计算数据粒度', [['auto', '自动（按区间选取）'], ['1m', '1分钟'], ['5m', '5分钟'], ['15m', '15分钟'], ['30m', '30分钟'], ['1h', '1小时'], ['chart', '当前图表']]),
  field('rows', '自动价格格数', 'number', { min: 4, max: 200, step: 1 }), field('priceStep', '每格价格（0为自动）', 'number', { min: 0, step: 0.01 }),
  field('valueArea', '价值区间 %', 'number', { min: 1, max: 100, step: 1 }), field('width', '分布宽度', 'number', { min: 50, max: 400, step: 10 }),
];

const definitions = [
  {
    type: 'projection', label: '测量波段投影', group: 'measure', icon: ICON, anchors: 3, style,
    placementHint: '选择参考波段A、B及投影起点C；D由幅度与时间倍率计算，非未来行情',
    props: { priceRatio: 1, timeRatio: 1, scale: 'linear' },
    settings: [...LINE_FIELDS, field('priceRatio', '价格幅度倍率', 'number', { min: -10, max: 10, step: 0.1 }), field('timeRatio', '时间长度倍率', 'number', { min: 0.05, max: 10, step: 0.05 }), select('scale', '价格投影方式', [['linear', '线性价差'], ['log', '对数收益']])],
    shapes(ctx) {
      const p = ctx.points;
      if (!p.length) return [];
      const out = p.length > 1 ? [line(p[0], p[1])] : [{ kind: 'marker', at: p[0], shape: 'circle', size: 5 }];
      p.forEach((point, i) => out.push(textShape([point[0] + 5, point[1] - 15], 'ABC'[i])));
      const target = projectMeasuredMove(ctx.anchors, ctx.props);
      if (!target) return out;
      if (target.error) return [...out, textShape(p[2], target.error)];
      const d = ctx.point(target);
      out.push(line(p[1], p[2], { stroke: { dash: 'dotted' }, opacity: 0.5 }), line(p[2], d, { arrows: 'end', stroke: { dash: 'dashed', width: 2 } }), textShape([d[0] + 5, d[1] - 15], `D ${ctx.price(target.price)}`), textShape([p[2][0] + 5, p[2][1] + 16], '手动测量波段投影\n非真实未来行情'));
      return out;
    },
  },
  {
    type: 'anchoredvp', label: '锚定成交量分布', group: 'measure', icon: ICON, anchors: [{ role: '起始时间', free: 'x' }], style,
    placementHint: '选择起始时间，计算至最新已提供K线；显示OHLCV估算与实际粒度',
    props: { resolution: 'auto', rows: 48, priceStep: 0, valueArea: 70, width: 160, sourceVolumeKind: 'unknown' }, settings: [...sourceSettings],
    compute: (ctx) => computeExternal('anchoredvp', ctx), shapes: (ctx) => drawProfile('anchoredvp', ctx),
  },
  {
    type: 'fixedrangetpo', label: '固定区间 TPO', group: 'measure', icon: ICON, anchors: [{ role: '起始时间', free: 'x' }, { role: '截止时间（不包含）', free: 'x' }], style,
    placementHint: '选择起止时间；按交易所时区、交易时段和价格格计数，截止时间不包含',
    props: { resolution: 'auto', rows: 48, priceStep: 0, valueArea: 70, width: 180, periodMinutes: 30, timeZone: '', session: '', sessionDays: '', letters: true },
    settings: [...sourceSettings, field('periodMinutes', '每个TPO时段（分钟）', 'number', { min: 1, max: 1440, step: 1 }), field('timeZone', '交易所IANA时区（空值用数据源）', 'text'), field('session', '时段：09:30-16:00或24x7', 'text'), field('sessionDays', '交易日：周日0、周一1…', 'text'), field('letters', '显示时段字母', 'boolean')],
    compute: (ctx) => computeExternal('fixedrangetpo', ctx), shapes: (ctx) => drawProfile('fixedrangetpo', ctx),
  },
];

export const ANALYSIS_TOOL_CATALOG = Object.freeze(definitions.map(({ type, label, group, placementHint }) => Object.freeze({ type, label, labelZh: label, group, placementHint, implementation: 'independent-analysis-plugin' })));

export function registerAnalysisTools() {
  for (const definition of definitions) if (!getDrawingType(definition.type)) defineDrawing(definition);
  return ANALYSIS_TOOL_CATALOG;
}

/** Per-card context; never key source lookup by Vela's locally scoped drawing IDs.
 * source(): { key,label,timeframe,barMs,volumeKind,timeZone,session,sessionDays,tickSize }
 * loadBars(request): Promise<{ bars,barMs,timeframe,sourceKey?,sourceLabel?,volumeKind?,truncated?,warning? }>
 * The provider must respect [from,to), requested granularity, and declare actual barMs.
 */
export function installAnalysisData(chart, { element, source = () => ({}), loadBars } = {}) {
  preparedCharts.get(chart)?.dispose();
  registerAnalysisTools();
  const scopeKey = `analysis-${Date.now().toString(36)}-${++scopeSequence}`;
  const scope = { source, loadBars, requests: new Set() };
  contexts.set(scopeKey, scope);
  let disposed = false;
  const properties = () => ({ ...sourceSnapshot(source()), _analysisScope: scopeKey });
  const prepare = () => {
    if (disposed) return;
    const defaults = chart.drawings.toolDefaults(), props = properties();
    let changed = false;
    for (const type of TYPES) {
      const previous = defaults[type] || {}, oldProps = previous.props || {};
      if (Object.entries(props).some(([key, value]) => oldProps[key] !== value)) { defaults[type] = { ...previous, props: { ...oldProps, ...props } }; changed = true; }
    }
    if (changed) chart.drawings.setToolDefaults(defaults);
  };
  const rebindDocument = (value) => {
    const meta = properties();
    const walk = (node) => {
      if (Array.isArray(node)) return node.map(walk);
      if (!node || typeof node !== 'object') return node;
      const output = Object.fromEntries(Object.entries(node).map(([key, item]) => [key, walk(item)]));
      if (TYPES.has(output.type) && Array.isArray(output.anchors)) {
        const old = output.props || {};
        output.props = { ...old, ...(old.sourceKey && old.sourceKey !== meta.sourceKey ? {} : meta), _analysisScope: scopeKey };
      }
      return output;
    };
    return walk(value);
  };
  element?.addEventListener('pointerdown', prepare, true);
  const api = { prepare, rebindDocument, scopeKey, dispose() { if (disposed) return; disposed = true; element?.removeEventListener('pointerdown', prepare, true); for (const controller of scope.requests) controller.abort(); contexts.delete(scopeKey); if (preparedCharts.get(chart) === api) preparedCharts.delete(chart); } };
  preparedCharts.set(chart, api);
  prepare();
  return api;
}
