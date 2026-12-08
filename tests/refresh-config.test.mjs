import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { DEFAULT_REFRESH_SECONDS, validateRefreshSeconds, parseStartupCliOptions, createRefreshController } from '../refresh-config.mjs';
import { setGlobalRefreshSeconds, getGlobalRefreshSeconds, effectiveRefreshSeconds } from '../prototype/refresh-policy.js';

test('validateRefreshSeconds defaults to 30s, permits 0 (pause) and 1..3600s, and rejects invalid inputs', () => {
  assert.equal(DEFAULT_REFRESH_SECONDS, 30);
  assert.equal(validateRefreshSeconds(30), 30);
  assert.equal(validateRefreshSeconds('1'), 1);
  assert.equal(validateRefreshSeconds(0), 0);
  assert.equal(validateRefreshSeconds(3600), 3600);
  for (const bad of [true, false, null, '', 'abc', -1, 0.5, 3601, Infinity, NaN]) {
    assert.throws(() => validateRefreshSeconds(bad), e => e.code === 'INVALID_REFRESH');
  }
});

test('parseStartupCliOptions reads --refresh-seconds, -r, GUANLAN_REFRESH_SECONDS, and --port', () => {
  assert.deepEqual(parseStartupCliOptions([], {}), { refreshSeconds: 30, port: 4173 });
  assert.deepEqual(parseStartupCliOptions(['--refresh-seconds', '3', '--port', '4180'], {}), { refreshSeconds: 3, port: 4180 });
  assert.deepEqual(parseStartupCliOptions(['--refresh-seconds=0', '--port=9000'], { GUANLAN_REFRESH_SECONDS: '15' }), { refreshSeconds: 0, port: 9000 });
  assert.deepEqual(parseStartupCliOptions([], { GUANLAN_REFRESH_SECONDS: '5', PORT: '4200' }), { refreshSeconds: 5, port: 4200 });
});

test('createRefreshController handles GET and POST /api/settings/refresh and effectiveRefreshSeconds scales cleanly', async () => {
  const seen = [];
  const ctrl = createRefreshController({ initialSeconds: 30, onChange: s => seen.push(s) });
  const call = async (method, body) => {
    let status = 0;
    let payload = '';
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    req.method = method;
    req.destroy = () => {};
    const res = { writeHead(s) { status = s; }, end(b) { payload = b; } };
    const handled = await ctrl.handle(req, res, new URL('http://127.0.0.1:4173/api/settings/refresh'));
    return { handled, status, json: JSON.parse(payload) };
  };

  const init = await call('GET');
  assert.equal(init.status, 200);
  assert.equal(init.json.refreshSeconds, 30);

  const updated = await call('POST', { refreshSeconds: 3 });
  assert.equal(updated.status, 200);
  assert.equal(updated.json.refreshSeconds, 3);
  assert.deepEqual(seen, [3]);

  const bad = await call('POST', { refreshSeconds: -5 });
  assert.equal(bad.status, 400);
  assert.equal(ctrl.get(), 3);

  try {
    setGlobalRefreshSeconds(3);
    assert.equal(getGlobalRefreshSeconds(), 3);
    assert.equal(effectiveRefreshSeconds('binance'), 5);
    assert.equal(effectiveRefreshSeconds('yahoo'), 60);
    assert.equal(effectiveRefreshSeconds('eastmoney'), 30, 'Eastmoney retains 30s anti-ban floor');
    setGlobalRefreshSeconds(0);
    assert.equal(effectiveRefreshSeconds('binance'), Infinity);
  } finally {
    setGlobalRefreshSeconds(null);
  }
});
