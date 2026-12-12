import fs from 'node:fs';
import path from 'node:path';
import { all, get, run, insert, update, tx } from '../db.js';
import { config } from '../config.js';
import { fail, str, int, num } from '../http.js';
import { stamp, audit, getRow, activeUser, pageParams, notify } from '../core.js';
import { need, ROLES, ROLE_NAMES } from '../perm.js';
import { hashPassword, passwordProblem, randomPassword } from '../auth.js';
import { getSettings, saveSettings, CUSTOM_ACTIONS, OPEN_STAGES, STAGE_KEYS } from '../settings.js';
import { dispositionsFor, agentStats } from '../dialer.js';
import { toCsv } from '../csv.js';
import { nowIso, monthStart, yearStart, dayStart, manilaDate, addDays, addMinutes } from '../time.js';
import { normalizePH } from '../phone.js';

const ownerOnly = (ctx) => { if (ctx.role !== 'owner') fail(403, 'Only the Owner can do this.'); };

const ARCHIVABLE = {
  lead: { table: 'leads', label: 't.name' }, company: { table: 'companies', label: 't.name' }, contact: { table: 'contacts', label: 't.name' },
  deal: { table: 'deals', label: 't.title' }, product: { table: 'products', label: 't.name' }, campaign: { table: 'campaigns', label: 't.name' },
  script: { table: 'scripts', label: 't.name' }, call_list: { table: 'call_lists', label: 't.name' }, sale: { table: 'sales', label: "'Sale #' || t.id" },
  activity: { table: 'activities', label: "COALESCE(t.subject, t.type)" },
};

export function dashboard(ctx) {
  const s = ctx.settings;
  const T = ctx.tenantId;
  const m0 = monthStart().toISOString(), m1 = monthStart(new Date(), 1).toISOString(), m2 = monthStart(new Date(), 2).toISOString();
  const y0 = yearStart().toISOString(), y1 = yearStart(new Date(), 1).toISOString();
  const wonSum = (a, b) => get("SELECT COALESCE(SUM(value),0) v, COUNT(*) n FROM deals WHERE tenant_id=? AND stage='won' AND archived_at IS NULL AND won_at>=? AND won_at<?", T, a, b);
  const month = wonSum(m0, m1), year = wonSum(y0, y1);
  const OS = OPEN_STAGES.map(() => '?').join(',');
  const pipeline = s.stages.filter((st) => OPEN_STAGES.includes(st.key)).map((st) => {
    const r = get('SELECT COUNT(*) n, COALESCE(SUM(value),0) v, COALESCE(SUM(value*probability/100.0),0) w FROM deals WHERE tenant_id=? AND stage=? AND archived_at IS NULL', T, st.key);
    return { key: st.key, name: st.name, count: r.n, value: r.v, weighted: r.w };
  });
  const md = (d) => manilaDate(d);
  const closing = (a, b) => get(`SELECT COUNT(*) n, COALESCE(SUM(value),0) v, COALESCE(SUM(value*probability/100.0),0) w FROM deals WHERE tenant_id=? AND archived_at IS NULL AND stage IN (${OS}) AND expected_close>=? AND expected_close<?`, T, ...OPEN_STAGES, md(a), md(b));
  const now = nowIso();
  const stuckCut = addDays(new Date(), -s.stuck_days).toISOString();
  const stuck = all(`SELECT d.id, d.title, d.stage, d.value, u.name AS owner_name, CAST(julianday('now')-julianday(d.stage_changed_at) AS INTEGER) days FROM deals d LEFT JOIN users u ON u.id=d.owner_id WHERE d.tenant_id=? AND d.archived_at IS NULL AND d.stage IN (${OS}) AND d.stage_changed_at<? ORDER BY d.stage_changed_at LIMIT 30`, T, ...OPEN_STAGES, stuckCut);
  const overdueDeals = all(`SELECT d.id, d.title, d.next_step, d.next_step_due, u.name AS owner_name FROM deals d LEFT JOIN users u ON u.id=d.owner_id WHERE d.tenant_id=? AND d.archived_at IS NULL AND d.stage IN (${OS}) AND d.next_step_due<? ORDER BY d.next_step_due LIMIT 30`, T, ...OPEN_STAGES, now);
  const overdueTasks = all(`SELECT a.id, a.type, a.subject, a.due_at, a.deal_id, a.lead_id, u.name AS owner_name, (a.type='call' AND a.due_at<?) AS late_callback FROM activities a LEFT JOIN users u ON u.id=a.owner_id WHERE a.tenant_id=? AND a.done=0 AND a.archived_at IS NULL AND a.due_at<? ORDER BY a.due_at LIMIT 30`, addMinutes(new Date(), -60).toISOString(), T, now);
  const approvals = all("SELECT d.id, d.title, d.value, u.name AS owner_name, (SELECT MAX(discount_pct) FROM deal_lines dl WHERE dl.deal_id=d.id) max_discount FROM deals d LEFT JOIN users u ON u.id=d.owner_id WHERE d.tenant_id=? AND d.discount_status='pending' AND d.archived_at IS NULL", T);
  const paymentChecks = all('SELECT s.id, s.total, s.sale_date, c.name AS company_name, u.name AS salesperson_name FROM sales s LEFT JOIN companies c ON c.id=s.company_id LEFT JOIN users u ON u.id=s.salesperson_id WHERE s.tenant_id=? AND s.verified=0 AND s.archived_at IS NULL ORDER BY s.sale_date', T);
  const sources = all(
    `SELECT COALESCE(source,'(none)') source, COUNT(*) leads, SUM(CASE WHEN status='converted' OR deal_id IS NOT NULL THEN 1 ELSE 0 END) converted
     FROM leads WHERE tenant_id=? AND archived_at IS NULL AND created_at>=? AND created_at<? GROUP BY COALESCE(source,'(none)') ORDER BY leads DESC`, T, m0, m1)
    .map((r) => ({ ...r, rate: r.leads ? Math.round((100 * r.converted) / r.leads) : 0 }));
  const teams = all(
    `SELECT COALESCE(p.developer_team,'Other') team, SUM(dl.quantity) units, SUM(dl.line_total) revenue FROM deal_lines dl JOIN deals d ON d.id=dl.deal_id JOIN products p ON p.id=dl.product_id
     WHERE dl.tenant_id=? AND d.stage='won' AND d.archived_at IS NULL AND d.won_at>=? AND d.won_at<? GROUP BY COALESCE(p.developer_team,'Other') ORDER BY revenue DESC`, T, y0, y1);
  const leaderboard = all(
    `SELECT u.id, u.name, u.role,
       (SELECT COUNT(*) FROM activities a WHERE a.tenant_id=u.tenant_id AND a.owner_id=u.id AND a.done=1 AND a.done_at>=? AND a.done_at<?) +
       (SELECT COUNT(*) FROM calls c WHERE c.tenant_id=u.tenant_id AND c.agent_id=u.id AND c.started_at>=? AND c.started_at<?) AS activities,
       (SELECT COUNT(*) FROM deals d WHERE d.tenant_id=u.tenant_id AND d.owner_id=u.id AND d.stage='won' AND d.won_at>=? AND d.won_at<? AND d.archived_at IS NULL) AS won,
       (SELECT COALESCE(SUM(value),0) FROM deals d WHERE d.tenant_id=u.tenant_id AND d.owner_id=u.id AND d.stage='won' AND d.won_at>=? AND d.won_at<? AND d.archived_at IS NULL) AS revenue,
       (SELECT COUNT(*) FROM deals d WHERE d.tenant_id=u.tenant_id AND d.owner_id=u.id AND d.stage='lost' AND d.closed_at>=? AND d.closed_at<? AND d.archived_at IS NULL) AS lost
     FROM users u WHERE u.tenant_id=? AND u.active=1 AND u.role IN ('owner','manager','agent') ORDER BY revenue DESC, won DESC`,
    m0, m1, m0, m1, m0, m1, m0, m1, m0, m1, T)
    .map((r) => ({ ...r, win_rate: r.won + r.lost ? Math.round((100 * r.won) / (r.won + r.lost)) : null }));
  return {
    month: { sales: month.v, deals: month.n, target: s.targets.monthly },
    year: { sales: year.v, deals: year.n, target: s.targets.yearly },
    pipeline,
    pipeline_total: pipeline.reduce((a, p) => a + p.value, 0),
    forecast_total: pipeline.reduce((a, p) => a + p.weighted, 0),
    closing_this_month: closing(monthStart(), monthStart(new Date(), 1)),
    closing_next_month: closing(monthStart(new Date(), 1), monthStart(new Date(), 2)),
    stuck, overdue_deals: overdueDeals, overdue_tasks: overdueTasks, approvals, payment_checks: paymentChecks,
    sources, teams, leaderboard,
    calls_today: agentStats(ctx, dayStart().toISOString(), dayStart(new Date(), 1).toISOString()),
    stuck_days: s.stuck_days,
    m2,
  };
}

function cleanList(v, max = 60) {
  if (!Array.isArray(v)) return undefined;
  const out = [...new Set(v.map((x) => String(x).trim().slice(0, 100)).filter(Boolean))].slice(0, max);
  return out.length ? out : undefined;
}

export default function (r) {
  r.get('/api/dashboard', (ctx) => dashboard(ctx), { perm: 'dashboard.view' });

  // --- Settings (Owner)
  r.get('/api/settings', (ctx) => {
    ownerOnly(ctx);
    const tenant = get('SELECT id, name, slug FROM tenants WHERE id=?', ctx.tenantId);
    return { tenant, settings: getSettings(ctx.tenantId), custom_actions: CUSTOM_ACTIONS };
  });

  r.put('/api/settings', (ctx) => {
    ownerOnly(ctx);
    const cur = getSettings(ctx.tenantId);
    const b = ctx.body;
    const next = structuredClone(cur);
    const hhmm = (v) => (/^\d{2}:\d{2}$/.test(v) ? v : null);
    if (b.calling_hours) {
      const start = hhmm(b.calling_hours.start) || cur.calling_hours.start;
      const end = hhmm(b.calling_hours.end) || cur.calling_hours.end;
      if (start >= end) fail(400, 'Calling hours must end after they start.');
      const days = Array.isArray(b.calling_hours.days) ? [...new Set(b.calling_hours.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))] : cur.calling_hours.days;
      if (!days.length) fail(400, 'Pick at least one calling day, or the dialer can never call.');
      next.calling_hours = { start, end, days };
    }
    const nums = { max_attempts: [1, 10], stuck_days: [1, 365], vat_pct: [0, 30], high_value: [0, 1e12], no_activity_remind_days: [1, 60], no_activity_alert_days: [1, 120], recheck_days: [0, 730], session_timeout_min: [5, 480] };
    for (const [k, [lo, hi]] of Object.entries(nums)) if (b[k] !== undefined) next[k] = Math.min(Math.max(num(b[k], cur[k]), lo), hi);
    if (b.prices_include_vat !== undefined) next.prices_include_vat = !!b.prices_include_vat;
    if (b.auto_assign !== undefined) next.auto_assign = b.auto_assign === 'round_robin' ? 'round_robin' : 'off';
    for (const k of ['lead_sources', 'lost_reasons', 'not_interested_reasons', 'industries', 'target_industries']) {
      const v = cleanList(b[k]);
      if (v) next[k] = v;
    }
    for (const k of ['privacy_url', 'sms_after_call', 'sms_unreachable', 'brochure_link']) if (b[k] !== undefined) next[k] = str(b[k], 500) || '';
    if (next.privacy_url && !/^https?:\/\//.test(next.privacy_url)) fail(400, 'The privacy notice link must start with https://');
    if (b.discount_limits) for (const role of ['manager', 'agent', 'admin']) if (b.discount_limits[role] !== undefined) next.discount_limits[role] = Math.min(Math.max(num(b.discount_limits[role]), 0), 100);
    if (b.targets) for (const k of ['monthly', 'yearly']) if (b.targets[k] !== undefined) next.targets[k] = Math.max(num(b.targets[k]), 0);
    if (Array.isArray(b.stages)) {
      next.stages = cur.stages.map((st) => {
        const o = b.stages.find((x) => x.key === st.key) || {};
        const prob = st.key === 'won' ? 100 : st.key === 'lost' ? 0 : Math.min(Math.max(num(o.probability, st.probability), 0), 100);
        return { ...st, name: str(o.name, 60) || st.name, probability: prob };
      });
    }
    if (b.tenant_name) run('UPDATE tenants SET name=? WHERE id=?', str(b.tenant_name, 200), ctx.tenantId);
    saveSettings(ctx.tenantId, next);
    for (const k of Object.keys(next)) {
      if (JSON.stringify(next[k]) !== JSON.stringify(cur[k])) audit(ctx, 'settings', null, 'update', k, cur[k], next[k]);
    }
    return { ok: true };
  });

  // --- Dispositions (Owner). Built-ins can be renamed, reordered, tuned, or turned off — never deleted.
  r.post('/api/dispositions', (ctx) => {
    ownerOnly(ctx);
    const b = ctx.body;
    const name = str(b.name, 60);
    if (!name) fail(400, 'Name the disposition.');
    if (!CUSTOM_ACTIONS.includes(b.action)) fail(400, 'Pick what happens next.');
    let code = 'c_' + name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30);
    while (get('SELECT 1 FROM dispositions WHERE tenant_id=? AND code=?', ctx.tenantId, code)) code += '_';
    const sort = (get('SELECT MAX(sort) m FROM dispositions WHERE tenant_id=?', ctx.tenantId).m || 0) + 10;
    const id = insert('dispositions', {
      tenant_id: ctx.tenantId, code, name, grp: ['connected', 'not_connected', 'inbound', 'compliance'].includes(b.grp) ? b.grp : 'connected',
      action: b.action, deal_stage: STAGE_KEYS.includes(b.deal_stage) && OPEN_STAGES.includes(b.deal_stage) ? b.deal_stage : null,
      retry_minutes: int(b.retry_minutes), max_tries: int(b.max_tries), color: /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#475569',
      counts_attempt: b.counts_attempt ? 1 : 0, notes_required: b.notes_required ? 1 : 0, show_on_dialer: b.show_on_dialer === false ? 0 : 1,
      builtin: 0, active: 1, sort,
    });
    audit(ctx, 'disposition', id, 'create', 'name', null, name);
    return { id };
  });

  r.patch('/api/dispositions/:id', (ctx) => {
    ownerOnly(ctx);
    const d = getRow(ctx, 'dispositions', int(ctx.params.id), 'Disposition not found.');
    const b = ctx.body;
    const patch = {};
    if (b.name !== undefined) patch.name = str(b.name, 60) || d.name;
    if (b.color !== undefined && /^#[0-9a-f]{6}$/i.test(b.color)) patch.color = b.color;
    for (const k of ['active', 'show_on_dialer', 'notes_required']) if (b[k] !== undefined) patch[k] = b[k] ? 1 : 0;
    if (b.sort !== undefined) patch.sort = int(b.sort);
    if (b.retry_minutes !== undefined && b.retry_minutes !== '') patch.retry_minutes = Math.max(int(b.retry_minutes) ?? 0, 1);
    if (b.max_tries !== undefined && b.max_tries !== '') patch.max_tries = Math.min(Math.max(int(b.max_tries) ?? 1, 1), 20);
    if (b.next_day_at !== undefined) patch.next_day_at = /^\d{2}:\d{2}$/.test(b.next_day_at) ? b.next_day_at : null;
    if (!d.builtin) {
      if (b.action !== undefined && CUSTOM_ACTIONS.includes(b.action)) patch.action = b.action;
      if (b.grp !== undefined && ['connected', 'not_connected', 'inbound', 'compliance'].includes(b.grp)) patch.grp = b.grp;
      if (b.deal_stage !== undefined) patch.deal_stage = OPEN_STAGES.includes(b.deal_stage) ? b.deal_stage : null;
      if (b.counts_attempt !== undefined) patch.counts_attempt = b.counts_attempt ? 1 : 0;
    }
    update('dispositions', ctx.tenantId, d.id, patch);
    for (const [k, v] of Object.entries(patch)) if (String(v) !== String(d[k])) audit(ctx, 'disposition', d.id, 'update', k, d[k], v);
    return { ok: true };
  });

  r.post('/api/dispositions/order', (ctx) => {
    ownerOnly(ctx);
    (ctx.body.ids || []).forEach((id, i) => run('UPDATE dispositions SET sort=? WHERE id=? AND tenant_id=?', i * 10, int(id), ctx.tenantId));
    return { ok: true };
  });

  // --- Users
  r.get('/api/users', (ctx) => {
    if (ctx.role === 'owner') {
      return all(`SELECT u.id, u.name, u.email, u.mobile, u.role, u.discount_limit, u.active, u.totp_enabled, u.last_login_at, u.created_at,
        (SELECT COUNT(*) FROM leads l WHERE l.owner_id=u.id AND l.archived_at IS NULL) leads,
        (SELECT COUNT(*) FROM deals d WHERE d.owner_id=u.id AND d.archived_at IS NULL AND d.stage NOT IN ('won','lost')) open_deals
        FROM users u WHERE u.tenant_id=? ORDER BY u.active DESC, u.name`, ctx.tenantId).map((u) => ({ ...u, role_name: ROLE_NAMES[u.role] }));
    }
    need(ctx, 'users.directory');
    return all("SELECT id, name, role FROM users WHERE tenant_id=? AND active=1 AND role<>'partner' ORDER BY name", ctx.tenantId);
  });

  r.post('/api/users', (ctx) => {
    ownerOnly(ctx);
    const b = ctx.body;
    const name = str(b.name, 200), email = String(b.email || '').trim().toLowerCase();
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Enter a name and a valid email.');
    if (!ROLES.includes(b.role)) fail(400, 'Pick a role.');
    if (get('SELECT 1 FROM users WHERE lower(email)=?', email)) fail(409, 'This email already has a Sellora account.');
    const password = b.password || randomPassword();
    const p = passwordProblem(password);
    if (p) fail(400, p);
    const n = normalizePH(b.mobile);
    const id = insert('users', stamp(ctx, {
      name, email, role: b.role, mobile: n.valid ? n.number : null, password_hash: hashPassword(password),
      discount_limit: b.discount_limit === '' || b.discount_limit == null ? null : Math.min(Math.max(num(b.discount_limit), 0), 100),
      must_change_password: 1, active: 1,
    }, true));
    audit(ctx, 'user', id, 'create', 'role', null, b.role);
    return { id, temporary_password: password };
  });

  r.patch('/api/users/:id', (ctx) => {
    ownerOnly(ctx);
    const u = getRow(ctx, 'users', int(ctx.params.id), 'User not found.');
    const b = ctx.body;
    const patch = {};
    if (b.name !== undefined) patch.name = str(b.name, 200) || u.name;
    if (b.role !== undefined) {
      if (!ROLES.includes(b.role)) fail(400, 'Pick a role.');
      if (u.role === 'owner' && b.role !== 'owner' && get("SELECT COUNT(*) n FROM users WHERE tenant_id=? AND role='owner' AND active=1", ctx.tenantId).n < 2) fail(400, 'The company must keep at least one Owner.');
      patch.role = b.role;
    }
    if (b.discount_limit !== undefined) patch.discount_limit = b.discount_limit === '' || b.discount_limit == null ? null : Math.min(Math.max(num(b.discount_limit), 0), 100);
    if (b.mobile !== undefined) { const n = normalizePH(b.mobile); patch.mobile = n.valid ? n.number : null; }
    update('users', ctx.tenantId, u.id, stamp(ctx, patch, false));
    for (const k of ['role', 'discount_limit', 'name']) if (patch[k] !== undefined && String(patch[k]) !== String(u[k])) audit(ctx, 'user', u.id, 'update', k, u[k], patch[k]);
    if (patch.role && patch.role !== u.role) run('DELETE FROM sessions WHERE user_id=?', u.id);
    return { ok: true };
  });

  // One click: disable the account and hand everything to someone else.
  r.post('/api/users/:id/disable', (ctx) => {
    ownerOnly(ctx);
    const u = getRow(ctx, 'users', int(ctx.params.id), 'User not found.');
    if (u.id === ctx.user.id) fail(400, 'You cannot disable your own account.');
    const to = ctx.body.reassign_to ? activeUser(ctx, int(ctx.body.reassign_to)) : null;
    if (to === u.id) fail(400, 'Pick someone else to receive the leads and deals.');
    const counts = tx(() => {
      run('UPDATE users SET active=0, updated_at=?, updated_by=? WHERE id=?', nowIso(), ctx.user.id, u.id);
      run('DELETE FROM sessions WHERE user_id=?', u.id);
      const c = { leads: 0, deals: 0, tasks: 0 };
      if (to) {
        c.leads = Number(run('UPDATE leads SET owner_id=?, locked_by=NULL WHERE tenant_id=? AND owner_id=?', to, ctx.tenantId, u.id).changes);
        const deals = all('SELECT id FROM deals WHERE tenant_id=? AND owner_id=?', ctx.tenantId, u.id);
        for (const d of deals) { run('UPDATE deals SET owner_id=? WHERE id=?', to, d.id); audit(ctx, 'deal', d.id, 'reassign', 'owner_id', u.id, to); }
        c.deals = deals.length;
        c.tasks = Number(run('UPDATE activities SET owner_id=? WHERE tenant_id=? AND owner_id=? AND done=0', to, ctx.tenantId, u.id).changes);
        for (const g of all('SELECT call_list_id FROM call_list_agents WHERE tenant_id=? AND user_id=?', ctx.tenantId, u.id)) {
          run('INSERT OR IGNORE INTO call_list_agents(tenant_id, call_list_id, user_id) VALUES(?,?,?)', ctx.tenantId, g.call_list_id, to);
        }
        notify(ctx.tenantId, to, 'reassigned', `${c.leads} leads, ${c.deals} deals, and ${c.tasks} tasks from ${u.name} are now yours.`, '#/my-day');
      }
      run('DELETE FROM call_list_agents WHERE tenant_id=? AND user_id=?', ctx.tenantId, u.id);
      audit(ctx, 'user', u.id, 'disable', 'reassigned_to', null, to);
      return c;
    });
    return { ok: true, ...counts };
  });

  r.post('/api/users/:id/enable', (ctx) => {
    ownerOnly(ctx);
    const u = getRow(ctx, 'users', int(ctx.params.id), 'User not found.');
    run('UPDATE users SET active=1 WHERE id=?', u.id);
    audit(ctx, 'user', u.id, 'enable');
    return { ok: true };
  });

  r.post('/api/users/:id/reset-password', (ctx) => {
    ownerOnly(ctx);
    const u = getRow(ctx, 'users', int(ctx.params.id), 'User not found.');
    const password = randomPassword();
    run('UPDATE users SET password_hash=?, must_change_password=1 WHERE id=?', hashPassword(password), u.id);
    run('DELETE FROM sessions WHERE user_id=?', u.id);
    audit(ctx, 'user', u.id, 'password_reset');
    return { temporary_password: password };
  });

  r.post('/api/users/:id/reset-2fa', (ctx) => {
    ownerOnly(ctx);
    const u = getRow(ctx, 'users', int(ctx.params.id), 'User not found.');
    run('UPDATE users SET totp_enabled=0, totp_secret=NULL WHERE id=?', u.id);
    run('DELETE FROM sessions WHERE user_id=?', u.id);
    audit(ctx, 'user', u.id, '2fa_reset');
    return { ok: true };
  });

  // --- Audit, login history, integration queue
  r.get('/api/audit', (ctx) => {
    ownerOnly(ctx);
    const q = ctx.query;
    const where = ['al.tenant_id=?'];
    const params = [ctx.tenantId];
    if (q.entity) { where.push('al.entity=?'); params.push(q.entity); }
    if (q.entity_id) { where.push('al.entity_id=?'); params.push(int(q.entity_id)); }
    if (q.user) { where.push('al.user_id=?'); params.push(int(q.user)); }
    if (q.action) { where.push('al.action=?'); params.push(q.action); }
    const { limit, offset, page } = pageParams(q, 500);
    return {
      page, limit, total: get(`SELECT COUNT(*) n FROM audit_log al WHERE ${where.join(' AND ')}`, ...params).n,
      items: all(`SELECT al.*, u.name AS user_name FROM audit_log al LEFT JOIN users u ON u.id=al.user_id WHERE ${where.join(' AND ')} ORDER BY al.id DESC LIMIT ? OFFSET ?`, ...params, limit, offset),
    };
  });

  r.get('/api/login-history', (ctx) => {
    ownerOnly(ctx);
    return all('SELECT h.*, u.name AS user_name FROM login_history h LEFT JOIN users u ON u.id=h.user_id WHERE h.tenant_id=? ORDER BY h.id DESC LIMIT 500', ctx.tenantId);
  });

  r.get('/api/outbox', (ctx) => {
    ownerOnly(ctx);
    return all('SELECT id, target, event, status, attempts, next_attempt_at, last_error, created_at FROM outbox WHERE tenant_id=? ORDER BY id DESC LIMIT 300', ctx.tenantId);
  });
  r.post('/api/outbox/:id/retry', (ctx) => {
    ownerOnly(ctx);
    run("UPDATE outbox SET status='pending', next_attempt_at=? WHERE id=? AND tenant_id=?", nowIso(), int(ctx.params.id), ctx.tenantId);
    return { ok: true };
  });

  // --- Archive (soft delete), restore, purge — Owner only
  r.post('/api/archive/:entity/:id', (ctx) => {
    ownerOnly(ctx);
    const a = ARCHIVABLE[ctx.params.entity];
    if (!a) fail(400, 'This kind of record cannot be archived.');
    const row = getRow(ctx, a.table, int(ctx.params.id));
    update(a.table, ctx.tenantId, row.id, { archived_at: nowIso(), archived_by: ctx.user.id });
    if (a.table === 'leads') run("UPDATE call_list_items SET status='removed' WHERE tenant_id=? AND lead_id=? AND status='pending'", ctx.tenantId, row.id);
    audit(ctx, ctx.params.entity, row.id, 'archive');
    return { ok: true };
  });
  r.post('/api/restore/:entity/:id', (ctx) => {
    ownerOnly(ctx);
    const a = ARCHIVABLE[ctx.params.entity];
    if (!a) fail(400, 'Unknown record type.');
    const row = getRow(ctx, a.table, int(ctx.params.id));
    run(`UPDATE ${a.table} SET archived_at=NULL, archived_by=NULL WHERE id=? AND tenant_id=?`, row.id, ctx.tenantId);
    audit(ctx, ctx.params.entity, row.id, 'restore');
    return { ok: true };
  });
  r.delete('/api/purge/:entity/:id', (ctx) => {
    ownerOnly(ctx);
    const a = ARCHIVABLE[ctx.params.entity];
    if (!a) fail(400, 'Unknown record type.');
    const row = getRow(ctx, a.table, int(ctx.params.id));
    if (!row.archived_at) fail(400, 'Archive the record first. Only archived records can be purged.');
    const files = [];
    tx(() => {
      const T = ctx.tenantId;
      if (a.table === 'leads') run('DELETE FROM call_list_items WHERE tenant_id=? AND lead_id=?', T, row.id);
      if (a.table === 'deals' || a.table === 'sales') {
        const entity = a.table === 'deals' ? 'deal' : 'sale';
        if (a.table === 'deals') run('DELETE FROM deal_lines WHERE tenant_id=? AND deal_id=?', T, row.id);
        files.push(...all('SELECT path FROM attachments WHERE tenant_id=? AND entity=? AND entity_id=?', T, entity, row.id).map((f) => f.path));
        run('DELETE FROM attachments WHERE tenant_id=? AND entity=? AND entity_id=?', T, entity, row.id);
      }
      if (a.table === 'companies') run('UPDATE contacts SET company_id=NULL WHERE tenant_id=? AND company_id=?', T, row.id);
      if (a.table === 'call_lists') { run('DELETE FROM call_list_items WHERE tenant_id=? AND call_list_id=?', T, row.id); run('DELETE FROM call_list_agents WHERE tenant_id=? AND call_list_id=?', T, row.id); }
      if (a.table === 'products' && get('SELECT 1 FROM deal_lines WHERE product_id=? LIMIT 1', row.id)) fail(400, 'This product is on deals. Keep it archived instead.');
      run(`DELETE FROM ${a.table} WHERE id=? AND tenant_id=?`, row.id, T);
      audit(ctx, ctx.params.entity, row.id, 'purge');
    });
    // Uploaded files are removed from disk only after the database change is committed.
    for (const p of files) {
      const f = path.join(config.uploadDir, p);
      if (f.startsWith(config.uploadDir)) fs.rmSync(f, { force: true });
    }
    return { ok: true };
  });
  r.get('/api/archived', (ctx) => {
    ownerOnly(ctx);
    const out = {};
    for (const [k, a] of Object.entries(ARCHIVABLE)) {
      out[k] = all(`SELECT t.id, ${a.label} AS label, t.archived_at, u.name AS archived_by FROM ${a.table} t LEFT JOIN users u ON u.id=t.archived_by WHERE t.tenant_id=? AND t.archived_at IS NOT NULL ORDER BY t.archived_at DESC LIMIT 200`, ctx.tenantId);
    }
    return out;
  });

  // --- Bulk export: Owner only, every export logged.
  const EXPORTS = {
    leads: {
      sql: `SELECT l.*, u.name AS owner_name, p.name AS product_name, cp.name AS campaign_name FROM leads l LEFT JOIN users u ON u.id=l.owner_id LEFT JOIN products p ON p.id=l.product_id LEFT JOIN campaigns cp ON cp.id=l.campaign_id WHERE l.tenant_id=? AND l.archived_at IS NULL ORDER BY l.id`,
      cols: ['id', 'name', 'company_name', 'position', 'mobile', 'email', 'industry', 'city', 'province', 'product_name', 'product_interest', 'source', 'campaign_name', 'status', 'owner_name', 'score', 'attempts', 'consent', 'consent_at', 'consent_source', 'last_disposition', 'created_at'],
    },
    deals: {
      sql: `SELECT d.*, c.name AS company_name, ct.name AS contact_name, u.name AS owner_name FROM deals d LEFT JOIN companies c ON c.id=d.company_id LEFT JOIN contacts ct ON ct.id=d.contact_id LEFT JOIN users u ON u.id=d.owner_id WHERE d.tenant_id=? AND d.archived_at IS NULL ORDER BY d.id`,
      cols: ['id', 'title', 'company_name', 'contact_name', 'stage', 'value', 'probability', 'expected_close', 'owner_name', 'next_step', 'next_step_due', 'source', 'lost_reason', 'won_at', 'created_at'],
    },
    calls: {
      sql: `SELECT c.*, l.name AS lead_name, u.name AS agent_name FROM calls c LEFT JOIN leads l ON l.id=c.lead_id LEFT JOIN users u ON u.id=c.agent_id WHERE c.tenant_id=? ORDER BY c.id`,
      cols: ['id', 'started_at', 'agent_name', 'lead_name', 'number', 'direction', 'duration_sec', 'disposition', 'notes', 'next_step'],
    },
    sales: {
      sql: `SELECT s.*, c.name AS company_name, u.name AS salesperson_name FROM sales s LEFT JOIN companies c ON c.id=s.company_id LEFT JOIN users u ON u.id=s.salesperson_id WHERE s.tenant_id=? AND s.archived_at IS NULL ORDER BY s.id`,
      cols: ['id', 'sale_date', 'company_name', 'salesperson_name', 'source', 'subtotal', 'discount', 'vat', 'total', 'payment_status', 'amount_received', 'payment_method', 'verified'],
    },
    companies: {
      sql: 'SELECT * FROM companies WHERE tenant_id=? AND archived_at IS NULL ORDER BY id',
      cols: ['id', 'name', 'type', 'address', 'city', 'province', 'tin', 'tags'],
    },
    contacts: {
      sql: 'SELECT ct.*, co.name AS company_name FROM contacts ct LEFT JOIN companies co ON co.id=ct.company_id WHERE ct.tenant_id=? AND ct.archived_at IS NULL ORDER BY ct.id',
      cols: ['id', 'name', 'company_name', 'position', 'mobile', 'email', 'decision_maker'],
    },
    products: {
      sql: 'SELECT * FROM products WHERE tenant_id=? AND archived_at IS NULL ORDER BY developer_team, name',
      cols: ['id', 'name', 'developer_team', 'edition', 'kind', 'pricing_model', 'price', 'maintenance_pct', 'active'],
    },
  };
  r.get('/api/export/:what', (ctx) => {
    if (ctx.role !== 'owner') fail(403, 'Only the Owner can export data. Every export is logged.');
    const e = EXPORTS[ctx.params.what];
    if (!e) fail(404, 'Unknown export.');
    const rows = all(e.sql, ctx.tenantId);
    audit(ctx, 'export', null, 'export', ctx.params.what, null, `${rows.length} rows`);
    const csv = toCsv(rows, e.cols.map((c) => ({ key: c, label: c })));
    ctx.res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="sellora-${ctx.params.what}-${manilaDate()}.csv"`,
      'Cache-Control': 'no-store',
    });
    ctx.res.end(csv);
  });

}
