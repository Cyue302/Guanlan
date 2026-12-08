export function readProfileUser(html) {
  const match = /\bvar\s+user\s*=\s*\{/.exec(html);
  if (!match) return null;
  const start = html.indexOf('{', match.index);
  let depth = 0, string = false, escape = false;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (string) { if (escape) escape = false; else if (c === '\\') escape = true; else if (c === '"') string = false; continue; }
    if (c === '"') string = true;
    else if (c === '{') depth++;
    else if (c === '}' && !--depth) {
      try { const u = JSON.parse(html.slice(start, i + 1));return u&&typeof u==='object'&&!Array.isArray(u)?u:null; } catch { return null; }
    }
  }
  return null;
}

export function parseUserProfile(html){const u=readProfileUser(html);return u&&typeof u.username==='string'&&u.username&&typeof u.auth_token==='string'&&u.auth_token&&!u.auth_token.startsWith('unauthorized')?u:null;}

