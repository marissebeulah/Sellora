import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { Router, HttpError, fail, readBody, sendJson, parseCookies, clientIp } from './http.js';
import { get, run } from './db.js';
import { tokenId } from './auth.js';
import { can } from './perm.js';
import { getSettings } from './settings.js';
import { config } from './config.js';
import { DEMO, withDemoCopy } from './demo.js';
import { nowIso } from './time.js';
import { handleForm } from './forms.js';
import authRoutes, { MFA_ROLES, setSessionCookie } from './routes/auth.js';
import leadRoutes from './routes/leads.js';
import dialerRoutes from './routes/dialer.js';
import dealRoutes from './routes/deals.js';
import salesRoutes from './routes/sales.js';
import adminRoutes from './routes/admin.js';

const PUBLIC = path.join(config.root, 'public');
// Browser libraries served straight from node_modules, one fixed path each (nothing else there is reachable).
const VENDOR = { '/vendor/motion.js': path.join(config.root, 'node_modules', 'motion', 'dist', 'motion.js') };
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const PASSIVE = new Set(['/api/events', '/api/notifications', '/api/dial-requests', '/api/phone-linked']);

function authenticate(ctx, opts, pathname) {
  const sid = parseCookies(ctx.req.headers.cookie).sid;
  if (!sid) fail(401, 'Please sign in.');
  const sess = get('SELECT * FROM sessions WHERE id=?', tokenId(sid));
  if (!sess) fail(401, 'Please sign in.');
  const user = get('SELECT * FROM users WHERE id=? AND tenant_id=?', sess.user_id, sess.tenant_id);
  if (!user || !user.active) {
    run('DELETE FROM sessions WHERE id=?', sess.id);
    fail(401, 'Please sign in.');
  }
  const settings = getSettings(user.tenant_id);
  if (Date.now() - Date.parse(sess.last_seen_at) > settings.session_timeout_min * 60e3) {
    run('DELETE FROM sessions WHERE id=?', sess.id);
    setSessionCookie(ctx.res, '', 0);
    fail(401, 'You were signed out after a period of inactivity. Please sign in again.', { timeout: true });
  }
  if (!sess.mfa_ok && !opts.mfaStep) fail(401, 'Enter the 6-digit code from your authenticator app.', { mfa_required: true });
  const setupRequired = config.require2fa && MFA_ROLES.includes(user.role) && !user.totp_enabled;
  if (setupRequired && !opts.allowSetup) fail(403, 'Set up two-factor login before continuing.', { setup_2fa: true });
  if (user.must_change_password && !opts.allowSetup && !opts.mfaStep) fail(403, 'Please change your temporary password first.', { change_password: true });
  if (!PASSIVE.has(pathname) && Date.now() - Date.parse(sess.last_seen_at) > 20e3) run('UPDATE sessions SET last_seen_at=? WHERE id=?', nowIso(), sess.id);
  Object.assign(ctx, { session: { ...sess, mfa_setup_required: setupRequired }, user, tenantId: user.tenant_id, role: user.role, settings });
}

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  if (config.env === 'live') res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}

function serveStatic(req, res, pathname) {
  let p = pathname === '/' ? '/index.html' : pathname;
  const file = Object.hasOwn(VENDOR, p) ? VENDOR[p] : path.normalize(path.join(PUBLIC, p));
  if (!(file.startsWith(PUBLIC) || Object.hasOwn(VENDOR, p)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('Not found');
  }
  if (DEMO && p === '/index.html') {
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
    return res.end(fs.readFileSync(file, 'utf8').replace('</head>', '  <meta name="sellora-demo" content="1">\n</head>'));
  }
  const ext = path.extname(file);
  // Browsers re-check every file on each load (cheap 304s), so an update never mixes old and new scripts.
  const mtime = new Date(Math.floor(fs.statSync(file).mtimeMs / 1000) * 1000);
  const since = Date.parse(req.headers['if-modified-since'] || '');
  const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'Last-Modified': mtime.toUTCString() };
  if (since && since >= +mtime) { res.writeHead(304, headers); return res.end(); }
  res.writeHead(200, headers);
  fs.createReadStream(file).pipe(res);
}

export function createApp() {
  const r = new Router();
  [authRoutes, leadRoutes, dialerRoutes, dealRoutes, salesRoutes, adminRoutes].forEach((f) => f(r));

  const handle = async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;
    try {
      if (pathname.startsWith('/f/')) return await handleForm(req, res, url);
      securityHeaders(res);
      if (!pathname.startsWith('/api/')) return serveStatic(req, res, pathname);

      const m = r.match(req.method, pathname);
      if (!m) fail(404, 'Not found.');
      const opts = m.route.opts;
      const ip = clientIp(req);
      const ctx = { req, res, params: m.params, query: Object.fromEntries(url.searchParams), body: {}, ip };
      if (req.method !== 'GET') {
        // CSRF guard: browsers cannot add this header cross-site without CORS permission.
        if (req.headers['x-sellora'] !== '1') fail(403, 'Request blocked.');
        const raw = await readBody(req, opts.limit || 2e6);
        if (raw) {
          try { ctx.body = JSON.parse(raw); } catch { fail(400, 'Bad request body.'); }
        }
        if (typeof ctx.body !== 'object' || ctx.body === null) ctx.body = {};
      }
      if (!opts.public) authenticate(ctx, opts, pathname);
      if (opts.perm) {
        const perms = [opts.perm].flat();
        if (!perms.some((p) => can(ctx.role, p))) fail(403, 'Your role is not allowed to do this.');
      }
      const out = await m.route.handler(ctx);
      if (!res.headersSent && !res.writableEnded) sendJson(res, 200, out ?? { ok: true });
    } catch (e) {
      if (res.headersSent) return res.end();
      if (e instanceof HttpError) sendJson(res, e.status, { error: e.message, ...(e.data || {}) });
      else {
        console.error(new Date().toISOString(), req.method, pathname, e);
        sendJson(res, 500, { error: 'Something went wrong on our side. Please try again.' });
      }
    }
  };
  return http.createServer((req, res) => (DEMO ? withDemoCopy(req, res, clientIp(req), () => handle(req, res)) : handle(req, res)));
}
