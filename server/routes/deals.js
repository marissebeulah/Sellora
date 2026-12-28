import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { all, get, run, insert, update, tx } from '../db.js';
import { fail, str, int, num } from '../http.js';
import { stamp, audit, auditChanges, getDeal, getLead, dealScope, leadScope, activityScope, getRow, activeUser, pageParams, notify } from '../core.js';
import { can, need, discountLimit } from '../perm.js';
import { createDeal, changeStage, priceLines, totalsOf, saveLines, dealLines, stageChecklist, canEditDeal, applyDiscountRule, highValue } from '../deals.js';
import { OPEN_STAGES } from '../settings.js';
import { nowIso, dayStart, addDays } from '../time.js';
import { config } from '../config.js';
import { DEMO } from '../demo.js';
import { normalizePH, normalizeEmail, validEmail } from '../phone.js';

const DEAL_COLS = `d.*, c.name AS company_name, ct.name AS contact_name, ct.mobile AS contact_mobile, u.name AS owner_name,
  CAST((julianday('now') - julianday(d.stage_changed_at)) AS INTEGER) AS days_in_stage`;
const DEAL_FROM = 'FROM deals d LEFT JOIN companies c ON c.id=d.company_id LEFT JOIN contacts ct ON ct.id=d.contact_id LEFT JOIN users u ON u.id=d.owner_id';

export const ATTACHMENT_KINDS = ['proposal', 'moa_po', 'receipt', 'other'];
const MIME_OK = /^(application\/pdf|image\/(png|jpeg|webp|gif)|application\/vnd\.openxmlformats-officedocument\.[\w.]+|application\/msword|application\/vnd\.ms-excel|text\/csv|text\/plain)$/;

export function saveAttachment(ctx, { entity, entity_id, kind, filename, mime, data }) {
  if (!data) fail(400, 'Choose a file.');
  const buf = Buffer.from(String(data).replace(/^data:[^,]*,/, ''), 'base64');
  if (!buf.length) fail(400, 'The file is empty.');
  if (buf.length > 10 * 1024 * 1024) fail(413, 'Files can be up to 10 MB.');
  mime = String(mime || 'application/octet-stream');
  if (!MIME_OK.test(mime)) fail(400, 'Upload a PDF, image, Word, Excel, or CSV file.');
  const dir = path.join(config.uploadDir, String(ctx.tenantId));
  fs.mkdirSync(dir, { recursive: true });
  const name = crypto.randomUUID();
  // Visitors' files are not kept on the online demo's server; a note takes their place.
  fs.writeFileSync(path.join(dir, name), DEMO ? 'Files are not kept in the online demo.' : buf);
  const id = insert('attachments', {
    tenant_id: ctx.tenantId, entity, entity_id, kind: ATTACHMENT_KINDS.includes(kind) ? kind : 'other',
    filename: String(filename || 'file').replace(/[^\w.\- ()]/g, '_').slice(0, 150), mime, size: buf.length,
    path: path.join(String(ctx.tenantId), name), created_by: ctx.user.id, created_at: nowIso(),
  });
  audit(ctx, entity, entity_id, 'attach', kind, null, filename);
  return id;
}

export default function (r) {
  // --- Deals
  r.get('/api/deals', (ctx) => {
    const q = ctx.query;
    const sc = dealScope(ctx);
    const where = ['d.tenant_id=?', sc.sql, q.archived === '1' ? 'd.archived_at IS NOT NULL' : 'd.archived_at IS NULL'];
    const params = [ctx.tenantId, ...sc.params];
    if (q.stage) { where.push('d.stage=?'); params.push(q.stage); }
    else if (q.view === 'board') where.push(`(d.stage IN (${OPEN_STAGES.map(() => '?').join(',')}) OR (d.closed_at>=?))`), params.push(...OPEN_STAGES, addDays(new Date(), -30).toISOString());
    if (q.open === '1') { where.push(`d.stage IN (${OPEN_STAGES.map(() => '?').join(',')})`); params.push(...OPEN_STAGES); }
    if (q.owner === 'me') { where.push('d.owner_id=?'); params.push(ctx.user.id); }
    else if (q.owner) { where.push('d.owner_id=?'); params.push(int(q.owner)); }
    if (q.q) { where.push('(d.title LIKE ? OR c.name LIKE ? OR ct.name LIKE ?)'); const like = `%${q.q}%`; params.push(like, like, like); }
    if (q.product_id) { where.push('EXISTS (SELECT 1 FROM deal_lines dl WHERE dl.deal_id=d.id AND dl.product_id=?)'); params.push(int(q.product_id)); }
    if (q.team) { where.push('EXISTS (SELECT 1 FROM deal_lines dl JOIN products p ON p.id=dl.product_id WHERE dl.deal_id=d.id AND p.developer_team=?)'); params.push(q.team); }
    if (q.stuck === '1') { where.push(`d.stage IN (${OPEN_STAGES.map(() => '?').join(',')}) AND d.stage_changed_at<?`); params.push(...OPEN_STAGES, addDays(new Date(), -ctx.settings.stuck_days).toISOString()); }
    const sort = { value: 'd.value DESC', due: 'd.next_step_due', close: 'd.expected_close IS NULL, d.expected_close', updated: 'd.updated_at DESC' }[q.sort] || 'd.updated_at DESC';
    const limit = q.view === 'board' ? 6000 : pageParams(q, 500).limit;
    const offset = q.view === 'board' ? 0 : pageParams(q, 500).offset;
    const items = all(`SELECT ${DEAL_COLS} ${DEAL_FROM} WHERE ${where.join(' AND ')} ORDER BY ${sort} LIMIT ? OFFSET ?`, ...params, limit, offset);
    const total = get(`SELECT COUNT(*) n ${DEAL_FROM} WHERE ${where.join(' AND ')}`, ...params).n;
    return { items, total, stuck_days: ctx.settings.stuck_days };
  }, { perm: 'deals.view' });

  r.post('/api/deals', (ctx) => {
    need(ctx, 'deals.write');
    const b = { ...ctx.body };
    if (b.company_id) getRow(ctx, 'companies', int(b.company_id), 'Company not found.');
    if (b.contact_id) getRow(ctx, 'contacts', int(b.contact_id), 'Contact not found.');
    if (b.owner_id) activeUser(ctx, int(b.owner_id));
    // Linking a lead shows its calls and tasks on the deal, so the user must be able to see that lead.
    if (b.lead_id) getLead(ctx, int(b.lead_id));
    if (b.campaign_id) getRow(ctx, 'campaigns', int(b.campaign_id), 'Campaign not found.');
    return { id: createDeal(ctx, b) };
  });

  r.get('/api/deals/:id', (ctx) => {
    const d0 = getDeal(ctx, int(ctx.params.id), { includeArchived: ctx.role === 'owner' });
    const deal = get(`SELECT ${DEAL_COLS} ${DEAL_FROM} WHERE d.id=? AND d.tenant_id=?`, d0.id, ctx.tenantId);
    return {
      deal,
      lines: dealLines(ctx, deal.id),
      totals: totalsOf(ctx, dealLines(ctx, deal.id)),
      checklist: stageChecklist(ctx, deal),
      activities: all('SELECT a.*, u.name AS owner_name FROM activities a LEFT JOIN users u ON u.id=a.owner_id WHERE a.tenant_id=? AND (a.deal_id=? OR (a.lead_id IS NOT NULL AND a.lead_id=?)) AND a.archived_at IS NULL ORDER BY COALESCE(a.done_at, a.due_at, a.created_at) DESC LIMIT 200', ctx.tenantId, deal.id, deal.lead_id),
      calls: all('SELECT c.*, u.name AS agent_name FROM calls c LEFT JOIN users u ON u.id=c.agent_id WHERE c.tenant_id=? AND (c.deal_id=? OR (c.lead_id IS NOT NULL AND c.lead_id=?)) ORDER BY c.started_at DESC LIMIT 100', ctx.tenantId, deal.id, deal.lead_id),
      attachments: all("SELECT a.id, a.kind, a.filename, a.size, a.created_at, u.name AS by_name FROM attachments a LEFT JOIN users u ON u.id=a.created_by WHERE a.tenant_id=? AND a.entity='deal' AND a.entity_id=? ORDER BY a.id DESC", ctx.tenantId, deal.id),
      history: all("SELECT al.*, u.name AS user_name FROM audit_log al LEFT JOIN users u ON u.id=al.user_id WHERE al.tenant_id=? AND al.entity='deal' AND al.entity_id=? ORDER BY al.id DESC LIMIT 200", ctx.tenantId, deal.id),
      sale: get('SELECT * FROM sales WHERE tenant_id=? AND deal_id=?', ctx.tenantId, deal.id) || null,
      can_edit: canEditDeal(ctx, deal),
      discount_limit: discountLimit(ctx),
    };
  }, { perm: 'deals.view' });

  r.patch('/api/deals/:id', (ctx) => {
    const d = getDeal(ctx, int(ctx.params.id));
    if (!canEditDeal(ctx, d)) fail(403, 'You cannot edit this deal.');
    const b = ctx.body;
    const patch = {};
    for (const k of ['title', 'next_step', 'budget', 'decision_maker', 'timeline', 'demo_notes', 'client_feedback', 'payment_terms', 'lost_note', 'source']) {
      if (b[k] !== undefined) patch[k] = str(b[k], k === 'title' ? 200 : 2000);
    }
    for (const k of ['next_step_due', 'expected_close', 'demo_at', 'reopen_at']) if (b[k] !== undefined) patch[k] = str(b[k], 40);
    if (b.company_id !== undefined) patch.company_id = b.company_id ? getRow(ctx, 'companies', int(b.company_id)).id : null;
    if (b.contact_id !== undefined) patch.contact_id = b.contact_id ? getRow(ctx, 'contacts', int(b.contact_id)).id : null;
    if (b.campaign_id !== undefined) patch.campaign_id = b.campaign_id ? getRow(ctx, 'campaigns', int(b.campaign_id)).id : null;
    if ('next_step' in patch && !patch.next_step) fail(400, 'A deal cannot be saved without a next step.');
    if ('next_step_due' in patch && !patch.next_step_due) fail(400, 'A deal cannot be saved without a next-step due date.');
    if ('title' in patch && !patch.title) fail(400, 'The deal needs a title.');
    if (b.owner_id !== undefined) {
      need(ctx, 'deals.assign');
      patch.owner_id = activeUser(ctx, int(b.owner_id));
    }
    if (b.probability !== undefined) {
      if (!['owner', 'manager'].includes(ctx.role)) fail(403, 'Only the Owner or a manager can change probability.');
      patch.probability = Math.min(Math.max(num(b.probability), 0), 100);
    }
    tx(() => {
      update('deals', ctx.tenantId, d.id, stamp(ctx, patch, false));
      auditChanges(ctx, 'deal', d.id, d, patch, ['owner_id', 'probability', 'next_step', 'next_step_due', 'expected_close', 'payment_terms']);
      if (patch.owner_id && patch.owner_id !== d.owner_id) notify(ctx.tenantId, patch.owner_id, 'deal_assigned', `Deal assigned to you: ${d.title}.`, `#/deals/${d.id}`);
      if (patch.demo_at && patch.demo_at !== d.demo_at) {
        insert('activities', stamp(ctx, { type: 'demo', subject: `Demo: ${patch.title || d.title}`, deal_id: d.id, company_id: d.company_id, owner_id: d.owner_id, due_at: patch.demo_at }, true));
      }
    });
    return { ok: true };
  });

  r.put('/api/deals/:id/lines', (ctx) => {
    const d = getDeal(ctx, int(ctx.params.id));
    if (!canEditDeal(ctx, d)) fail(403, 'You cannot edit this deal.');
    if (d.stage === 'won' && ctx.role !== 'owner') fail(403, 'Only the Owner can change products on a won deal.');
    const priced = priceLines(ctx, ctx.body.lines);
    tx(() => {
      saveLines(ctx, d.id, priced);
      update('deals', ctx.tenantId, d.id, stamp(ctx, { value: priced.value }, false));
      if (d.value !== priced.value) audit(ctx, 'deal', d.id, 'update', 'value', d.value, priced.value);
      applyDiscountRule(ctx, d.id, priced, d);
      if (priced.value >= ctx.settings.high_value && d.value < ctx.settings.high_value) highValue(ctx, d.id, d.title, priced.value);
    });
    return { ok: true, value: priced.value };
  });

  r.post('/api/deals/:id/stage', (ctx) => {
    const d = getDeal(ctx, int(ctx.params.id));
    if (!canEditDeal(ctx, d)) fail(403, 'You cannot move this deal.');
    if (d.stage === 'won' && OPEN_STAGES.includes(ctx.body.stage) && !['owner', 'manager'].includes(ctx.role)) fail(403, 'Only the Owner or a manager can re-open a won deal.');
    const out = changeStage(ctx, d, String(ctx.body.stage || ''), ctx.body);
    return { ok: true, stage: out.stage };
  });

  r.post('/api/deals/:id/discount', (ctx) => {
    need(ctx, 'deals.approveDiscount');
    const d = getDeal(ctx, int(ctx.params.id));
    if (d.discount_status !== 'pending') fail(400, 'There is no discount waiting for approval.');
    const max = get('SELECT MAX(discount_pct) m FROM deal_lines WHERE deal_id=? AND tenant_id=?', d.id, ctx.tenantId).m || 0;
    if (max > discountLimit(ctx)) fail(403, `This discount (${max}%) is above your approval limit. The Owner must approve it.`);
    const status = ctx.body.approve ? 'approved' : 'rejected';
    update('deals', ctx.tenantId, d.id, stamp(ctx, { discount_status: status }, false));
    audit(ctx, 'deal', d.id, 'discount_' + status, 'discount_pct', null, max);
    notify(ctx.tenantId, d.owner_id, 'approval', `Discount ${status} on ${d.title}.`, `#/deals/${d.id}`);
    return { ok: true, status };
  });

  r.get('/api/approvals', (ctx) => {
    need(ctx, 'deals.approveDiscount');
    return all(`SELECT ${DEAL_COLS}, (SELECT MAX(discount_pct) FROM deal_lines dl WHERE dl.deal_id=d.id) AS max_discount ${DEAL_FROM} WHERE d.tenant_id=? AND d.discount_status='pending' AND d.archived_at IS NULL ORDER BY d.updated_at`, ctx.tenantId);
  });

  // --- Attachments
  r.post('/api/attachments', (ctx) => {
    const b = ctx.body;
    if (b.entity === 'deal') {
      const d = getDeal(ctx, int(b.entity_id));
      if (!canEditDeal(ctx, d)) fail(403, 'You cannot add files to this deal.');
    } else if (b.entity === 'sale') {
      const s = getRow(ctx, 'sales', int(b.entity_id));
      const mine = s.created_by === ctx.user.id || s.salesperson_id === ctx.user.id;
      const canAttach = ctx.role === 'owner' || can(ctx.role, 'sales.verify') || (can(ctx.role, 'sales.create') && (mine || can(ctx.role, 'sales.viewAll')));
      if (!canAttach) fail(403, 'Your role cannot add files to sales.');
    } else fail(400, 'Files can be attached to deals and sales.');
    return { id: saveAttachment(ctx, { ...b, entity_id: int(b.entity_id) }) };
  }, { limit: 15e6 });

  r.get('/api/attachments/:id', (ctx) => {
    const a = getRow(ctx, 'attachments', int(ctx.params.id), 'File not found.');
    if (a.entity === 'deal') getDeal(ctx, a.entity_id, { includeArchived: true });
    if (a.entity === 'sale') { const s = getRow(ctx, 'sales', a.entity_id); if (!can(ctx.role, 'sales.viewAll') && s.created_by !== ctx.user.id) fail(404, 'File not found.'); }
    const file = path.join(config.uploadDir, a.path);
    if (!file.startsWith(config.uploadDir) || !fs.existsSync(file)) fail(404, 'File not found.');
    ctx.res.writeHead(200, {
      'Content-Type': a.mime || 'application/octet-stream',
      'Content-Disposition': `${ctx.query.download ? 'attachment' : 'inline'}; filename="${a.filename.replace(/"/g, '')}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    });
    fs.createReadStream(file).pipe(ctx.res);
  });

  // --- Companies and contacts
  r.get('/api/companies', (ctx) => {
    const q = ctx.query;
    const where = ['co.tenant_id=?', q.archived === '1' ? 'co.archived_at IS NOT NULL' : 'co.archived_at IS NULL'];
    const params = [ctx.tenantId];
    if (q.q) { where.push('(co.name LIKE ? OR co.city LIKE ?)'); params.push(`%${q.q}%`, `%${q.q}%`); }
    if (q.type) { where.push('co.type=?'); params.push(q.type); }
    const { limit, offset, page } = pageParams(q, 500);
    const sc = dealScope(ctx);
    return {
      page, limit,
      total: get(`SELECT COUNT(*) n FROM companies co WHERE ${where.join(' AND ')}`, ...params).n,
      items: all(
        `SELECT co.*, (SELECT COUNT(*) FROM contacts ct WHERE ct.company_id=co.id AND ct.archived_at IS NULL) AS contacts,
           (SELECT COUNT(*) FROM deals d WHERE d.company_id=co.id AND d.archived_at IS NULL AND ${sc.sql}) AS deals,
           (SELECT SUM(d.value) FROM deals d WHERE d.company_id=co.id AND d.stage='won' AND d.archived_at IS NULL AND ${sc.sql}) AS won_value
         FROM companies co WHERE ${where.join(' AND ')} ORDER BY co.name COLLATE NOCASE LIMIT ? OFFSET ?`,
        ...sc.params, ...sc.params, ...params, limit, offset),
    };
  }, { perm: 'companies.view' });

  const companyBody = (b) => ({
    name: str(b.name, 200), type: str(b.type, 100), address: str(b.address, 500), city: str(b.city, 100),
    province: str(b.province, 100), tin: str(b.tin, 40), tags: str(b.tags, 300), notes: str(b.notes, 4000),
  });
  r.post('/api/companies', (ctx) => {
    need(ctx, 'companies.write');
    const row = companyBody(ctx.body);
    if (!row.name) fail(400, 'Company name is required.');
    const ex = get('SELECT id FROM companies WHERE tenant_id=? AND lower(name)=lower(?) AND archived_at IS NULL', ctx.tenantId, row.name);
    if (ex) fail(409, 'A company with this name already exists.', { duplicate: ex });
    const id = insert('companies', stamp(ctx, row, true));
    audit(ctx, 'company', id, 'create', 'name', null, row.name);
    return { id };
  });
  r.patch('/api/companies/:id', (ctx) => {
    need(ctx, 'companies.write');
    const c = getRow(ctx, 'companies', int(ctx.params.id), 'Company not found.');
    const row = companyBody({ ...c, ...ctx.body });
    if (!row.name) fail(400, 'Company name is required.');
    update('companies', ctx.tenantId, c.id, stamp(ctx, row, false));
    auditChanges(ctx, 'company', c.id, c, row, ['name', 'tin', 'address']);
    return { ok: true };
  });
  r.get('/api/companies/:id', (ctx) => {
    const c = getRow(ctx, 'companies', int(ctx.params.id), 'Company not found.');
    if (c.archived_at && ctx.role !== 'owner') fail(404, 'Company not found.');
    const sc = dealScope(ctx);
    const deals = all(`SELECT ${DEAL_COLS} ${DEAL_FROM} WHERE d.tenant_id=? AND d.company_id=? AND d.archived_at IS NULL AND ${sc.sql} ORDER BY d.updated_at DESC`, ctx.tenantId, c.id, ...sc.params);
    const dealIds = deals.map((d) => d.id);
    const asc = activityScope(ctx);
    const inDeals = dealIds.length ? `OR a.deal_id IN (${dealIds.join(',')})` : '';
    return {
      company: c,
      contacts: all('SELECT * FROM contacts WHERE tenant_id=? AND company_id=? AND archived_at IS NULL ORDER BY decision_maker DESC, name', ctx.tenantId, c.id),
      deals,
      products_owned: all(`SELECT p.name, p.developer_team, SUM(dl.quantity) qty, MAX(d.won_at) last_won FROM deal_lines dl JOIN deals d ON d.id=dl.deal_id JOIN products p ON p.id=dl.product_id WHERE dl.tenant_id=? AND d.company_id=? AND d.stage='won' AND d.archived_at IS NULL GROUP BY p.id ORDER BY last_won DESC`, ctx.tenantId, c.id),
      activities: all(`SELECT a.*, u.name AS owner_name FROM activities a LEFT JOIN users u ON u.id=a.owner_id WHERE a.tenant_id=? AND a.archived_at IS NULL AND (a.company_id=? ${inDeals}) AND ${asc.sql} ORDER BY COALESCE(a.done_at, a.due_at, a.created_at) DESC LIMIT 200`, ctx.tenantId, c.id, ...asc.params),
      sales: can(ctx.role, 'sales.viewAll') ? all('SELECT * FROM sales WHERE tenant_id=? AND company_id=? AND archived_at IS NULL ORDER BY sale_date DESC', ctx.tenantId, c.id) : [],
    };
  }, { perm: 'companies.view' });

  const contactBody = (b) => {
    const n = normalizePH(b.mobile);
    if (b.mobile && !n.valid) fail(400, 'That is not a valid Philippine number.');
    const email = normalizeEmail(b.email);
    if (!validEmail(email)) fail(400, 'That email address does not look right.');
    return { name: str(b.name, 200), position: str(b.position, 100), mobile: n.number || null, email: email || null, decision_maker: b.decision_maker ? 1 : 0 };
  };
  r.get('/api/contacts', (ctx) => {
    const q = ctx.query;
    const where = ['ct.tenant_id=?', 'ct.archived_at IS NULL'];
    const params = [ctx.tenantId];
    if (q.company_id) { where.push('ct.company_id=?'); params.push(int(q.company_id)); }
    if (q.q) { where.push('(ct.name LIKE ? OR ct.mobile LIKE ? OR co.name LIKE ?)'); params.push(`%${q.q}%`, `%${q.q}%`, `%${q.q}%`); }
    return all(`SELECT ct.*, co.name AS company_name FROM contacts ct LEFT JOIN companies co ON co.id=ct.company_id WHERE ${where.join(' AND ')} ORDER BY ct.name LIMIT 100`, ...params);
  }, { perm: 'companies.view' });
  r.post('/api/contacts', (ctx) => {
    need(ctx, 'companies.write');
    const row = contactBody(ctx.body);
    if (!row.name) fail(400, 'Contact name is required.');
    row.company_id = ctx.body.company_id ? getRow(ctx, 'companies', int(ctx.body.company_id)).id : null;
    return { id: insert('contacts', stamp(ctx, row, true)) };
  });
  r.patch('/api/contacts/:id', (ctx) => {
    need(ctx, 'companies.write');
    const c = getRow(ctx, 'contacts', int(ctx.params.id), 'Contact not found.');
    const row = contactBody({ ...c, ...ctx.body });
    if (!row.name) fail(400, 'Contact name is required.');
    update('contacts', ctx.tenantId, c.id, stamp(ctx, row, false));
    auditChanges(ctx, 'contact', c.id, c, row, ['mobile', 'email']);
    return { ok: true };
  });

  // --- Activities and follow-ups
  const ACT_TYPES = ['call', 'meeting', 'demo', 'site_visit', 'message', 'note', 'task'];
  r.get('/api/activities', (ctx) => {
    const q = ctx.query;
    const sc = activityScope(ctx);
    const where = ['a.tenant_id=?', 'a.archived_at IS NULL', sc.sql];
    const params = [ctx.tenantId, ...sc.params];
    if (q.mine === '1') { where.push('a.owner_id=?'); params.push(ctx.user.id); }
    if (q.deal_id) { where.push('a.deal_id=?'); params.push(int(q.deal_id)); }
    if (q.lead_id) { where.push('a.lead_id=?'); params.push(int(q.lead_id)); }
    if (q.open === '1') where.push('a.done=0 AND a.due_at IS NOT NULL');
    return all(`SELECT a.*, u.name AS owner_name, l.name AS lead_name, d.title AS deal_title FROM activities a LEFT JOIN users u ON u.id=a.owner_id LEFT JOIN leads l ON l.id=a.lead_id LEFT JOIN deals d ON d.id=a.deal_id WHERE ${where.join(' AND ')} ORDER BY a.due_at IS NULL, a.due_at LIMIT 500`, ...params);
  });

  r.post('/api/activities', (ctx) => {
    need(ctx, 'activities.write');
    const b = ctx.body;
    if (!ACT_TYPES.includes(b.type)) fail(400, 'Pick an activity type.');
    const row = { type: b.type, subject: str(b.subject, 300), notes: str(b.notes, 4000) };
    if (b.deal_id) { const d = getDeal(ctx, int(b.deal_id)); row.deal_id = d.id; row.company_id = d.company_id; row.lead_id = d.lead_id; }
    if (b.lead_id) {
      const sc = leadScope(ctx);
      const l = get(`SELECT l.* FROM leads l WHERE l.id=? AND l.tenant_id=? AND ${sc.sql}`, int(b.lead_id), ctx.tenantId, ...sc.params);
      if (!l) fail(404, 'Lead not found.');
      row.lead_id = l.id;
      run('UPDATE leads SET last_activity_at=? WHERE id=?', nowIso(), l.id);
      if (l.status === 'new' && b.done) run("UPDATE leads SET status='working' WHERE id=?", l.id);
    }
    if (b.company_id && !row.company_id) row.company_id = getRow(ctx, 'companies', int(b.company_id)).id;
    row.owner_id = b.owner_id && can(ctx.role, 'deals.assign') ? activeUser(ctx, int(b.owner_id)) : ctx.user.id;
    if (b.done) { row.done = 1; row.done_at = str(b.at, 40) || nowIso(); }
    else {
      row.due_at = str(b.due_at, 40);
      if (!row.due_at) fail(400, 'A follow-up needs a due date and time.');
    }
    if (!row.subject && !row.notes) fail(400, 'Write what happened or what needs to be done.');
    const id = insert('activities', stamp(ctx, row, true));
    if (row.deal_id) run('UPDATE deals SET updated_at=? WHERE id=?', nowIso(), row.deal_id);
    if (row.owner_id !== ctx.user.id) notify(ctx.tenantId, row.owner_id, 'task', `New task from ${ctx.user.name}: ${row.subject || row.type}.`, row.deal_id ? `#/deals/${row.deal_id}` : '#/my-day');
    return { id };
  });

  r.patch('/api/activities/:id', (ctx) => {
    need(ctx, 'activities.write');
    const a = getRow(ctx, 'activities', int(ctx.params.id), 'Activity not found.');
    if (a.owner_id !== ctx.user.id && a.created_by !== ctx.user.id && !can(ctx.role, 'deals.viewAll')) fail(403, 'This is not your activity.');
    const b = ctx.body;
    const patch = {};
    if (b.done !== undefined) { patch.done = b.done ? 1 : 0; patch.done_at = b.done ? nowIso() : null; }
    if (b.due_at !== undefined) { patch.due_at = str(b.due_at, 40); patch.reminded = 0; patch.escalated = 0; }
    if (b.subject !== undefined) patch.subject = str(b.subject, 300);
    if (b.notes !== undefined) patch.notes = str(b.notes, 4000);
    update('activities', ctx.tenantId, a.id, stamp(ctx, patch, false));
    return { ok: true };
  });

  // --- "My day"
  r.get('/api/my-day', (ctx) => {
    const uid = can(ctx.role, 'deals.viewAll') && ctx.query.user ? int(ctx.query.user) : ctx.user.id;
    const t0 = dayStart().toISOString(), t1 = dayStart(new Date(), 1).toISOString(), now = nowIso();
    const base = `SELECT a.*, l.name AS lead_name, l.mobile AS lead_mobile, d.title AS deal_title FROM activities a LEFT JOIN leads l ON l.id=a.lead_id LEFT JOIN deals d ON d.id=a.deal_id WHERE a.tenant_id=? AND a.owner_id=? AND a.done=0 AND a.archived_at IS NULL`;
    const overdue = all(`${base} AND a.due_at<? ORDER BY a.due_at LIMIT 200`, ctx.tenantId, uid, t0);
    const today = all(`${base} AND a.due_at>=? AND a.due_at<? ORDER BY a.due_at`, ctx.tenantId, uid, t0, t1);
    const upcoming = all(`${base} AND a.due_at>=? AND a.due_at<? ORDER BY a.due_at LIMIT 50`, ctx.tenantId, uid, t1, addDays(new Date(), 7).toISOString());
    const deals = all(`SELECT ${DEAL_COLS} ${DEAL_FROM} WHERE d.tenant_id=? AND d.owner_id=? AND d.archived_at IS NULL AND d.stage IN (${OPEN_STAGES.map(() => '?').join(',')}) AND d.next_step_due<? ORDER BY d.next_step_due LIMIT 100`, ctx.tenantId, uid, ...OPEN_STAGES, t1);
    const stats = get(`SELECT COUNT(*) calls, SUM(connected) connected, SUM(duration_sec) talk_sec, SUM(CASE WHEN disposition='interested' THEN 1 ELSE 0 END) interested FROM calls WHERE tenant_id=? AND agent_id=? AND started_at>=?`, ctx.tenantId, uid, t0);
    const lists = all(`SELECT cl.id, cl.name FROM call_lists cl JOIN call_list_agents g ON g.call_list_id=cl.id WHERE cl.tenant_id=? AND g.user_id=? AND cl.status='active' AND cl.archived_at IS NULL`, ctx.tenantId, uid)
      .map((l) => ({ ...l, remaining: get("SELECT COUNT(*) n FROM call_list_items WHERE call_list_id=? AND status='pending'", l.id).n }));
    return { now, overdue, today, upcoming, deals, stats, lists };
  });

}
