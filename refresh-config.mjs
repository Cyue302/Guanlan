export const DEFAULT_REFRESH_SECONDS = 30;

export function validateRefreshSeconds(value) {
  if (typeof value === 'boolean' || value === null || value === '') {
    throw Object.assign(new Error('刷新间隔必须是 0（暂停）或 1–3600 秒之间的数字'), { code: 'INVALID_REFRESH', status: 400 });
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw Object.assign(new Error('刷新间隔必须是有限数字'), { code: 'INVALID_REFRESH', status: 400 });
  }
  if (parsed === 0) return 0;
  if (parsed < 1 || parsed > 3600) {
    throw Object.assign(new Error('刷新间隔必须是 0（暂停）或 1–3600 秒之间'), { code: 'INVALID_REFRESH', status: 400 });
  }
  return Math.round(parsed * 1000) / 1000;
}

export function parseStartupCliOptions(argv = process.argv.slice(2), env = process.env) {
  let rawRefresh = env.GUANLAN_REFRESH_SECONDS;
  let rawPort = env.PORT;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i] || '');
    if (arg === '--refresh-seconds' || arg === '-r') {
      rawRefresh = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--refresh-seconds=')) {
      rawRefresh = arg.slice('--refresh-seconds='.length);
    } else if (arg === '--port' || arg === '-p') {
      rawPort = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--port=')) {
      rawPort = arg.slice('--port='.length);
    }
  }
  const refreshSeconds = rawRefresh !== undefined && String(rawRefresh).trim() !== ''
    ? validateRefreshSeconds(rawRefresh)
    : DEFAULT_REFRESH_SECONDS;
  const port = rawPort !== undefined && String(rawPort).trim() !== '' ? Number(rawPort) : 4173;
  return { refreshSeconds, port: Number.isInteger(port) && port >= 0 && port <= 65535 ? port : 4173 };
}

function readJsonBody(req, limitBytes = 16384) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', chunk => {
      total += chunk.length;
      if (total > limitBytes) {
        reject(Object.assign(new Error('请求体过大'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(Object.assign(new Error('JSON 格式无效'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

export function createRefreshController({ initialSeconds = DEFAULT_REFRESH_SECONDS, onChange = () => {} } = {}) {
  let current = validateRefreshSeconds(initialSeconds);
  const reply = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(JSON.stringify(body));
  };
  return {
    get: () => current,
    set(nextValue) {
      current = validateRefreshSeconds(nextValue);
      onChange(current);
      return current;
    },
    async handle(req, res, url) {
      if (url.pathname !== '/api/settings/refresh') return false;
      if (req.method === 'GET') {
        reply(res, 200, { ok: true, refreshSeconds: current, defaultRefreshSeconds: DEFAULT_REFRESH_SECONDS });
        return true;
      }
      if (req.method === 'POST') {
        try {
          const body = await readJsonBody(req);
          const updated = this.set(body?.refreshSeconds);
          reply(res, 200, { ok: true, refreshSeconds: updated, defaultRefreshSeconds: DEFAULT_REFRESH_SECONDS });
        } catch (err) {
          reply(res, err.status || 400, { ok: false, error: { code: err.code || 'INVALID_REFRESH', message: err.message || '刷新参数无效' } });
        }
        return true;
      }
      reply(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 GET 或 POST' } });
      return true;
    },
  };
}
