// Shared business helpers: audit log, notifications, integration outbox, lead scoring,
// record visibility per role, and tenant-scoped lookups.
import { all, get, run, insert } from './db.js';
import { fail } from './http.js';
import { can } from './perm.js';
import { nowIso } from './time.js';
import { emit } from './events.js';

export function stamp(ctx, obj, isNew) {
  const t = nowIso();
  const out = { ...obj, updated_at: t, updated_by: ctx.user?.id ?? null };
  if (isNew) Object.assign(out, { tenant_id: ctx.tenantId, created_at: t, created_by: ctx.user?.id ?? null });
  return out;
}

const fmt = (v) => (v == null ? null : typeof v === 'object' ? JSON.stringify(v) : String(v));

export function audit(ctx, entity, entityId, action, field = null, oldV = null, newV = null) {
  insert('audit_log', {
    tenant_id: ctx.tenantId, user_id: ctx.user?.id ?? null, entity, entity_id: entityId ?? null,
    action, field, old_value: fmt(oldV), new_value: fmt(newV), at: nowIso(),
  });
}

export function auditChanges(ctx, entity, id, before, after, fields) {
  for (const f of fields) {
    if (after[f] === undefined) continue;
    const a = after[f] ?? null, b = before[f] ?? null;
    if (String(a ?? '') !== String(b ?? '')) audit(ctx, entity, id, 'update', f, b, a);
  }
}

export function ownerIds(tenantId) {
  return all("SELECT id FROM users WHERE tenant_id=? AND role='owner' AND active=1", tenantId).map((r) => r.id);
}
// Owners to tell about something a user did, minus that user: nobody is notified of their own action.
export function ownerIdsExcept(ctx) {
  return ownerIds(ctx.tenantId).filter((id) => id !== ctx.user?.id);
}

export function notify(tenantId, userIds, kind, text, link = null) {
  const ids = [...new Set([userIds].flat().filter(Boolean))];
  for (const uid of ids) {
    const id = insert('notifications', { tenant_id: tenantId, user_id: uid, kind, text, link, created_at: nowIso() });
    emit(uid, 'notification', { id, kind, text, link });
  }
}

export function enqueue(tenantId, target, event, payload) {
  const t = nowIso();
  return insert('outbox', { tenant_id: tenantId, target, event, payload: JSON.stringify(payload), status: 'pending', next_attempt_at: t, created_at: t, updated_at: t });
}

// --- Lead scoring: source + industry fit + engagement. Hot leads go to the top of call lists.
const SOURCE_POINTS = {
  Referral: 25, 'Legacy Builder agent': 25, 'Walk-in': 25, 'School or LGU visit': 20, Event: 15,
  Website: 15, 'Facebook page / Messenger': 15, 'REBPHIL Community': 15, 'Rebphil directory': 10,
  'Facebook ad': 10, Peddler: 10, Call: 15, Import: 5,
};
export function computeScore(lead, settings) {
  let s = SOURCE_POINTS[lead.source] ?? 5;
  if (lead.industry && settings.target_industries.includes(lead.industry)) s += 15;
  if (lead.email) s += 3;
  if (lead.consent) s += 2;
  s += lead.engagement || 0;
  return Math.max(0, Math.min(100, Math.round(s)));
}
export const scoreLabel = (n) => (n >= 50 ? 'hot' : n >= 25 ? 'warm' : 'cold');

export function rescore(ctx, leadId) {
  const l = get('SELECT * FROM leads WHERE id=? AND tenant_id=?', leadId, ctx.tenantId);
  if (l) run('UPDATE leads SET score=? WHERE id=? AND tenant_id=?', computeScore(l, ctx.settings), leadId, ctx.tenantId);
}

// --- Visibility. Each returns a SQL fragment (with params) for the WHERE clause.
export function leadScope(ctx, a = 'l') {
  if (can(ctx.role, 'leads.viewAll')) return { sql: '1=1', params: [] };
  if (ctx.role === 'agent')
    return {
      sql: `(${a}.owner_id=? OR (${a}.owner_id IS NULL AND EXISTS (SELECT 1 FROM call_list_items i JOIN call_list_agents g ON g.call_list_id=i.call_list_id WHERE i.lead_id=${a}.id AND g.user_id=? AND i.tenant_id=${a}.tenant_id)))`,
      params: [ctx.user.id, ctx.user.id],
    };
  if (ctx.role === 'partner') return { sql: `${a}.created_by=?`, params: [ctx.user.id] };
  return { sql: '1=0', params: [] };
}

export function dealScope(ctx, a = 'd') {
  if (can(ctx.role, 'deals.viewAll')) return { sql: '1=1', params: [] };
  if (can(ctx.role, 'deals.viewWon') && ctx.role === 'viewer') return { sql: `${a}.stage='won'`, params: [] };
  if (ctx.role === 'agent') return { sql: `${a}.owner_id=?`, params: [ctx.user.id] };
  return { sql: '1=0', params: [] };
}

export function callScope(ctx, a = 'c') {
  if (can(ctx.role, 'calls.viewAll')) return { sql: '1=1', params: [] };
  return { sql: `${a}.agent_id=?`, params: [ctx.user.id] };
}

export function activityScope(ctx, a = 'a') {
  if (can(ctx.role, 'deals.viewAll')) return { sql: '1=1', params: [] };
  return { sql: `(${a}.owner_id=? OR ${a}.created_by=?)`, params: [ctx.user.id, ctx.user.id] };
}

export function getLead(ctx, id, { includeArchived = false } = {}) {
  const sc = leadScope(ctx);
  const l = get(
    `SELECT l.* FROM leads l WHERE l.id=? AND l.tenant_id=? AND ${sc.sql}${includeArchived ? '' : ' AND l.archived_at IS NULL'}`,
    id, ctx.tenantId, ...sc.params
  );
  if (!l) fail(404, 'Lead not found.');
  return l;
}

export function getDeal(ctx, id, { includeArchived = false } = {}) {
  const sc = dealScope(ctx);
  const d = get(
    `SELECT d.* FROM deals d WHERE d.id=? AND d.tenant_id=? AND ${sc.sql}${includeArchived ? '' : ' AND d.archived_at IS NULL'}`,
    id, ctx.tenantId, ...sc.params
  );
  if (!d) fail(404, 'Deal not found.');
  return d;
}

export function getRow(ctx, table, id, msg = 'Record not found.') {
  const r = get(`SELECT * FROM ${table} WHERE id=? AND tenant_id=?`, id, ctx.tenantId);
  if (!r) fail(404, msg);
  return r;
}

export function isDnc(tenantId, number) {
  return !!(number && get('SELECT 1 FROM dnc WHERE tenant_id=? AND number=?', tenantId, number));
}

export function activeUser(ctx, userId) {
  if (userId == null) return null;
  const u = get('SELECT id, role FROM users WHERE id=? AND tenant_id=? AND active=1', userId, ctx.tenantId);
  if (!u) fail(400, 'That user is not active in your company.');
  return u.id;
}

export function findOrCreateCompany(ctx, { name, type, city, province, address }) {
  name = String(name || '').trim();
  if (!name) return null;
  const ex = get('SELECT id FROM companies WHERE tenant_id=? AND lower(name)=lower(?) AND archived_at IS NULL', ctx.tenantId, name);
  if (ex) return ex.id;
  return insert('companies', stamp(ctx, { name, type, city, province, address }, true));
}

export function findOrCreateContact(ctx, companyId, { name, mobile, email, position, decision_maker }) {
  name = String(name || '').trim();
  if (!name) return null;
  const ex =
    (mobile && get('SELECT id FROM contacts WHERE tenant_id=? AND mobile=? AND archived_at IS NULL', ctx.tenantId, mobile)) ||
    (email && get('SELECT id FROM contacts WHERE tenant_id=? AND lower(email)=lower(?) AND archived_at IS NULL', ctx.tenantId, email)) ||
    get('SELECT id FROM contacts WHERE tenant_id=? AND lower(name)=lower(?) AND IFNULL(company_id,0)=IFNULL(?,0) AND archived_at IS NULL', ctx.tenantId, name, companyId);
  if (ex) return ex.id;
  return insert('contacts', stamp(ctx, { company_id: companyId, name, mobile, email, position, decision_maker: decision_maker ? 1 : 0 }, true));
}

export function pageParams(q, max = 200) {
  const limit = Math.min(Math.max(+q.limit || 50, 1), max);
  const page = Math.max(+q.page || 1, 1);
  return { limit, offset: (page - 1) * limit, page };
}

export function fillTemplate(tpl, vars) {
  return String(tpl || '').replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '').replace(/ {2,}/g, ' ').replace(/\s+—\s*,/g, ' —').trim();
}
