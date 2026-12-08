import test from 'node:test';
import assert from 'node:assert/strict';
import { publicAsset, assetFromId } from '../prototype/market-symbols.js';
import { fetchCoinbase } from '../market-data/coinbase.mjs';
import { fetchAlpaca } from '../market-data/alpaca.mjs';
import { createSymbolSearchService } from '../market-data/search.mjs';

test('Coinbase and Alpaca portable asset identities round-trip cleanly and reject invalid codes', () => {
  const cb = publicAsset('coinbase', 'BTC-USD');
  assert.equal(assetFromId(cb.id)?.symbol, 'BTC-USD');
  const ap = publicAsset('alpaca', 'AAPL');
  assert.equal(assetFromId(ap.id)?.symbol, 'AAPL');
  assert.throws(() => publicAsset('coinbase', 'https://evil'));
  assert.throws(() => publicAsset('alpaca', '600519.SS'));
});

test('fetchCoinbase parses descending spot candles, aggregates 30m/4h, and attaches live ticker quote', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const s = String(url);
    if (s.includes('/candles')) {
      return new Response(JSON.stringify([
        [1700000900, 99, 105, 101, 104, 15],
        [1700000000, 98, 102, 100, 101, 10],
      ]));
    }
    return new Response(JSON.stringify({ price: '104.75', time: '2023-11-14T22:30:00Z' }));
  };
  try {
    const res = await fetchCoinbase({ mapping: { symbol: 'BTC-USD' }, timeframe: '30m', limit: 10 });
    assert.equal(res.bars.length, 1);
    assert.equal(res.bars[0].open, 100);
    assert.equal(res.bars[0].high, 105);
    assert.equal(res.bars[0].low, 98);
    assert.equal(res.bars[0].close, 104);
    assert.equal(res.bars[0].volume, 25);
    assert.equal(res.quote.price, 104.75);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fetchAlpaca enforces credentials, parses split-adjusted IEX bars, and enriches quote with snapshot/Finnhub', async () => {
  await assert.rejects(
    fetchAlpaca({ mapping: { symbol: 'AAPL' }, timeframe: '1d', env: {} }),
    e => e.code === 'ALPACA_UNCONFIGURED',
  );
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const s = String(url);
    if (s.includes('/bars?')) {
      return new Response(JSON.stringify({
        bars: [
          { t: '2026-12-03T05:00:00Z', o: 220, h: 224, l: 219, c: 222.5, v: 500000 },
          { t: '2026-12-04T05:00:00Z', o: 223, h: 227, l: 222, c: 226.2, v: 610000 },
        ],
      }));
    }
    if (s.includes('/snapshot')) {
      return new Response(JSON.stringify({
        latestTrade: { p: 226.95, t: '2026-12-04T20:59:50Z' },
        prevDailyBar: { c: 222.5 },
      }));
    }
    return new Response(JSON.stringify({ c: 227.10, t: Math.floor(Date.parse('2026-12-04T21:00:00Z') / 1000) }));
  };
  try {
    const res = await fetchAlpaca({
      mapping: { symbol: 'AAPL' },
      timeframe: '1d',
      limit: 5,
      env: { APCA_API_KEY_ID: 'k_fixture', APCA_API_SECRET_KEY: 's_fixture', FINNHUB_API_KEY: 'fh_fixture' },
    });
    assert.equal(res.bars.length, 2);
    assert.equal(res.quote.price, 227.10);
    assert.match(res.quote.basis, /Finnhub/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('symbol search supports explicit coinbase and alpaca provider queries without breaking source=all', async () => {
  const service = createSymbolSearchService({
    custom: { enabled: async () => [] },
    request: async url => {
      const s = String(url);
      if (s.includes('coinbase.com/products')) {
        return [{ id: 'SOL-USD', base_currency: 'SOL', quote_currency: 'USD', status: 'online', trading_disabled: false }];
      }
      return { quotes: [{ isYahooFinance: true, symbol: 'MSFT', shortname: 'Microsoft Corporation', quoteType: 'EQUITY', exchDisp: 'NASDAQ' }] };
    },
  });
  const cbRes = await service.search({ query: 'SOL', source: 'coinbase' });
  assert.equal(cbRes.results[0].asset.symbol, 'SOL-USD');
  const apRes = await service.search({ query: 'MSFT', source: 'alpaca' });
  assert.equal(apRes.results[0].asset.symbol, 'MSFT');
  assert.equal(apRes.results[0].provider, 'alpaca');
});
