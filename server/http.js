export class HttpError extends Error {
  constructor(status, message, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export function fail(status, message, data) {
  throw new HttpError(status, message, data);
}

export class Router {
  constructor() {
    this.routes = [];
  }
  add(method, path, handler, opts = {}) {
    const keys = [];
    const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '/?$');
    this.routes.push({ method, re, keys, handler, opts });
  }
  get(p, h, o) { this.add('GET', p, h, o); }
  post(p, h, o) { this.add('POST', p, h, o); }
  put(p, h, o) { this.add('PUT', p, h, o); }
  patch(p, h, o) { this.add('PATCH', p, h, o); }
  delete(p, h, o) { this.add('DELETE', p, h, o); }
  match(method, path) {
    for (const r of this.routes) {
      if (r.method !== method) continue;
      const m = r.re.exec(path);
      if (m) return { route: r, params: Object.fromEntries(r.keys.map((k, i) => [k, safeDecode(m[i + 1])])) };
    }
    return null;
  }
}

const safeDecode = (v) => { try { return decodeURIComponent(v); } catch { return v; } };

export function readBody(req, limit = 1e6) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let over = false;
    const chunks = [];
    req.on('data', (c) => {
      if (over) return; // keep draining so the client still receives the 413 answer
      size += c.length;
      if (size > limit) {
        over = true;
        chunks.length = 0;
        reject(new HttpError(413, 'Upload is too large.'));
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function sendJson(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = safeDecode(part.slice(i + 1).trim());
  }
  return out;
}

export const int = (v) => (v == null || v === '' ? null : Number.isFinite(+v) ? Math.trunc(+v) : null);
export const num = (v, d = 0) => (v == null || v === '' || !Number.isFinite(+v) ? d : +v);
export const str = (v, max = 2000) => {
  if (v == null) return null;
  // Objects and lists are not text; String() would save them as "[object Object]".
  if (typeof v === 'object') fail(400, 'Please send text here, not a list or an object.');
  return String(v).trim().slice(0, max) || null;
};

// A list of record ids from a request body; anything else becomes an empty list.
export const intList = (v, max = 5000) => (Array.isArray(v) ? v.map(int).filter(Boolean).slice(0, max) : []);

// ISO date-time from a query or body value, or a 400 if it is not a real date.
export function dateParam(v, label = 'date') {
  if (v == null || v === '') return null;
  const d = new Date(v);
  if (isNaN(d)) fail(400, `The ${label} is not a valid date.`);
  return d;
}

// Client IP. Behind a reverse proxy set TRUST_PROXY=1 so rate limits see the real visitor.
export function clientIp(req) {
  return (process.env.TRUST_PROXY === '1' && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '';
}
