import {quoteForChart} from './price-basis.js';
import { normalizeTimeframe, TIMEFRAME_SECONDS } from './timeframes.js';

const FIXED_BUCKET_TIMEFRAMES = new Set(['1m', '3m', '5m', '10m', '15m', '30m', '1h', '4h', '3d']);

function calendarPartsInZone(epochSec, timeZone) {
  const tz = timeZone || 'UTC';
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    });
    const map = {};
    for (const part of fmt.formatToParts(new Date(epochSec * 1000))) {
      if (part.type !== 'literal') map[part.type] = part.value;
    }
    const year = Number(map.year);
    const month = Number(map.month);
    const day = Number(map.day);
    if (Number.isInteger(year) && Number.isInteger(month) && Number.isInteger(day)) {
      return { year, month, day };
    }
  } catch {
    // Fall back to UTC if an unknown IANA timezone string is supplied.
  }
  const d = new Date(epochSec * 1000);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

function calendarBucketKey(epochSec, tf, timeZone) {
  const { year, month, day } = calendarPartsInZone(epochSec, timeZone);
  if (tf === '1d') {
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  if (tf === '1w') {
    const utcMidnight = Date.UTC(year, month - 1, day);
    const dow = (new Date(utcMidnight).getUTCDay() + 6) % 7;
    const mon = new Date(utcMidnight - dow * 86400000);
    return `${mon.getUTCFullYear()}-${String(mon.getUTCMonth() + 1).padStart(2, '0')}-${String(mon.getUTCDate()).padStart(2, '0')}`;
  }
  if (tf === '1mo') {
    return `${year}-${String(month).padStart(2, '0')}`;
  }
  if (tf === '3mo') {
    const qStart = Math.floor((month - 1) / 3) * 3 + 1;
    return `${year}-Q${qStart}`;
  }
  if (tf === '6mo') {
    const hStart = month <= 6 ? 1 : 7;
    return `${year}-H${hStart}`;
  }
  if (tf === '1y') {
    return `${year}`;
  }
  return `${epochSec}`;
}

/**
 * Derive the live display candle from the latest authoritative bar and a fresher live quote,
 * without mutating the underlying historical OHLCV snapshot array.
 */
export function deriveLiveCandleFromQuote(lastBar, quote, timeframe = '1h', timeZone = 'UTC') {
  if (!lastBar || !['time', 'open', 'high', 'low', 'close'].every(k => Number.isFinite(lastBar[k]))) {
    return { bar: lastBar || null, changed: false, isNewBucket: false };
  }
  const price = Number(quote?.price);
  const quoteTime = Number(quote?.time);
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(quoteTime) || quoteTime < lastBar.time) {
    return { bar: lastBar, changed: false, isNewBucket: false };
  }

  const tf = normalizeTimeframe(timeframe || '1h');
  let sameBucket = false;
  if (FIXED_BUCKET_TIMEFRAMES.has(tf)) {
    const step = TIMEFRAME_SECONDS[tf] || 60;
    sameBucket = quoteTime < lastBar.time + step;
  } else {
    const lastKey = calendarBucketKey(lastBar.time, tf, timeZone);
    const quoteKey = calendarBucketKey(quoteTime, tf, timeZone);
    sameBucket = quoteKey === lastKey;
  }

  if (sameBucket) {
    const high = Math.max(lastBar.high, price);
    const low = Math.min(lastBar.low, price);
    const changed = price !== lastBar.close || high !== lastBar.high || low !== lastBar.low;
    if (!changed) return { bar: lastBar, changed: false, isNewBucket: false };
    return {
      bar: { ...lastBar, high, low, close: price },
      changed: true,
      isNewBucket: false,
    };
  }

  // A quote does not establish a new candle's open, extrema or volume.
  // Ask for an authoritative bar instead of inventing a candle at a guessed boundary.
  return { bar: lastBar, changed: false, isNewBucket: true };
}

/**
 * Return a display bar array whose tail reflects a fresher live quote while leaving
 * historical bars untouched.
 */
export function projectDisplayBars(bars, sourceData, timeframe = '1h') {
  if (!Array.isArray(bars) || !bars.length) return [];
  const quote = quoteForChart(sourceData?.quote,sourceData?.source?.priceBasis);
  if (!quote||quote.provider&&sourceData?.source?.id&&quote.provider!==sourceData.source.id) return bars;
  const { bar, changed, isNewBucket } = deriveLiveCandleFromQuote(
    bars.at(-1),
    quote,
    timeframe || sourceData?.timeframe || '1h',
    sourceData?.source?.timezone || 'UTC',
  );
  if (!changed || !bar) return bars;
  return isNewBucket ? [...bars, bar] : [...bars.slice(0, -1), bar];
}
