import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveLiveCandleFromQuote, projectDisplayBars } from '../prototype/live-candle.js';
import { fetchMarketBars, handleMarketRequest, clearMarketCache } from '../market-data.mjs';
import { MultiProviderFeed, DataControl, drawingTypes } from '@luxalgo/vela';
import * as pluginSDK from '@luxalgo/vela/plugin';
import { ChartSurface } from '../prototype/vela-adapter.js';

test('deriveLiveCandleFromQuote updates active intraday and calendar candles without mutating source bars', () => {
  const baseBar = Object.freeze({ time: 1700000000, open: 100, high: 105, low: 98, close: 102, volume: 42 });

  // Same 1h bucket: updates close and expands high/low
  const up = deriveLiveCandleFromQuote(baseBar, { price: 108.5, time: 1700001800 }, '1h', 'UTC');
  assert.equal(up.changed, true);
  assert.equal(up.isNewBucket, false);
  assert.deepEqual(up.bar, { time: 1700000000, open: 100, high: 108.5, low: 98, close: 108.5, volume: 42 });

  const down = deriveLiveCandleFromQuote(baseBar, { price: 95.25, time: 1700003599 }, '1h', 'UTC');
  assert.equal(down.changed, true);
  assert.equal(down.isNewBucket, false);
  assert.deepEqual(down.bar, { time: 1700000000, open: 100, high: 105, low: 95.25, close: 95.25, volume: 42 });

  // A new bucket requests authoritative OHLCV rather than inventing a candle.
  const next = deriveLiveCandleFromQuote(baseBar, { price: 109, time: 1700003615 }, '1h', 'UTC');
  assert.equal(next.changed, false);
  assert.equal(next.isNewBucket, true);
  assert.equal(next.bar, baseBar);

  // Stale quote before lastBar.time is ignored
  const stale = deriveLiveCandleFromQuote(baseBar, { price: 200, time: 1699999000 }, '1h', 'UTC');
  assert.equal(stale.changed, false);
  assert.equal(stale.bar, baseBar);
});

test('deriveLiveCandleFromQuote respects exchange calendar boundaries for 1D, 1W, 1M, 3M, 6M, and 12M', () => {
  const nyOpen = Math.floor(Date.parse('2026-12-04T14:30:00Z') / 1000);
  const dailyBar = Object.freeze({ time: nyOpen, open: 100, high: 105, low: 99, close: 102, volume: 1000 });

  // Same NY trading day (15:45 ET = 20:45 UTC)
  const sameDay = deriveLiveCandleFromQuote(
    dailyBar,
    { price: 107.5, time: Math.floor(Date.parse('2026-12-04T20:45:00Z') / 1000) },
    '1d',
    'America/New_York',
  );
  assert.equal(sameDay.changed, true);
  assert.equal(sameDay.isNewBucket, false);
  assert.equal(sameDay.bar.close, 107.5);
  assert.equal(sameDay.bar.high, 107.5);

  // Next NY trading day (2026-12-07 15:00 UTC) rolls open a new daily bar
  const nextDay = deriveLiveCandleFromQuote(
    dailyBar,
    { price: 110, time: Math.floor(Date.parse('2026-12-07T15:00:00Z') / 1000) },
    '1d',
    'America/New_York',
  );
  assert.equal(nextDay.changed, false);
  assert.equal(nextDay.isNewBucket, true);
  assert.equal(nextDay.bar, dailyBar);
  assert.equal(nextDay.bar.close, 102);

  // Weekly, Monthly, Quarterly, Semi-annual, Yearly same-period vs rollover
  for (const [tf, sameIso, nextIso] of [
    ['1w', '2026-12-04T20:00:00Z', '2026-12-08T15:00:00Z'],
    ['1mo', '2026-12-20T15:00:00Z', '2027-01-05T15:00:00Z'],
    ['3mo', '2026-12-28T15:00:00Z', '2027-01-05T15:00:00Z'],
    ['6mo', '2026-12-28T15:00:00Z', '2027-01-05T15:00:00Z'],
    ['1y', '2026-12-30T15:00:00Z', '2027-01-05T15:00:00Z'],
  ]) {
    const inPeriod = deriveLiveCandleFromQuote(dailyBar, { price: 109, time: Math.floor(Date.parse(sameIso) / 1000) }, tf, 'America/New_York');
    assert.equal(inPeriod.isNewBucket, false, tf);
    assert.equal(inPeriod.bar.close, 109, tf);
    const rolled = deriveLiveCandleFromQuote(dailyBar, { price: 112, time: Math.floor(Date.parse(nextIso) / 1000) }, tf, 'America/New_York');
    assert.equal(rolled.isNewBucket, true, tf);
    assert.equal(rolled.bar, dailyBar, tf);
  }
});

test('ChartSurface pushes live quote updates into Vela orchestrator.applyBar without full reload or mutating source bars', async () => {
  class FakeWS {
    handlers = new Map();
    on(n, fn) { const l = this.handlers.get(n) || []; l.push(fn); this.handlers.set(n, l); return () => {}; }
    constructor(_c, opts) {
      this.options = opts;
      this.feed = new MultiProviderFeed();
      const chart = {
        on: (n, fn) => this.on(n, fn),
        data: new DataControl(this.feed),
        drawings: { getTool: () => null, setTool() {}, getMode: () => null, setMode() {}, setSnapMode() {}, setStayMode() {}, all: () => [], toJSON: () => ({ version: 1, drawings: [] }), fromJSON() {}, select() {} },
        indicators: () => [],
        addNativeIndicator: () => ({ id: 'i1', remove() {} }),
        renderer: { set() {}, get: () => 'price', onCrosshairMove: () => () => {}, getConfig: () => ({}), applyConfig() {} },
        ready: () => Promise.resolve(),
        setMarket: async m => { chart.dataBars = m.data; },
        getVisibleRange: () => ({ from: opts.data[0]?.time ?? 0, to: opts.data.at(-1)?.time ?? 0 }),
        setVisibleRange() {},
        setVisibleRangePreset() {},
        orchestrator: { applied: [], applyBar(b) { this.applied.push(b); } },
      };
      for (const [k, make] of Object.entries(opts.providers)) chart.data.registerProvider(k, make());
      this.chart = chart;
      this.active = { history: { silently: fn => fn() } };
    }
    resize() {}
    getState() { return { version: 1, charts: [{ id: 'c1', indicators: {} }] }; }
    destroy() { this.feed.destroy(); }
  }
  globalThis.Vela = { ...pluginSDK, VelaWorkspace: FakeWS, drawingTypes };
  const bars = [
    { time: 1700000000, open: 100, high: 104, low: 99, close: 101, volume: 10 },
    { time: 1700003600, open: 101, high: 105, low: 100, close: 102, volume: 12 },
  ];
  const sourceSnapshot = {
    bars,
    timeframe: '1h',
    source: { id: 'yahoo', symbol: '^GSPC', timezone: 'America/New_York' },
    quote: { price: 107.25, time: 1700004200 },
  };
  const surface = new ChartSurface({ querySelector: () => null }, {
    asset: { id: 'spx', symbol: 'SPX', decimals: 2 },
    bars,
    sourceData: sourceSnapshot,
    timeframe: '1h',
  });
  await surface.ready();
  assert.equal(bars.at(-1).close, 102, 'historical snapshot array must remain unmutated');
  assert.equal(surface.bars.at(-1).close, 107.25, 'rendered Vela candle close reflects fresher quote');
  assert.equal(surface.bars.at(-1).high, 107.25);

  // Subsequent quote refresh on same bars array pushes incremental applyBar without setMarket reload
  const nextSnap = { ...sourceSnapshot, quote: { price: 109.5, time: 1700004500 } };
  surface.update({ bars, sourceData: nextSnap });
  assert.equal(surface.chart.orchestrator.applied.length, 1);
  assert.equal(surface.chart.orchestrator.applied[0].close, 109.5);
  assert.equal(surface.chart.orchestrator.applied[0].time, 1700003600 * 1000);
  surface.destroy();
});

test('fetchMarketBars and /api/market/bars honor force=1 to bypass server cache on manual refresh', async () => {
  const originalFetch = globalThis.fetch;
  clearMarketCache();
  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls++;
    const price = 5000 + upstreamCalls * 10;
    return new Response(JSON.stringify({
      chart: {
        result: [{
          meta: { regularMarketPrice: price, regularMarketTime: 1700000600, previousClose: 5000, exchangeTimezoneName: 'America/New_York' },
          timestamp: [1700000000, 1700000300],
          indicators: { quote: [{ open: [5000, 5005], high: [5006, price], low: [4998, 5002], close: [5004, price], volume: [100, 120] }] },
        }],
      },
    }));
  };
  try {
    const first = await fetchMarketBars({ asset: 'spx', source: 'yahoo', timeframe: '5m', limit: 2 });
    assert.equal(upstreamCalls, 1);
    assert.equal(first.bars.at(-1).close, 5010);

    // Cached call without force returns cached 5010
    const cached = await fetchMarketBars({ asset: 'spx', source: 'yahoo', timeframe: '5m', limit: 2 });
    assert.equal(upstreamCalls, 1);
    assert.equal(cached.bars.at(-1).close, 5010);

    // HTTP /api/market/bars?force=1 bypasses the 60s Yahoo server cache
    let statusCode = 0;
    let rawBody = '';
    const res = {
      writeHead(code) { statusCode = code; },
      end(body) { rawBody = body; },
    };
    const handled = await handleMarketRequest(
      { method: 'GET' },
      res,
      new URL('http://127.0.0.1:4173/api/market/bars?asset=spx&timeframe=5m&limit=2&source=yahoo&force=1'),
    );
    assert.equal(handled, true);
    assert.equal(statusCode, 200);
    assert.equal(upstreamCalls, 2);
    assert.equal(JSON.parse(rawBody).bars.at(-1).close, 5020);
  } finally {
    clearMarketCache();
    globalThis.fetch = originalFetch;
  }
});
