import {createHash} from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import {writeFileSync,renameSync,readFileSync} from '../vault-files.mjs';
import {accountContext} from '../account-context.mjs';
import path from 'node:path';

function safeSlug(raw) {
  return String(raw || 'UNKNOWN').trim().toUpperCase().replace(/[^A-Z0-9._-]+/g, '_').slice(0, 64) || 'UNKNOWN';
}

export function createCapturedMarketStore({
  directory = path.resolve(process.env.GUANLAN_DATA_DIR || 'data', 'captured'),
  nowSeconds = () => Math.floor(Date.now() / 1000),
} = {}) {
  mkdirSync(path.join(directory, 'exports', 'bars'), { recursive: true });
  mkdirSync(path.join(directory, 'exports', 'ticks'), { recursive: true });
  const dbPath = path.join(directory, 'captured_market.sqlite');
  const exportsDir = path.join(directory, 'exports');
  const protectedAccount=accountContext();
  const db = new DatabaseSync(protectedAccount?':memory:':dbPath);
  const barsDDL=`    CREATE TABLE IF NOT EXISTS captured_bars (
      provider TEXT NOT NULL,
      symbol TEXT NOT NULL,
      timeframe TEXT NOT NULL,
      bar_time INTEGER NOT NULL,
      basis TEXT NOT NULL DEFAULT 'unspecified',
      asset_id TEXT NOT NULL,
      open REAL NOT NULL,
      high REAL NOT NULL,
      low REAL NOT NULL,
      close REAL NOT NULL,
      volume REAL,
      fetched_at INTEGER NOT NULL,
      PRIMARY KEY (provider, symbol, timeframe, basis, bar_time)
    );
`;
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    ${barsDDL}
    CREATE INDEX IF NOT EXISTS idx_captured_bars_lookup
      ON captured_bars(symbol, timeframe, bar_time DESC);
    CREATE TABLE IF NOT EXISTS captured_ticks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider TEXT NOT NULL,
      symbol TEXT NOT NULL,
      price REAL NOT NULL,
      volume REAL,
      quote_time INTEGER,
      received_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_captured_ticks_symbol
      ON captured_ticks(symbol, id DESC);
  `);


  const vaultPath=path.join(directory,'captured.vault.json');
  if(protectedAccount){
    try{const saved=JSON.parse(readFileSync(vaultPath,'utf8'));for(const table of ['captured_bars','captured_ticks'])for(const row of saved[table]||[]){const columns=Object.keys(row);if(columns.some(k=>! /^[a-z_]+$/.test(k)))throw Error('采集存储无效');db.prepare(`INSERT OR REPLACE INTO ${table} (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`).run(...Object.values(row));}}
    catch(e){if(e.code!=='ENOENT')throw e;}
  }
  let vaultDirty=false;
  function checkpoint(){if(!protectedAccount||!vaultDirty||closed)return;const value=Object.fromEntries(['captured_bars','captured_ticks'].map(t=>[t,db.prepare(`SELECT * FROM ${t}`).all()]));const temp=vaultPath+'.tmp';writeFileSync(temp,JSON.stringify(value),'utf8');renameSync(temp,vaultPath);vaultDirty=false;}
  const checkpointTimer=protectedAccount?setInterval(()=>{try{checkpoint();}catch{console.error('账户行情缓存加密保存失败');}},30000):null;checkpointTimer?.unref();
  const upsertBarStmt = db.prepare(`
    INSERT INTO captured_bars (
      provider, symbol, timeframe, bar_time, asset_id, open, high, low, close, volume, fetched_at, basis
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(provider, symbol, timeframe, basis, bar_time) DO UPDATE SET
      asset_id = excluded.asset_id,
      open = excluded.open,
      high = excluded.high,
      low = excluded.low,
      close = excluded.close,
      volume = excluded.volume,
      fetched_at = excluded.fetched_at
  `);

  const insertTickStmt = db.prepare(`
    INSERT INTO captured_ticks (provider, symbol, price, volume, quote_time, received_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const lastQuoteBySym = new Map();

  let closed = false;

  function csvText(header,rows) {
    const lines = [header, ...rows.map(cols => cols.map(v => {const text=v==null?'':String(v);return /[",\n\r]/.test(text)?'"'+text.replaceAll('"','""')+'"':text;}).join(','))];
    return `${lines.join('\n')}\n`;
  }
  function writeCsvAtomic(targetPath,header,rows){
    const tmp = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
    writeFileSync(tmp, csvText(header,rows), 'utf8');
    renameSync(tmp, targetPath);
  }

  function exportSeriesCsv(provider, symbol, timeframe, basis) {
    const rows = db.prepare(`
      SELECT bar_time, open, high, low, close, volume, asset_id, provider, symbol, timeframe, fetched_at, basis
      FROM captured_bars
      WHERE provider = ? AND symbol = ? AND timeframe = ? AND basis = ?
      ORDER BY bar_time ASC
    `).all(provider, symbol, timeframe, basis);
    if (!rows.length) return null;
    const file = path.join(exportsDir, 'bars', `${safeSlug(provider)}__${safeSlug(symbol)}__${safeSlug(timeframe)}__${createHash('sha256').update(JSON.stringify([provider,symbol,timeframe,basis])).digest('hex').slice(0,10)}.csv`);
    writeCsvAtomic(
      file,
      'time,iso_utc,open,high,low,close,volume,asset_id,provider,symbol,timeframe,fetched_at,price_basis',
      rows.map(r => [
        r.bar_time,
        new Date(Number(r.bar_time) * 1000).toISOString(),
        r.open,
        r.high,
        r.low,
        r.close,
        r.volume,
        r.asset_id,
        r.provider,
        r.symbol,
        r.timeframe,
        r.fetched_at,r.basis,
      ]),
    );
    return file;
  }

  function recordBars(snapshot) {
    if (snapshot?.source?.priceBasis?.verified===false)return 0;
    if (closed || !snapshot?.bars?.length || !snapshot?.source?.id || !snapshot?.source?.symbol) return 0;
    vaultDirty=true;
    const provider = String(snapshot.source.id).trim().toLowerCase();
    const symbol = String(snapshot.source.symbol).trim().toUpperCase();
    const timeframe = String(snapshot.timeframe || '1h').trim();
    const assetId = String(snapshot.asset || symbol).trim();
    const basis=snapshot.source.priceBasis?.id||'unspecified';
    const fetchedAt = Number.isFinite(snapshot.fetchedAt) ? Math.floor(snapshot.fetchedAt) : nowSeconds();

    let count = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const b of snapshot.bars) {
        if (![b.time, b.open, b.high, b.low, b.close].every(Number.isFinite)) continue;
        upsertBarStmt.run(
          provider,
          symbol,
          timeframe,
          Math.floor(b.time),
          assetId,
          Number(b.open),
          Number(b.high),
          Number(b.low),
          Number(b.close),
          Number.isFinite(b.volume) ? Number(b.volume) : null,
          fetchedAt,basis,
        );
        count += 1;
      }
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
    if (count > 0) {
      if(!protectedAccount)try { exportSeriesCsv(provider, symbol, timeframe,basis); } catch {}
      const q = snapshot.quote;
      if (q && q.timeMeaning === 'quote' && Number.isFinite(Number(q.price)) && Number(q.price) > 0) {
        recordTick({ provider:q.provider||provider, symbol, price: Number(q.price), time: q.time });
      }
    }
    return count;
  }

  function recordTick(quote) {
    vaultDirty=true;
    if (closed || !quote || !Number.isFinite(Number(quote.price)) || Number(quote.price) <= 0) return false;
    const provider = String(quote.provider || 'unknown').trim().toLowerCase();
    const symbol = String(quote.symbol || '').trim().toUpperCase();
    if (!symbol) return false;
    const price = Number(quote.price);
    const qTime = quote.time!=null&&Number.isFinite(Number(quote.time)) ? Math.floor(Number(quote.time)) : null;
    const sig = `${provider}:${symbol}:${price}:${qTime ?? ''}`;
    if (lastQuoteBySym.get(`${provider}:${symbol}`) === sig) return false;
    lastQuoteBySym.set(`${provider}:${symbol}`, sig);
    insertTickStmt.run(
      provider,
      symbol,
      price,
      quote.volume!=null&&Number.isFinite(Number(quote.volume)) ? Number(quote.volume) : null,
      qTime,
      quote.receivedAt!=null&&Number.isFinite(Number(quote.receivedAt)) ? Math.floor(Number(quote.receivedAt)) : nowSeconds(),
    );
    return true;
  }

  function queryBars({ symbol, timeframe = '1h', provider, basis, limit = 500 } = {}) {
    const sym = String(symbol || '').trim().toUpperCase();
    const lim = Math.max(1, Math.min(50000, Number(limit) || 500));
    const filters=['symbol = ?','timeframe = ?'],args=[sym,timeframe];
    if(provider){filters.push('provider = ?');args.push(String(provider).toLowerCase());}
    if(basis){filters.push('basis = ?');args.push(basis);}
    const where=filters.join(' AND ');
    const identities=db.prepare(`SELECT DISTINCT provider,basis FROM captured_bars WHERE ${where}`).all(...args);
    if(identities.length>1)throw Error('采集数据包含多个数据源或复权版本，请指定 provider 和 basis，禁止混合返回');
    const rows=db.prepare(`SELECT * FROM (SELECT provider,symbol,timeframe,basis,bar_time AS time,asset_id,open,high,low,close,volume,fetched_at FROM captured_bars WHERE ${where} ORDER BY bar_time DESC LIMIT ?) ORDER BY time`).all(...args,lim);
    return rows.map(r => ({
      time: Number(r.time),
      open: Number(r.open),
      high: Number(r.high),
      low: Number(r.low),
      close: Number(r.close),
      volume: r.volume === null ? null : Number(r.volume),
      provider: r.provider,
      basis:r.basis,
      symbol: r.symbol,
      timeframe: r.timeframe,
      assetId: r.asset_id,
      fetchedAt: Number(r.fetched_at),
    }));
  }

  function queryTicks({ symbol, limit = 200 } = {}) {
    const lim = Math.max(1, Math.min(10000, Number(limit) || 200));
    const sym = symbol ? String(symbol).trim().toUpperCase() : '';
    const rows = sym
      ? db.prepare(`
          SELECT id, provider, symbol, price, volume, quote_time, received_at
          FROM captured_ticks WHERE symbol = ? ORDER BY id DESC LIMIT ?
        `).all(sym, lim)
      : db.prepare(`
          SELECT id, provider, symbol, price, volume, quote_time, received_at
          FROM captured_ticks ORDER BY id DESC LIMIT ?
        `).all(lim);
    return rows.reverse().map(r => ({
      id: Number(r.id),
      provider: r.provider,
      symbol: r.symbol,
      price: Number(r.price),
      volume: r.volume === null ? null : Number(r.volume),
      time: r.quote_time === null ? null : Number(r.quote_time),
      receivedAt: Number(r.received_at),
    }));
  }

  function exportTicksCsv(symbol) {
    const items = queryTicks({ symbol, limit: 10000 });
    const tag = symbol ? safeSlug(symbol) : 'ALL_TICKS';
    const file = path.join(exportsDir, 'ticks', `${tag}.csv`);
    const csv=csvText(
      'id,provider,symbol,price,volume,quote_time,iso_utc,received_at',
      items.map(t => [
        t.id,
        t.provider,
        t.symbol,
        t.price,
        t.volume,
        t.time,
        t.time ? new Date(t.time * 1000).toISOString() : '',
        t.receivedAt,
      ]),
    );
    if(protectedAccount)return {ok:true,count:items.length,filename:`${tag}.csv`,csv,storedOnDisk:false};
    const tmp=`${file}.tmp`;writeFileSync(tmp,csv,'utf8');renameSync(tmp,file);
    return { ok: true, count: items.length, csvFile: `data/captured/exports/ticks/${tag}.csv` };
  }

  function summary() {
    const series = db.prepare(`
      SELECT provider, symbol, timeframe, basis, COUNT(*) AS bar_count,
             MIN(bar_time) AS min_time, MAX(bar_time) AS max_time, MAX(fetched_at) AS last_fetched_at
      FROM captured_bars
      GROUP BY provider, symbol, timeframe, basis
      ORDER BY symbol, timeframe
    `).all().map(r => ({
      provider: r.provider,
      basis:r.basis,
      symbol: r.symbol,
      timeframe: r.timeframe,
      barCount: Number(r.bar_count),
      minTime: Number(r.min_time),
      maxTime: Number(r.max_time),
      lastFetchedAt: Number(r.last_fetched_at),
    }));
    const tickRow = db.prepare('SELECT COUNT(*) AS cnt FROM captured_ticks').get();
    const totalBars = series.reduce((acc, s) => acc + s.barCount, 0);
    return {
      ok: true,
      storageDir: 'data/captured',
      dbFile: 'data/captured/captured_market.sqlite',
      exportsDir: 'data/captured/exports',
      barSeriesCount: series.length,
      totalBars,
      totalTicks: Number(tickRow?.cnt || 0),
      series,
    };
  }

  function reply(res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(JSON.stringify(data));
  }

  async function handle(req, res, url) {
    if (!url.pathname.startsWith('/api/market/captured/')) return false;
    if (url.pathname === '/api/market/captured/summary' && req.method === 'GET') {
      reply(res, 200, summary());
      return true;
    }
    if (url.pathname === '/api/market/captured/bars' && req.method === 'GET') {
      const symbol = url.searchParams.get('symbol') || '';
      if (!symbol.trim()) {
        reply(res, 400, { ok: false, error: { code: 'MISSING_SYMBOL', message: '请提供 symbol 参数' } });
        return true;
      }
      let items;try{items = queryBars({
        symbol,
        timeframe: url.searchParams.get('timeframe') || '1h',
        basis:url.searchParams.get('basis'),provider: url.searchParams.get('provider') || undefined,
        limit: url.searchParams.get('limit') || 500,
      });
      }catch(error){reply(res,409,{ok:false,error:{code:'PRICE_BASIS_REQUIRED',message:error.message}});return true;}
      reply(res, 200, { ok: true, count: items.length, items });
      return true;
    }
    if (url.pathname === '/api/market/captured/ticks' && req.method === 'GET') {
      const items = queryTicks({
        symbol: url.searchParams.get('symbol') || undefined,
        limit: url.searchParams.get('limit') || 200,
      });
      reply(res, 200, { ok: true, count: items.length, items });
      return true;
    }
    if (url.pathname === '/api/market/captured/export-ticks' && req.method === 'POST') {
      reply(res, 200, exportTicksCsv(url.searchParams.get('symbol') || undefined));
      return true;
    }
    reply(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '不支持的请求方法或路径' } });
    return true;
  }

  function close() {
    if (closed) return;
    clearInterval(checkpointTimer);checkpoint();
    closed = true;
    try { db.close(); } catch {}
  }

  return { recordBars, recordTick, queryBars, queryTicks, exportTicksCsv, summary, handle, close };
}
