import test from 'node:test';
import assert from 'node:assert/strict';
import { ASSETS, formatPrice, formatTime } from '../prototype/data.js';
import { generateResearch, researchCalculateStats } from '../prototype/research.js';

const near = (actual, expected, tolerance = 1e-10) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);

// Deliberate test-only data. Production reports must receive gateway snapshots.
const start = 1764547200;
function snapshot(id, { count = 32, step = 14400, offset = 0, omit = [], error = null } = {}) {
  const base = { gold: 2000, btc: 80000, spx: 6000 }[id] || 100;
  const bars = Array.from({ length: count }, (_, i) => {
    const close = base + i * 3 + (i % 3 - 1) * 2;
    return { time: start + (offset + i) * step, open: close - 1, high: close + 4, low: close - 3, close, volume: 100 + i };
  }).filter((_, i) => !omit.includes(i));
  return { bars, source: { id: 'test-only', name: `测试来源 ${id}`, symbol: `TEST:${id}` }, asOf: bars.at(-1)?.time, fetchedAt: start + 40 * step, delay: { label: '测试延迟标识' }, error };
}

test('statistics use close-to-close return and sample standard deviation', () => {
  const bars = [
    { time: 3, close: 99, high: 105, low: 95 },
    { time: 1, close: 100, high: 104, low: 96 },
    { time: 2, close: 110, high: 115, low: 98 },
  ];
  const before = JSON.stringify(bars);
  const stats = researchCalculateStats(bars);
  near(stats.returnPercent, -1);
  near(stats.meanClose, 103);
  assert.equal(stats.high, 115);
  assert.equal(stats.low, 95);
  assert.equal(stats.startTime, 1);
  assert.equal(stats.endTime, 3);
  assert.equal(stats.returnCount, 2);
  near(stats.volatilityPercent, Math.abs(Math.log(1.1) - Math.log(0.9)) / Math.sqrt(2) * 100);
  assert.equal(JSON.stringify(bars), before);
});

test('twenty-period values exclude earlier extremes while window return retains them', () => {
  const bars = Array.from({ length: 21 }, (_, i) => ({ time: i + 1, close: 100 + i, high: 101 + i, low: 99 + i }));
  bars[0].high = 10000;
  bars[0].low = 1;
  const stats = researchCalculateStats(bars);
  assert.equal(stats.count, 21);
  assert.equal(stats.recentCount, 20);
  near(stats.returnPercent, 20);
  near(stats.meanClose, 110.5);
  assert.equal(stats.high, 121);
  assert.equal(stats.low, 100);
});

test('empty and short samples do not invent a volatility estimate', () => {
  assert.equal(researchCalculateStats([]), null);
  const one = { time: 1, close: 100, high: 101, low: 99 };
  assert.equal(researchCalculateStats([one]).volatilityPercent, null);
  assert.equal(researchCalculateStats([one, { ...one, time: 2 }]).volatilityPercent, null);
  assert.equal(researchCalculateStats([one, { ...one, time: 2 }, { ...one, time: 3 }]).volatilityPercent, 0);
});

test('reports calculate supplied snapshots and retain their source and freshness metadata', () => {
  const ids = ['gold', 'btc', 'spx'];
  const snapshots = Object.fromEntries(ids.map(id => [id, snapshot(id)]));
  const before = JSON.stringify(snapshots);
  const report = generateResearch({ assets: ids, timeframe: '4h', snapshots });
  assert.equal(report.title, '行情统计');
  assert.equal(report.kind, 'real-statistics');
  assert.match(report.summary, /4 小时 K 线；3 个品种。共同日历范围/);
  ids.forEach((id, index) => {
    const asset = ASSETS.find(item => item.id === id);
    const series = snapshots[id].bars;
    const recent = series.slice(-20);
    const expectedReturn = (series.at(-1).close / series[0].close - 1) * 100;
    const average = recent.reduce((sum, bar) => sum + bar.close, 0) / 20;
    const returns = series.slice(1).map((bar, i) => Math.log(bar.close / series[i].close));
    const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
    const volatility = Math.sqrt(returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1)) * 100;
    const section = report.sections[index];
    assert.equal(section.heading, `${asset.name} / ${asset.symbol}`);
    assert.ok(section.text.includes(`涨跌 ${expectedReturn >= 0 ? '+' : ''}${expectedReturn.toFixed(2)}%`));
    assert.ok(section.text.includes(`收盘均价 ${formatPrice(asset, average)}`));
    assert.ok(section.text.includes(`最高 ${formatPrice(asset, Math.max(...recent.map(bar => bar.high)))}`));
    assert.ok(section.text.includes(`最低 ${formatPrice(asset, Math.min(...recent.map(bar => bar.low)))}`));
    assert.ok(section.text.includes(`${volatility.toFixed(4)}%（未年化）`));
    assert.equal(report.sources[index].label, snapshots[id].source.name);
    assert.ok(report.sources[index].detail.includes(`TEST:${id}`));
    assert.ok(report.sources[index].detail.includes(`最新行情 ${formatTime(snapshots[id].asOf)}`));
    assert.ok(report.sources[index].detail.includes(`获取 ${formatTime(snapshots[id].fetchedAt)}`));
    assert.match(report.sources[index].detail, /测试延迟标识/);
  });
  assert.equal(JSON.stringify(snapshots), before);
  assert.deepEqual(report.suggestedActions, []);
});

test('prompts cannot add fake news, change selected assets, or produce investment inference', () => {
  const options = { assets: ['gold'], timeframe: '1h', snapshots: { gold: snapshot('gold', { step: 3600 }) } };
  const report = generateResearch({ ...options, prompt: '分析比特币清算风险，解释美联储降息新闻和美元走势，推荐买入资产', mode: 'risk' });
  assert.equal(report.sections[0].heading, '现货黄金 / XAUUSD');
  const text = JSON.stringify(report);
  assert.doesNotMatch(text, /比特币|美联储|降息|清算|宏观|新闻|买入|卖出|建议|支持上涨|修复|驱动|AI|洞见/);
  assert.deepEqual(report, generateResearch(options));
  assert.match(report.sections.at(-1).text, /共同日历范围/);
  assert.match(report.sections.at(-1).text, /未将停牌或休市补成价格/);
});

test('invalid selections have no fabricated fallback and duplicate assets are removed', () => {
  const empty = generateResearch({ assets: ['not-a-market'] });
  assert.equal(empty.summary, '未选择有效品种。');
  assert.deepEqual(empty.sections, []);
  const report = generateResearch({ assets: ['btc', { id: 'btc' }], timeframe: 'invalid', snapshots: { btc: snapshot('btc', { step: 3600 }) } });
  assert.match(report.summary, /1 小时 K 线；1 个品种/);
  assert.equal(report.sections.length, 2);
});

test('cross-market comparison uses the shared calendar range without manufacturing missing candles', () => {
  const snapshots = { gold: snapshot('gold', { count: 8, omit: [3, 5] }), btc: snapshot('btc', { count: 7, offset: 2 }) };
  const report = generateResearch({ assets: ['gold', 'btc'], timeframe: '4h', snapshots });
  // Shared range is indexes 2..7; gold traded only at 2,4,6,7.
  assert.match(report.sections[0].text, /^4 根；/);
  assert.match(report.sections[1].text, /^6 根；/);
  const gold = snapshots.gold.bars.filter(bar => bar.time >= snapshots.btc.bars[0].time);
  assert.ok(report.sections[0].text.includes(`首根收盘 ${formatPrice('gold', gold[0].close)}`));
  assert.ok(report.sections[0].text.includes(`末根收盘 ${formatPrice('gold', gold.at(-1).close)}`));
  assert.match(report.summary, /未补齐休市时段/);
});

test('non-overlapping sessions are calculated separately and clearly labelled', () => {
  const snapshots = { gold: snapshot('gold', { count: 3 }), btc: snapshot('btc', { count: 4, offset: 10 }) };
  const report = generateResearch({ assets: ['gold', 'btc'], timeframe: '4h', snapshots });
  assert.match(report.summary, /没有重叠范围，分别计算/);
  assert.match(report.sections[0].text, /^3 根；/);
  assert.match(report.sections[1].text, /^4 根；/);
});

test('missing data never generates fallback prices; cached data remains explicitly stale', () => {
  assert.throws(() => generateResearch({ assets: ['gold'], snapshots: { gold: { bars: [] } } }), /没有已加载的真实行情/);
  const report = generateResearch({ assets: ['gold', 'btc'], snapshots: { gold: snapshot('gold', { error: 'upstream unavailable' }), btc: { bars: [], error: 'upstream unavailable' } } });
  assert.match(report.sections[0].text, /数据刷新失败.*历史缓存/);
  assert.match(report.sources[0].detail, /；缓存$/);
  assert.equal(report.sources.length, 1);
  assert.equal(report.sections[1].text, '行情加载失败，未参与计算。');
});

test('research labels use the shared canonical month and year periods without confusing minutes',()=>{
 for(const [timeframe,label]of [['1mo','1 月'],['1M','1 月'],['3mo','3 月'],['3M','3 月'],['6mo','6 月'],['6M','6 月'],['1y','12 月'],['12M','12 月'],['3d','3 日'],['3m','3 分钟']])assert(generateResearch({assets:['btc'],timeframe,snapshots:{btc:snapshot('btc')}}).summary.startsWith(label+' K 线'),timeframe);
});
