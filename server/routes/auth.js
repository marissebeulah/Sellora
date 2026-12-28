import { get, run, all, insert } from '../db.js';
import { fail, str } from '../http.js';
import { hashPassword, verifyPassword, passwordProblem, newToken, tokenId, newTotpSecret, verifyTotp } from '../auth.js';
import { permissionsFor, ROLE_NAMES } from '../perm.js';
import { audit } from '../core.js';
import { subscribe } from '../events.js';
import { nowIso } from '../time.js';
import { config } from '../config.js';
import { DEMO } from '../demo.js';
import { getSettings, STAGES } from '../settings.js';
import { dispositionsFor } from '../dialer.js';

const attempts = new Map(); // key -> {n, until, last}
const DUMMY_HASH = hashPassword('timing-equaliser-1');

function limited(key) {
  const a = attempts.get(key);
  return a && a.until > Date.now();
}
function failed(key, max = 5) {
  const now = Date.now();
  if (attempts.size > 10000) for (const [k, v] of attempts) if (v.until < now && v.last < now - 15 * 60e3) attempts.delete(k);
  const a = attempts.get(key) || { n: 0, until: 0, last: 0 };
  if (a.last < now - 15 * 60e3) a.n = 0; // failures older than 15 minutes no longer count
  a.n++;
  a.last = now;
  if (a.n >= max) { a.until = now + 15 * 60e3; a.n = 0; }
  attempts.set(key, a);
}

export const MFA_ROLES = ['owner', 'admin'];

export function setSessionCookie(res, token, maxAgeSec) {
  const secure = config.env === 'live' ? '; Secure' : '';
  res.appendHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}${secure}`);
}

function meView(ctx) {
  const u = ctx.user;
  const tenant = get('SELECT id, name, slug FROM tenants WHERE id=?', ctx.tenantId);
  const s = getSettings(ctx.tenantId);
  return {
    user: { id: u.id, name: u.name, email: u.email, role: u.role, role_name: ROLE_NAMES[u.role], totp_enabled: !!u.totp_enabled, must_change_password: !!u.must_change_password },
    tenant,
    permissions: permissionsFor(u.role),
    mfa_setup_required: ctx.session.mfa_setup_required,
    env: DEMO ? 'demo' : config.env,
    settings: {
      stages: s.stages, lead_sources: s.lead_sources, lost_reasons: s.lost_reasons, not_interested_reasons: s.not_interested_reasons,
      industries: s.industries, calling_hours: s.calling_hours, max_attempts: s.max_attempts, vat_pct: s.vat_pct,
      prices_include_vat: s.prices_include_vat, recheck_days: s.recheck_days, stuck_days: s.stuck_days, session_timeout_min: s.session_timeout_min,
    },
    stage_rules: STAGES.map(({ key, requires }) => ({ key, requires })),
    dispositions: dispositionsFor(ctx.tenantId),
  };
}

export default function (r) {
  r.post('/api/auth/login', (ctx) => {
    const email = String(ctx.body.email || '').trim().toLowerCase();
    const key = email + '|' + ctx.ip;
    const ipKey = 'ip|' + ctx.ip;
    if (limited(key) || limited(ipKey)) fail(429, 'Too many failed attempts. Try again in 15 minutes.');
    const u = get('SELECT * FROM users WHERE lower(email)=?', email);
    // Always run the password check so the response time does not reveal which emails exist.
    const ok = verifyPassword(ctx.body.password, u ? u.password_hash : DUMMY_HASH) && !!u;
    const log = (success, reason) =>
      insert('login_history', { tenant_id: u?.tenant_id, user_id: u?.id, email, success: success ? 1 : 0, reason, ip: ctx.ip, user_agent: str(ctx.req.headers['user-agent'], 300), at: nowIso() });
    if (!ok) { failed(key); failed(ipKey, 30); log(false, u ? 'bad_password' : 'unknown_email'); fail(401, 'Wrong email or password.'); }
    if (!u.active) { log(false, 'disabled'); fail(403, 'This account is disabled. Ask the Owner.'); }
    attempts.delete(key);
    const token = newToken();
    const ua = String(ctx.req.headers['user-agent'] || '');
    const t = nowIso();
    insert('sessions', {
      id: tokenId(token), user_id: u.id, tenant_id: u.tenant_id, created_at: t, last_seen_at: t, ip: ctx.ip,
      user_agent: ua.slice(0, 300), is_mobile: /Android|iPhone|iPad|Mobile/i.test(ua) ? 1 : 0, mfa_ok: u.totp_enabled ? 0 : 1,
    });
    log(true, u.totp_enabled ? 'password_ok_awaiting_2fa' : 'ok');
    run('UPDATE users SET last_login_at=? WHERE id=?', t, u.id);
    setSessionCookie(ctx.res, token, 60 * 60 * 24 * 14);
    return { ok: true, mfa_required: !!u.totp_enabled };
  }, { public: true });

  r.post('/api/auth/mfa', (ctx) => {
    const key = 'mfa|' + ctx.user.id;
    if (limited(key)) fail(429, 'Too many wrong codes. Try again in 15 minutes.');
    if (!verifyTotp(ctx.user.totp_secret, ctx.body.code)) { failed(key); fail(401, 'That code is not right. Check the time on your phone and try again.'); }
    run('UPDATE sessions SET mfa_ok=1 WHERE id=?', ctx.session.id);
    insert('login_history', { tenant_id: ctx.tenantId, user_id: ctx.user.id, email: ctx.user.email, success: 1, reason: '2fa_ok', ip: ctx.ip, user_agent: str(ctx.req.headers['user-agent'], 300), at: nowIso() });
    return { ok: true };
  }, { mfaStep: true });

  r.post('/api/auth/logout', (ctx) => {
    run('DELETE FROM sessions WHERE id=?', ctx.session.id);
    setSessionCookie(ctx.res, '', 0);
    return { ok: true };
  }, { mfaStep: true, allowSetup: true });

  r.get('/api/auth/me', (ctx) => meView(ctx), { allowSetup: true });

  r.post('/api/auth/password', (ctx) => {
    if (!verifyPassword(ctx.body.current, ctx.user.password_hash)) fail(400, 'Your current password is wrong.');
    const p = passwordProblem(ctx.body.password);
    if (p) fail(400, p);
    run('UPDATE users SET password_hash=?, must_change_password=0, updated_at=? WHERE id=?', hashPassword(ctx.body.password), nowIso(), ctx.user.id);
    run('DELETE FROM sessions WHERE user_id=? AND id<>?', ctx.user.id, ctx.session.id);
    audit(ctx, 'user', ctx.user.id, 'password_change');
    return { ok: true };
  }, { allowSetup: true });

  r.post('/api/auth/2fa/setup', (ctx) => {
    if (ctx.user.totp_enabled) fail(400, 'Two-factor login is already on.');
    const secret = newTotpSecret();
    run('UPDATE users SET totp_secret=? WHERE id=?', secret, ctx.user.id);
    const tenant = get('SELECT name FROM tenants WHERE id=?', ctx.tenantId);
    const label = encodeURIComponent(`Sellora (${tenant.name}):${ctx.user.email}`);
    return { secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=Sellora&digits=6&period=30` };
  }, { allowSetup: true });

  r.post('/api/auth/2fa/enable', (ctx) => {
    const u = get('SELECT totp_secret FROM users WHERE id=?', ctx.user.id);
    if (!u.totp_secret || !verifyTotp(u.totp_secret, ctx.body.code)) fail(400, 'That code is not right. Try the newest code in your app.');
    run('UPDATE users SET totp_enabled=1 WHERE id=?', ctx.user.id);
    run('UPDATE sessions SET mfa_ok=1 WHERE id=?', ctx.session.id);
    audit(ctx, 'user', ctx.user.id, '2fa_enabled');
    return { ok: true };
  }, { allowSetup: true });

  r.post('/api/auth/2fa/disable', (ctx) => {
    if (MFA_ROLES.includes(ctx.role) && config.env === 'live') fail(403, 'Two-factor login is required for your role.');
    if (!verifyPassword(ctx.body.password, ctx.user.password_hash)) fail(400, 'Your password is wrong.');
    run('UPDATE users SET totp_enabled=0, totp_secret=NULL WHERE id=?', ctx.user.id);
    audit(ctx, 'user', ctx.user.id, '2fa_disabled');
    return { ok: true };
  });

  r.get('/api/events', (ctx) => {
    const sid = ctx.session.id, timeoutMs = ctx.settings.session_timeout_min * 60e3;
    subscribe(ctx.user.id, ctx.req, ctx.res, () => {
      const s = get('SELECT s.last_seen_at, u.active FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=?', sid);
      return !!(s && s.active && Date.now() - Date.parse(s.last_seen_at) <= timeoutMs);
    });
  });

  r.get('/api/notifications', (ctx) => ({
    items: all('SELECT * FROM notifications WHERE tenant_id=? AND user_id=? ORDER BY id DESC LIMIT 50', ctx.tenantId, ctx.user.id),
    unread: get('SELECT COUNT(*) n FROM notifications WHERE tenant_id=? AND user_id=? AND read_at IS NULL', ctx.tenantId, ctx.user.id).n,
  }));

  r.post('/api/notifications/read', (ctx) => {
    run('UPDATE notifications SET read_at=? WHERE tenant_id=? AND user_id=? AND read_at IS NULL', nowIso(), ctx.tenantId, ctx.user.id);
    return { ok: true };
  });

  // "Dial on my phone": the desktop pushes a call; the agent's logged-in phone shows a tap-to-call card.
  r.get('/api/dial-requests', (ctx) =>
    all("SELECT * FROM dial_requests WHERE tenant_id=? AND user_id=? AND status='pending' AND created_at>? ORDER BY id DESC LIMIT 5",
      ctx.tenantId, ctx.user.id, new Date(Date.now() - 30 * 60e3).toISOString()));

  r.post('/api/dial-requests/:id/done', (ctx) => {
    run("UPDATE dial_requests SET status='done' WHERE id=? AND tenant_id=? AND user_id=?", ctx.params.id, ctx.tenantId, ctx.user.id);
    return { ok: true };
  });

  r.get('/api/phone-linked', (ctx) => {
    const cut = new Date(Date.now() - ctx.settings.session_timeout_min * 60e3).toISOString();
    return { linked: !!get('SELECT 1 FROM sessions WHERE user_id=? AND is_mobile=1 AND mfa_ok=1 AND last_seen_at>?', ctx.user.id, cut) };
  });

}
