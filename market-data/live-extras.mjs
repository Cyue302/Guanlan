import * as logoFs from 'node:fs/promises';
import logoPath from 'node:path';
import * as logoCrypto from 'node:crypto';
import {fetchJSON,finite,nowSeconds} from './common.mjs';
const dataRoot=logoPath.resolve(process.env.GUANLAN_DATA_DIR||'data');
const logoMem = new Map(), logoNeg = new Map(), logoPending = new Map();
const LOGO_EX_ALIAS = { NYSEARCA: "AMEX", ARCA: "AMEX", NYSEMKT: "AMEX", SH: "SSE", SZ: "SZSE" };
const LOGO_STABLE_QUOTE = /^(?:USDT|USDC|USD|BUSD|FDUSD|TUSD)$/;
function rememberMissingLogo(symbol){
 const now=Date.now();for(const [key,time]of logoNeg)if(now-time>=600000)logoNeg.delete(key);
 logoNeg.set(symbol,now);if(logoNeg.size>512)logoNeg.delete(logoNeg.keys().next().value);
}
let logoActive = 0;
const logoQueue = [];
async function logoBounded(fn) {
  if (logoActive >= 6) await new Promise((r) => logoQueue.push(r));
  logoActive++;
  try { return await fn(); } finally { logoActive--; logoQueue.shift()?.(); }
}
async function fetchRawSVGById(id) {
  const clean = String(id || "").trim();
  if (!clean || clean.includes("..") || !/^[a-z0-9][a-z0-9\/_-]{0,90}$/i.test(clean)) return null;
  const r = await fetch(`https://s3-symbol-logo.tradingview.com/${clean}.svg`, {
    signal: AbortSignal.timeout(8e3),
    headers: { "User-Agent": "Mozilla/5.0", Accept: "image/svg+xml,*/*" }
  });
  if (!r.ok) return null;
  const ct = String(r.headers.get("content-type") || "").toLowerCase();
  if (!ct.includes("svg")) return null;
  const text = await r.text();
  if (!text.includes("<svg") || text.length >= 65536) return null;
  if (/<(?:script|foreignObject|iframe)\b|\bon\w+\s*=|(?:href|src)\s*=\s*["'](?:https?:|javascript:|\/\/)/i.test(text)) return null;
  return text;
}
function buildPairedSVG(baseSvg, quoteSvg) {
  const b64A = Buffer.from(baseSvg, "utf8").toString("base64");
  const b64B = Buffer.from(quoteSvg, "utf8").toString("base64");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><defs><clipPath id="glA"><circle cx="9" cy="9" r="8"/></clipPath><clipPath id="glB"><circle cx="15" cy="15" r="8"/></clipPath></defs><image href="data:image/svg+xml;base64,${b64A}" x="1" y="1" width="16" height="16" clip-path="url(#glA)"/><circle cx="15" cy="15" r="8.6" fill="#00000018"/><image href="data:image/svg+xml;base64,${b64B}" x="7" y="7" width="16" height="16" clip-path="url(#glB)"/></svg>`;
}
async function queryTVLogoMeta(ticker, exchange) {
  const params = new URLSearchParams({ text: ticker, exchange: exchange || "", hl: "0", lang: "en", search_type: "undefined", domain: "production" });
  const body = await fetchJSON(`https://symbol-search.tradingview.com/symbol_search/v3/?${params}`, {
    timeout: 8e3,
    headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json", Origin: "https://www.tradingview.com", Referer: "https://www.tradingview.com/" }
  });
  const list = Array.isArray(body?.symbols) ? body.symbols : [];
  const wantEx = String(exchange || "").toUpperCase();
  return list.find((s) => String(s.symbol || "").toUpperCase() === ticker && (!wantEx || String(s.exchange || s.source_id || s.prefix || "").toUpperCase() === wantEx))
;
}
async function fetchSymbolLogoSVG(rawSymbol) {
  const raw = String(rawSymbol || "").trim();
  if (!/^[A-Za-z0-9_.:!\/-]{1,64}$/.test(raw) || raw.includes("..")) {
    const err = Error("Invalid symbol"); err.status = 400; throw err;
  }
  const upper = raw.toUpperCase();
  const negAt = logoNeg.get(upper);
  if (negAt && Date.now() - negAt < 6e5) return null;
  if (logoMem.has(upper)) return logoMem.get(upper);
  if (logoPending.has(upper)) return logoPending.get(upper);
  const work = (async () => {
    const dir = logoPath.join(dataRoot, "logos");
    const file = logoPath.join(dir, `${logoCrypto.createHash("sha256").update(upper).digest("hex").slice(0, 32)}.svg`);
    try {
      const cached = await logoFs.readFile(file, "utf8");
      if (cached.includes("<svg")&&!/<(?:script|foreignObject|iframe)\b|\bon\w+\s*=/i.test(cached)) {
        logoMem.set(upper, cached);
        if (logoMem.size > 512) logoMem.delete(logoMem.keys().next().value);
        return cached;
      }
    } catch {}
    return logoBounded(async () => {
      let exchange = "", ticker = upper;
      if (upper.includes(":")) {
        const idx = upper.indexOf(":");
        exchange = LOGO_EX_ALIAS[upper.slice(0, idx)] || upper.slice(0, idx);
        ticker = upper.slice(idx + 1);
      }
      let hit = await queryTVLogoMeta(ticker, exchange).catch(() => null);

      if (!hit) { rememberMissingLogo(upper); return null; }
      let svg = null;
      if (hit.logoid) svg = await fetchRawSVGById(hit.logoid).catch(() => null);
      const baseId = hit["base-currency-logoid"], ccyId = hit["currency-logoid"];
      if (!svg && baseId) {
        const baseSvg = await fetchRawSVGById(baseId).catch(() => null);
        if (baseSvg) {
          const isSingleCrypto = String(baseId).startsWith("crypto/") && LOGO_STABLE_QUOTE.test(ticker.replace(/^[A-Z0-9]+?(USDT|USDC|USD|BUSD|FDUSD|TUSD)$/, "$1")) && /(USDT|USDC|USD|BUSD|FDUSD|TUSD)$/.test(ticker);
          if (isSingleCrypto || !ccyId || ccyId === baseId) svg = baseSvg;
          else {
            const ccySvg = await fetchRawSVGById(ccyId).catch(() => null);
            svg = ccySvg ? buildPairedSVG(baseSvg, ccySvg) : baseSvg;
          }
        }
      }
      if (!svg) { rememberMissingLogo(upper); return null; }
      logoMem.set(upper, svg);
      if (logoMem.size > 512) logoMem.delete(logoMem.keys().next().value);
      await logoFs.mkdir(dir, { recursive: true }).then(() => logoFs.writeFile(file, svg, "utf8")).catch(() => {});
      return svg;
    });
  })().finally(() => { if (logoPending.get(upper) === work) logoPending.delete(upper); });
  logoPending.set(upper, work);
  return work;
}
export async function handleLogoRequest(res, rawSymbol) {
  try {
    const svg = await fetchSymbolLogoSVG(rawSymbol);
    if (!svg) { res.writeHead(404, { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }); res.end(); return; }
    res.writeHead(200, {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=604800",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'"
    });
    res.end(svg);
  } catch (err) {
    reply(res, err.status || 400, { ok: false, error: { message: err.message || "Invalid symbol" } });
  }
}
const quoteBatchMem = new Map(), quoteBatchPending = new Map();
export async function fetchBatchQuotes(binanceParam) {
  const syms = [...new Set(String(binanceParam || "").split(",").map((s) => s.trim().toUpperCase()).filter((s) => /^[A-Z0-9]{4,30}$/.test(s)))].slice(0, 100);
  if (!syms.length) return { ok: true, asOf: nowSeconds(), quotes: {} };
  const key = syms.join(","), cached = quoteBatchMem.get(key);
  if (cached && Date.now() - cached.savedAt < 2e3) return structuredClone(cached.value);
  if (quoteBatchPending.has(key)) return structuredClone(await quoteBatchPending.get(key));
  const work = (async () => {
    let rows = null;
    try {
      const res = await fetch(`https://data-api.binance.vision/api/v3/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(syms))}`, { signal: AbortSignal.timeout(8e3) });
      if (res.ok) { const body = await res.json(); if (Array.isArray(body)) rows = body; }
    } catch {}
    if (!rows) {
      const all = await fetchJSON("https://data-api.binance.vision/api/v3/ticker/24hr", { timeout: 1e4 });
      const want = new Set(syms);
      rows = Array.isArray(all) ? all.filter((x) => want.has(x?.symbol)) : [];
    }
    const quotes = {};
    for (const x of rows) {
      const price = finite(x?.lastPrice);
      if (!x?.symbol || price === null) continue;
      quotes[x.symbol] = {
        price,
        change: finite(x.priceChange),
        changePercent: finite(x.priceChangePercent),
        open: finite(x.openPrice),
        high: finite(x.highPrice),
        low: finite(x.lowPrice),
        prevClose: finite(x.prevClosePrice),
        volume: finite(x.volume),
        provider:"binance",symbol:x.symbol,time:finite(x.closeTime)===null?null:Math.floor(Number(x.closeTime)/1000)
      };
    }
    const value = { ok: true, asOf: nowSeconds(), quotes };
    quoteBatchMem.set(key, { savedAt: Date.now(), value });
    if (quoteBatchMem.size > 32) quoteBatchMem.delete(quoteBatchMem.keys().next().value);
    return value;
  })().finally(() => { if (quoteBatchPending.get(key) === work) quoteBatchPending.delete(key); });
  quoteBatchPending.set(key, work);
  return structuredClone(await work);
}

function reply(res,status,value){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(value));}
