import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createCapturedMarketStore } from '../market-data/captured-store.mjs';

test('different price versions never share rows or CSV files',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'guanlan-basis-'));
  const store=createCapturedMarketStore({directory:dir});t.after(async()=>{store.close();await rm(dir,{recursive:true,force:true});});
  for(const [id,price]of [['raw-one',100],['split-one',10],['split-two',5]])store.recordBars({asset:'test',timeframe:'1d',source:{id:'test',symbol:'TEST',priceBasis:{id,verified:true}},bars:[{time:1700000000,open:price,high:price,low:price,close:price,volume:100}]});
  assert.equal(store.summary().totalBars,3);assert.throws(()=>store.queryBars({symbol:'TEST',timeframe:'1d'}),/复权版本/);
  assert.equal(store.queryBars({symbol:'TEST',timeframe:'1d',provider:'test',basis:'split-one'})[0].close,10);
  assert.equal((await readdir(path.join(dir,'exports/bars'))).length,3);
  assert.equal(store.recordBars({source:{id:'test',symbol:'TEST',priceBasis:{verified:false}},bars:[{}]}),0);
});

test('captured market store persists OHLCV bars and live ticks to SQLite WAL and atomic CSV exports', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'guanlan-capture-'));
  const store = createCapturedMarketStore({ directory: dir, nowSeconds: () => 1700009999 });
  t.after(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  const written = store.recordBars({
    asset: 'btc',
    timeframe: '1h',
    fetchedAt: 1700005000,
    source: { id: 'binance', symbol: 'BTCUSDT' },
    bars: [
      { time: 1700000000, open: 36000, high: 36500, low: 35800, close: 36200, volume: 120.5 },
      { time: 1700003600, open: 36200, high: 36800, low: 36100, close: 36700, volume: 150.25 },
    ],
  });
  assert.equal(written, 2);

  // Upsert revised tail bar without duplicating
  store.recordBars({
    asset: 'btc',
    timeframe: '1h',
    fetchedAt: 1700005100,
    source: { id: 'binance', symbol: 'BTCUSDT' },
    bars: [{ time: 1700003600, open: 36200, high: 37000, low: 36100, close: 36950, volume: 188.0 }],
  });

  store.recordTick({ provider: 'binance', symbol: 'BTCUSDT', price: 36980.5, volume: 12.3, time: 1700005120 });
  store.recordTick({ provider: 'binance', symbol: 'BTCUSDT', price: 37010.0, volume: 14.1, time: 1700005125 });

  const sum = store.summary();
  assert.equal(sum.barSeriesCount, 1);
  assert.equal(sum.totalBars, 2);
  assert.equal(sum.totalTicks, 2);
  assert.equal(JSON.stringify(sum).includes(dir), false, 'summary must not expose host filesystem paths');

  const bars = store.queryBars({ symbol: 'BTCUSDT', timeframe: '1h', limit: 10 });
  assert.equal(bars.length, 2);
  assert.equal(bars[1].close, 36950);
  assert.equal(bars[1].high, 37000);

  const csvText = await readFile(path.join(dir, 'exports', 'bars', (await readdir(path.join(dir,'exports','bars'))).find(f=>f.startsWith('BINANCE__BTCUSDT__1H__'))), 'utf8');
  assert.match(csvText, /36950/);

  // Verify HTTP handler routes
  const call = async (method, urlPath) => {
    let status = 0;
    let body = '';
    const handled = await store.handle(
      { method },
      { writeHead(s) { status = s; }, end(b) { body = b; } },
      new URL(`http://127.0.0.1:4173${urlPath}`),
    );
    return { handled, status, json: JSON.parse(body) };
  };

  assert.equal((await call('GET', '/api/market/captured/summary')).json.totalTicks, 2);
  assert.equal((await call('GET', '/api/market/captured/bars?symbol=BTCUSDT&timeframe=1h')).json.count, 2);
  assert.equal((await call('GET', '/api/market/captured/ticks?symbol=BTCUSDT')).json.count, 2);
  const exp = await call('POST', '/api/market/captured/export-ticks?symbol=BTCUSDT');
  assert.equal(exp.status, 200);
  assert.equal(exp.json.count, 2);
  assert.equal(JSON.stringify(exp.json).includes(dir), false, 'export response must not expose host filesystem paths');
  assert.equal((await call('GET', '/api/market/captured/export-ticks?symbol=BTCUSDT')).status, 405);
});
