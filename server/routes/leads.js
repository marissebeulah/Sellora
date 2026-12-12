import { all, get, run, insert, update, tx } from '../db.js';
import { fail, str, int, intList } from '../http.js';
import { stamp, audit, auditChanges, computeScore, leadScope, getLead, activeUser, pageParams, dealScope, isDnc, notify, findOrCreateCompany, findOrCreateContact } from '../core.js';
import { can, need } from '../perm.js';
import { normalizePH, normalizeEmail, validEmail } from '../phone.js';
import { csvObjects } from '../csv.js';
import { nowIso } from '../time.js';
import { createDeal } from '../deals.js';
import { searchDirectory, getBusinesses, isSample, SIZE_OPTIONS } from '../rebphil.js';

export const LEAD_STATUSES = ['new', 'working', 'retry', 'callback', 'converted', 'closed', 'unreachable', 'bad_number', 'dnc'];

export function findDuplicate(tenantId, mobile, email, exceptId = 0) {
  return (
    (mobile && get('SELECT id, name, owner_id FROM leads WHERE tenant_id=? AND mobile=? AND archived_at IS NULL AND id<>?', tenantId, mobile, exceptId)) ||
    (email && get('SELECT id, name, owner_id FROM leads WHERE tenant_id=? AND email=? AND archived_at IS NULL AND id<>?', tenantId, email, exceptId)) ||
    null
  );
}

function roundRobin(ctx) {
  return get(
    `SELECT u.id FROM users u WHERE u.tenant_id=? AND u.role='agent' AND u.active=1
     ORDER BY (SELECT MAX(l.created_at) FROM leads l WHERE l.tenant_id=u.tenant_id AND l.owner_id=u.id) ASC NULLS FIRST, u.id LIMIT 1`,
    ctx.tenantId
  )?.id ?? null;
}

// Contact records that hold the same person as this lead (for privacy export and erase).
function personContacts(ctx, l) {
  return all(
    `SELECT id FROM contacts WHERE tenant_id=? AND (id=? OR (mobile IS NOT NULL AND mobile=?) OR (email IS NOT NULL AND lower(email)=lower(?)))`,
    ctx.tenantId, l.contact_id, l.mobile, l.email
  ).map((r) => r.id);
}

function checkRef(ctx, table, id, label) {
  if (id == null) return null;
  if (!get(`SELECT 1 FROM ${table} WHERE id=? AND tenant_id=?`, id, ctx.tenantId)) fail(400, `${label} not found.`);
  return id;
}

// One path for every lead source: quick-add, full form, import, web form, Rebphil, referrals.
export function createLead(ctx, d, { mode = 'quick', allowInvalid = false, consentSource = null } = {}) {
  const name = str(d.name, 200);
  if (!name) fail(400, 'Name is required.');
  const n = normalizePH(d.mobile);
  const email = normalizeEmail(d.email);
  if (!n.number && !email) fail(400, 'Enter a mobile number or an email.');
  if (n.number && !n.valid && !allowInvalid) fail(400, 'That is not a valid Philippine number. Use 09XX XXX XXXX or +63 9XX XXX XXXX.');
  if (!validEmail(email)) fail(400, 'That email address does not look right.');
  const source = str(d.source, 100);
  const productId = checkRef(ctx, 'products', int(d.product_id), 'Product');
  if (mode === 'quick' && (!source || (!productId && !str(d.product_interest)))) fail(400, 'Quick-add needs name, mobile, product of interest, and where they came from.');
  if (mode === 'full') {
    const missing = [];
    if (!str(d.company_name)) missing.push('company');
    if (!n.number) missing.push('mobile number');
    if (!email) missing.push('email');
    if (!str(d.industry)) missing.push('industry');
    if (!str(d.city)) missing.push('city/province');
    if (!productId && !str(d.product_interest)) missing.push('product of interest');
    if (!source) missing.push('lead source');
    if (missing.length) fail(400, `Please fill in: ${missing.join(', ')}.`);
  }
  const dup = findDuplicate(ctx.tenantId, n.number, email);
  if (dup) {
    const owner = dup.owner_id ? get('SELECT name FROM users WHERE id=?', dup.owner_id)?.name : null;
    fail(409, `Already in Sellora: ${dup.name}${owner ? ` (owned by ${owner})` : ''}.`, { duplicate: { id: dup.id, name: dup.name, owner } });
  }
  let owner = null;
  if (ctx.role === 'agent') owner = ctx.user.id;
  else if (d.owner_id && can(ctx.role, 'leads.assign')) owner = activeUser(ctx, int(d.owner_id));
  else if (ctx.settings.auto_assign === 'round_robin') owner = roundRobin(ctx);
  const consent = d.consent === true || d.consent === 1 || d.consent === '1' || d.consent === 'on' || d.consent === 'yes' || d.consent === 'true';
  const t = nowIso();
  const row = stamp(ctx, {
    name, company_name: str(d.company_name, 200), position: str(d.position, 100),
    mobile: n.number || null, mobile_status: n.number ? (n.valid ? 'valid' : 'invalid') : 'unknown',
    email: email || null, industry: str(d.industry, 100), city: str(d.city, 100), province: str(d.province, 100),
    business_size: str(d.business_size, 40), product_id: productId, product_interest: str(d.product_interest, 300),
    source, campaign_id: checkRef(ctx, 'campaigns', int(d.campaign_id), 'Campaign'),
    status: 'new', owner_id: owner, notes: str(d.notes, 4000), rebphil_id: str(d.rebphil_id, 100),
    consent: consent ? 1 : 0, consent_at: consent ? str(d.consent_at, 40) || t : null,
    consent_source: consent ? str(consentSource || d.consent_source, 200) || source : null,
    last_activity_at: t,
  }, true);
  if (row.mobile && isDnc(ctx.tenantId, row.mobile)) row.status = 'dnc';
  row.score = computeScore(row, ctx.settings);
  const id = insert('leads', row);
  audit(ctx, 'lead', id, 'create', 'source', null, source);
  if (owner && owner !== ctx.user?.id) notify(ctx.tenantId, owner, 'lead_assigned', `New lead assigned to you: ${name}.`, `#/leads/${id}`);
  return id;
}

const LEAD_COLS = `l.*, u.name AS owner_name, p.name AS product_name, cp.name AS campaign_name,
  EXISTS (SELECT 1 FROM dnc d WHERE d.tenant_id=l.tenant_id AND d.number=l.mobile) AS on_dnc`;

export function leadQuery(ctx, q) {
  const sc = leadScope(ctx);
  const where = ['l.tenant_id=?', sc.sql, q.archived === '1' ? 'l.archived_at IS NOT NULL' : 'l.archived_at IS NULL'];
  const params = [ctx.tenantId, ...sc.params];
  if (q.q) {
    const like = `%${String(q.q).trim()}%`;
    const digits = String(q.q).replace(/\D/g, '');
    where.push(`(l.name LIKE ? OR l.company_name LIKE ? OR l.email LIKE ?${digits.length >= 4 ? ' OR l.mobile LIKE ?' : ''})`);
    params.push(like, like, like, ...(digits.length >= 4 ? [`%${digits.replace(/^0/, '')}%`] : []));
  }
  if (q.status) {
    const st = String(q.status).split(',').filter((s) => LEAD_STATUSES.includes(s));
    if (st.length) { where.push(`l.status IN (${st.map(() => '?').join(',')})`); params.push(...st); }
  } else if (!q.all) where.push("l.status NOT IN ('converted','dnc')");
  if (q.source) { where.push('l.source=?'); params.push(q.source); }
  if (q.industry) { where.push('l.industry=?'); params.push(q.industry); }
  if (q.city) { where.push('(l.city LIKE ? OR l.province LIKE ?)'); params.push(`%${q.city}%`, `%${q.city}%`); }
  if (q.product_id) { where.push('l.product_id=?'); params.push(int(q.product_id)); }
  if (q.campaign_id) { where.push('l.campaign_id=?'); params.push(int(q.campaign_id)); }
  if (q.owner === 'none') where.push('l.owner_id IS NULL');
  else if (q.owner === 'me') { where.push('l.owner_id=?'); params.push(ctx.user.id); }
  else if (q.owner) { where.push('l.owner_id=?'); params.push(int(q.owner)); }
  if (q.temp === 'hot') where.push('l.score>=50');
  if (q.temp === 'warm') where.push('l.score>=25 AND l.score<50');
  if (q.temp === 'cold') where.push('l.score<25');
  if (q.min_score) { where.push('l.score>=?'); params.push(int(q.min_score)); }
  if (q.consent === '1') where.push('l.consent=1');
  if (q.list_id) { where.push("EXISTS (SELECT 1 FROM call_list_items i WHERE i.tenant_id=l.tenant_id AND i.lead_id=l.id AND i.call_list_id=? AND i.status<>'removed')"); params.push(int(q.list_id)); }
  if (q.callable === '1') where.push("l.mobile IS NOT NULL AND l.mobile_status NOT IN ('invalid','wrong') AND l.status NOT IN ('converted','closed','unreachable','dnc','bad_number') AND NOT EXISTS (SELECT 1 FROM dnc d WHERE d.tenant_id=l.tenant_id AND d.number=l.mobile)");
  const sort = { score: 'l.score DESC, l.id DESC', created: 'l.created_at DESC', name: 'l.name COLLATE NOCASE', next_call: 'l.next_call_at IS NULL, l.next_call_at' }[q.sort] || 'l.created_at DESC';
  return { where: where.join(' AND '), params, sort };
}

export default function (r) {
  r.get('/api/leads', (ctx) => {
    const { where, params, sort } = leadQuery(ctx, ctx.query);
    const { limit, offset, page } = pageParams(ctx.query);
    const from = `FROM leads l LEFT JOIN users u ON u.id=l.owner_id LEFT JOIN products p ON p.id=l.product_id LEFT JOIN campaigns cp ON cp.id=l.campaign_id WHERE ${where}`;
    return {
      total: get(`SELECT COUNT(*) n ${from}`, ...params).n,
      page, limit,
      items: all(`SELECT ${LEAD_COLS} ${from} ORDER BY ${sort} LIMIT ? OFFSET ?`, ...params, limit, offset),
    };
  }, { perm: 'leads.view' });

  r.post('/api/leads', (ctx) => {
    if (!can(ctx.role, 'leads.write') && !can(ctx.role, 'leads.referral')) fail(403, 'Your role cannot add leads.');
    const body = { ...ctx.body };
    if (ctx.role === 'partner') body.source = 'Legacy Builder agent';
    const listId = int(ctx.body.call_list_id);
    // Agents may only drop a new lead into a call list they are assigned to.
    if (listId && !can(ctx.role, 'calllists.manage') && !get('SELECT 1 FROM call_list_agents WHERE tenant_id=? AND call_list_id=? AND user_id=?', ctx.tenantId, listId, ctx.user.id)) fail(403, 'You are not assigned to that call list.');
    const id = createLead(ctx, body, { mode: ctx.body.mode === 'full' ? 'full' : 'quick' });
    if (listId && can(ctx.role, 'leads.write')) addToList(ctx, listId, [id]);
    return { id };
  });

  r.get('/api/leads/:id', (ctx) => {
    const l = getLead(ctx, int(ctx.params.id), { includeArchived: ctx.role === 'owner' });
    const lead = get(`SELECT ${LEAD_COLS} FROM leads l LEFT JOIN users u ON u.id=l.owner_id LEFT JOIN products p ON p.id=l.product_id LEFT JOIN campaigns cp ON cp.id=l.campaign_id WHERE l.id=? AND l.tenant_id=?`, l.id, ctx.tenantId);
    const calls = all('SELECT c.*, u.name AS agent_name FROM calls c LEFT JOIN users u ON u.id=c.agent_id WHERE c.tenant_id=? AND c.lead_id=? ORDER BY c.started_at DESC LIMIT 100', ctx.tenantId, l.id);
    const activities = all('SELECT a.*, u.name AS owner_name FROM activities a LEFT JOIN users u ON u.id=a.owner_id WHERE a.tenant_id=? AND a.lead_id=? AND a.archived_at IS NULL ORDER BY COALESCE(a.done_at, a.due_at, a.created_at) DESC LIMIT 100', ctx.tenantId, l.id);
    let deal = null;
    if (l.deal_id) {
      const sc = dealScope(ctx);
      deal = get(`SELECT d.id, d.title, d.stage, d.value FROM deals d WHERE d.id=? AND d.tenant_id=? AND ${sc.sql}`, l.deal_id, ctx.tenantId, ...sc.params);
    }
    const lists = all("SELECT cl.id, cl.name, i.status FROM call_list_items i JOIN call_lists cl ON cl.id=i.call_list_id WHERE i.tenant_id=? AND i.lead_id=?", ctx.tenantId, l.id);
    return { lead, calls, activities, deal, lists };
  }, { perm: 'leads.view' });

  r.patch('/api/leads/:id', (ctx) => {
    need(ctx, 'leads.write');
    const l = getLead(ctx, int(ctx.params.id));
    const b = ctx.body;
    const patch = {};
    for (const k of ['name', 'company_name', 'position', 'industry', 'city', 'province', 'business_size', 'product_interest', 'source', 'notes', 'decision_maker_name', 'best_time']) {
      if (b[k] !== undefined) patch[k] = str(b[k], k === 'notes' ? 4000 : 300);
    }
    if (patch.name === null) fail(400, 'Name is required.');
    if (b.product_id !== undefined) patch.product_id = checkRef(ctx, 'products', int(b.product_id), 'Product');
    if (b.campaign_id !== undefined) patch.campaign_id = checkRef(ctx, 'campaigns', int(b.campaign_id), 'Campaign');
    if (b.mobile !== undefined) {
      const n = normalizePH(b.mobile);
      if (b.mobile && !n.valid) fail(400, 'That is not a valid Philippine number.');
      if (n.number !== l.mobile) {
        const dup = findDuplicate(ctx.tenantId, n.number, null, l.id);
        if (dup) fail(409, `Another lead already has this number: ${dup.name}.`, { duplicate: { id: dup.id, name: dup.name } });
        patch.mobile = n.number || null;
        patch.mobile_status = n.number ? 'valid' : 'unknown';
        if (['bad_number'].includes(l.status)) patch.status = 'working';
      }
    }
    if (b.email !== undefined) {
      const e = normalizeEmail(b.email);
      if (!validEmail(e)) fail(400, 'That email address does not look right.');
      if (e && e !== l.email && findDuplicate(ctx.tenantId, null, e, l.id)) fail(409, 'Another lead already has this email.');
      patch.email = e || null;
    }
    if (b.consent !== undefined) {
      const c = !!b.consent && b.consent !== '0';
      if (c && !l.consent) Object.assign(patch, { consent: 1, consent_at: nowIso(), consent_source: str(b.consent_source, 200) || 'Recorded by ' + ctx.user.name });
      if (!c && l.consent) Object.assign(patch, { consent: 0 });
    }
    if (b.owner_id !== undefined) {
      need(ctx, 'leads.assign');
      patch.owner_id = b.owner_id ? activeUser(ctx, int(b.owner_id)) : null;
    }
    if (b.status !== undefined) {
      if (!['new', 'working', 'closed'].includes(b.status)) fail(400, 'You can set a lead to New, Working, or Closed here. Other statuses come from call outcomes.');
      if (l.status === 'dnc') fail(400, 'This number is on the Do-Not-Call list. The Owner must remove it first.');
      patch.status = b.status;
      if (b.status === 'closed') patch.close_reason = str(b.close_reason, 200) || 'Closed manually';
      if (b.status !== 'closed') { patch.attempts = 0; patch.next_call_at = null; }
    }
    if (b.next_call_at !== undefined) patch.next_call_at = str(b.next_call_at, 40);
    tx(() => {
      update('leads', ctx.tenantId, l.id, stamp(ctx, { ...patch, last_activity_at: nowIso() }, false));
      auditChanges(ctx, 'lead', l.id, l, patch, ['owner_id', 'mobile', 'email', 'status', 'consent', 'source']);
      const fresh = get('SELECT * FROM leads WHERE id=?', l.id);
      run('UPDATE leads SET score=? WHERE id=?', computeScore(fresh, ctx.settings), l.id);
      if (patch.owner_id && patch.owner_id !== l.owner_id && patch.owner_id !== ctx.user.id) notify(ctx.tenantId, patch.owner_id, 'lead_assigned', `Lead assigned to you: ${fresh.name}.`, `#/leads/${l.id}`);
    });
    return { ok: true };
  });

  r.post('/api/leads/:id/convert', (ctx) => {
    need(ctx, 'deals.write');
    const l = getLead(ctx, int(ctx.params.id));
    if (l.deal_id) fail(400, 'This lead already has a deal.');
    const b = ctx.body;
    const id = tx(() => {
      const companyId = l.company_id || findOrCreateCompany(ctx, { name: l.company_name || l.name, type: l.industry, city: l.city, province: l.province });
      const contactId = l.contact_id || findOrCreateContact(ctx, companyId, { name: l.name, mobile: l.mobile, email: l.email, position: l.position });
      const dealId = createDeal(ctx, {
        title: str(b.title, 200) || l.company_name || l.name, company_id: companyId, contact_id: contactId, lead_id: l.id,
        stage: 'new', next_step: b.next_step, next_step_due: b.next_step_due, expected_close: b.expected_close,
        source: l.source, campaign_id: l.campaign_id, owner_id: l.owner_id || ctx.user.id,
        lines: b.lines || (l.product_id ? [{ product_id: l.product_id, quantity: 1 }] : []),
      });
      update('leads', ctx.tenantId, l.id, stamp(ctx, { status: 'converted', deal_id: dealId, company_id: companyId, contact_id: contactId }, false));
      run("UPDATE call_list_items SET status='done' WHERE tenant_id=? AND lead_id=? AND status='pending'", ctx.tenantId, l.id);
      return dealId;
    });
    return { deal_id: id };
  });

  r.post('/api/leads/import', (ctx) => {
    need(ctx, 'leads.import');
    const rows = csvObjects(ctx.body.csv);
    if (!rows.length) fail(400, 'The file has no rows. Save your spreadsheet as CSV with a header row.');
    if (rows.length > 5000) fail(400, 'Import up to 5,000 rows at a time.');
    const pickCol = (row, names) => { for (const n of names) if (row[n]) return row[n]; return ''; };
    const products = all('SELECT id, name FROM products WHERE tenant_id=? AND archived_at IS NULL', ctx.tenantId);
    const result = { created: 0, duplicates: [], invalid_numbers: 0, errors: [], ids: [] };
    tx(() => {
      rows.forEach((row, i) => {
        const productName = pickCol(row, ['product', 'product_interest', 'product_of_interest', 'interest']);
        const prod = productName && products.find((p) => p.name.toLowerCase() === productName.toLowerCase());
        const d = {
          name: pickCol(row, ['name', 'full_name', 'contact_name', 'contact', 'contact_person']),
          company_name: pickCol(row, ['company', 'company_name', 'business', 'business_name', 'organization', 'school']),
          mobile: pickCol(row, ['mobile', 'mobile_number', 'phone', 'phone_number', 'contact_number', 'cellphone', 'cp', 'number']),
          email: pickCol(row, ['email', 'email_address']),
          industry: pickCol(row, ['industry', 'type', 'business_type']),
          city: pickCol(row, ['city', 'city_province', 'municipality', 'area', 'location']),
          province: pickCol(row, ['province']),
          position: pickCol(row, ['position', 'title', 'designation']),
          product_id: prod?.id, product_interest: prod ? null : productName,
          source: pickCol(row, ['source', 'lead_source']) || ctx.body.source || 'Import',
          notes: pickCol(row, ['notes', 'remarks', 'comment']),
          campaign_id: ctx.body.campaign_id, owner_id: ctx.body.owner_id,
          consent: ctx.body.consent ? 1 : pickCol(row, ['consent']),
          consent_source: ctx.body.consent_source,
        };
        if (!d.name) d.name = d.company_name;
        try {
          const id = createLead(ctx, d, { mode: 'import', allowInvalid: true });
          result.created++;
          result.ids.push(id);
          if (normalizePH(d.mobile).valid === false && d.mobile) result.invalid_numbers++;
        } catch (e) {
          if (e.status === 409) result.duplicates.push({ row: i + 2, name: d.name, existing: e.data?.duplicate?.name });
          else result.errors.push({ row: i + 2, name: d.name, message: e.message });
        }
      });
      if (ctx.body.call_list_id && result.ids.length) addToList(ctx, int(ctx.body.call_list_id), result.ids);
      audit(ctx, 'lead', null, 'import', 'rows', null, `${rows.length} rows, ${result.created} created`);
    });
    return result;
  });

  r.post('/api/leads/bulk', (ctx) => {
    const ids = intList(ctx.body.ids);
    if (!ids.length) fail(400, 'Select at least one lead.');
    const sc = leadScope(ctx);
    const visible = all(`SELECT l.id, l.owner_id FROM leads l WHERE l.tenant_id=? AND ${sc.sql} AND l.id IN (${ids.map(() => '?').join(',')})`, ctx.tenantId, ...sc.params, ...ids);
    const vids = visible.map((v) => v.id);
    return tx(() => {
      if (ctx.body.action === 'assign') {
        need(ctx, 'leads.assign');
        const owner = ctx.body.owner_id ? activeUser(ctx, int(ctx.body.owner_id)) : null;
        for (const v of visible) {
          run('UPDATE leads SET owner_id=?, updated_at=?, updated_by=? WHERE id=? AND tenant_id=?', owner, nowIso(), ctx.user.id, v.id, ctx.tenantId);
          if (v.owner_id !== owner) audit(ctx, 'lead', v.id, 'update', 'owner_id', v.owner_id, owner);
        }
        if (owner && owner !== ctx.user.id) notify(ctx.tenantId, owner, 'lead_assigned', `${visible.length} leads were assigned to you.`, '#/leads?owner=me');
        return { updated: visible.length };
      }
      if (ctx.body.action === 'add_to_list') {
        need(ctx, 'calllists.manage');
        return { added: addToList(ctx, int(ctx.body.call_list_id), vids) };
      }
      if (ctx.body.action === 'archive') {
        if (ctx.role !== 'owner') fail(403, 'Only the Owner can delete (archive) records.');
        for (const id of vids) {
          run('UPDATE leads SET archived_at=?, archived_by=? WHERE id=? AND tenant_id=?', nowIso(), ctx.user.id, id, ctx.tenantId);
          audit(ctx, 'lead', id, 'archive');
        }
        return { archived: vids.length };
      }
      fail(400, 'Unknown action.');
    });
  });

  // --- Do-Not-Call list
  r.get('/api/dnc', (ctx) => {
    if (!can(ctx.role, 'dialer.use') && !can(ctx.role, 'leads.write')) fail(403, 'Not allowed.');
    return all('SELECT d.*, u.name AS added_by FROM dnc d LEFT JOIN users u ON u.id=d.created_by WHERE d.tenant_id=? ORDER BY d.id DESC LIMIT 2000', ctx.tenantId);
  });
  r.post('/api/dnc', (ctx) => {
    if (!can(ctx.role, 'dialer.use') && !can(ctx.role, 'leads.write')) fail(403, 'Not allowed.');
    const n = normalizePH(ctx.body.number);
    if (!n.valid) fail(400, 'Enter a valid Philippine number.');
    run('INSERT OR IGNORE INTO dnc(tenant_id, number, reason, created_by, created_at) VALUES(?,?,?,?,?)', ctx.tenantId, n.number, str(ctx.body.reason, 200), ctx.user.id, nowIso());
    run("UPDATE leads SET status='dnc', next_call_at=NULL WHERE tenant_id=? AND mobile=?", ctx.tenantId, n.number);
    run("UPDATE call_list_items SET status='removed' WHERE tenant_id=? AND status='pending' AND lead_id IN (SELECT id FROM leads WHERE tenant_id=? AND mobile=?)", ctx.tenantId, ctx.tenantId, n.number);
    audit(ctx, 'dnc', null, 'add', 'number', null, n.number);
    return { ok: true, number: n.number };
  });
  r.delete('/api/dnc/:id', (ctx) => {
    if (ctx.role !== 'owner') fail(403, 'Only the Owner can remove a number from the Do-Not-Call list.');
    const d = get('SELECT * FROM dnc WHERE id=? AND tenant_id=?', int(ctx.params.id), ctx.tenantId);
    if (!d) fail(404, 'Not found.');
    run('DELETE FROM dnc WHERE id=? AND tenant_id=?', d.id, ctx.tenantId);
    run("UPDATE leads SET status='working' WHERE tenant_id=? AND mobile=? AND status='dnc'", ctx.tenantId, d.number);
    audit(ctx, 'dnc', null, 'remove', 'number', d.number, null);
    return { ok: true };
  });

  // --- Data Privacy Act (RA 10173): export or erase a person's data on request. Owner only.
  r.get('/api/leads/:id/personal-data', (ctx) => {
    if (ctx.role !== 'owner') fail(403, 'Only the Owner can handle data requests.');
    const l = getLead(ctx, int(ctx.params.id), { includeArchived: true });
    audit(ctx, 'lead', l.id, 'privacy_export');
    return {
      exported_at: nowIso(),
      lead: l,
      contacts: personContacts(ctx, l).map((id) => get('SELECT name, position, mobile, email, created_at FROM contacts WHERE id=?', id)),
      calls: all('SELECT started_at, direction, number, duration_sec, disposition, notes FROM calls WHERE tenant_id=? AND lead_id=?', ctx.tenantId, l.id),
      activities: all('SELECT type, subject, notes, due_at, done_at FROM activities WHERE tenant_id=? AND lead_id=?', ctx.tenantId, l.id),
      messages: all("SELECT event, status, created_at, payload FROM outbox WHERE tenant_id=? AND target='sms' AND json_extract(payload,'$.lead_id')=?", ctx.tenantId, l.id).map((m) => ({ ...m, payload: JSON.parse(m.payload) })),
    };
  });
  r.post('/api/leads/:id/erase', (ctx) => {
    if (ctx.role !== 'owner') fail(403, 'Only the Owner can handle data requests.');
    const l = getLead(ctx, int(ctx.params.id), { includeArchived: true });
    const T = ctx.tenantId;
    tx(() => {
      update('leads', T, l.id, {
        name: 'Erased on request', company_name: null, position: null, mobile: null, email: null, notes: null,
        decision_maker_name: null, best_time: null, rebphil_id: null, product_interest: null, city: null, province: null,
        status: 'closed', close_reason: 'Erased on data subject request', archived_at: nowIso(), archived_by: ctx.user.id,
      });
      // The same person as a contact (created when the lead became a deal, or with the same number or email).
      for (const id of personContacts(ctx, l)) {
        run("UPDATE contacts SET name='Erased on request', position=NULL, mobile=NULL, email=NULL, updated_at=? WHERE id=? AND tenant_id=?", nowIso(), id, T);
      }
      run("UPDATE calls SET number='erased', notes=NULL WHERE tenant_id=? AND (lead_id=? OR (number=? AND ? IS NOT NULL))", T, l.id, l.mobile, l.mobile);
      run('UPDATE activities SET subject=NULL, notes=NULL WHERE tenant_id=? AND lead_id=?', T, l.id);
      run("UPDATE call_list_items SET status='removed' WHERE tenant_id=? AND lead_id=?", T, l.id);
      run("UPDATE dial_requests SET number='erased', name=NULL, status='done' WHERE tenant_id=? AND lead_id=?", T, l.id);
      // Unsent text messages are cancelled; the text of sent ones is removed.
      run("DELETE FROM outbox WHERE tenant_id=? AND target='sms' AND status<>'sent' AND json_extract(payload,'$.lead_id')=?", T, l.id);
      run(`UPDATE outbox SET payload='{"erased":true}' WHERE tenant_id=? AND target='sms' AND json_extract(payload,'$.lead_id')=?`, T, l.id);
      // Old values kept in the change history.
      run("UPDATE audit_log SET old_value=CASE WHEN old_value IS NULL THEN NULL ELSE 'erased' END, new_value=CASE WHEN new_value IS NULL THEN NULL ELSE 'erased' END WHERE tenant_id=? AND entity='lead' AND entity_id=? AND field IN ('mobile','email')", T, l.id);
      audit(ctx, 'lead', l.id, 'privacy_erase');
    });
    // The number stays on the Do-Not-Call list if it was there, so the person is never called again.
    return { ok: true };
  });

  // --- Rebphil directory lead finder
  r.get('/api/finder', async (ctx) => {
    let items;
    try {
      items = await searchDirectory(ctx.query);
    } catch (e) {
      fail(502, 'The Rebphil directory is not reachable right now. Try again in a minute.');
    }
    items = items.slice(0, 500);
    const known = new Map(all('SELECT id, rebphil_id, mobile FROM leads WHERE tenant_id=? AND (rebphil_id IS NOT NULL OR mobile IS NOT NULL)', ctx.tenantId).flatMap((l) => [[l.rebphil_id, l.id], [l.mobile, l.id]]));
    return {
      sample: isSample(), sizes: SIZE_OPTIONS,
      items: items.map((b) => ({ ...b, lead_id: known.get(b.id) || known.get(normalizePH(b.mobile).number) || null, on_dnc: isDnc(ctx.tenantId, normalizePH(b.mobile).number) })),
    };
  }, { perm: 'finder.use' });

  r.post('/api/finder/import', async (ctx) => {
    need(ctx, 'leads.write');
    const ids = Array.isArray(ctx.body.ids) ? ctx.body.ids.map(String).slice(0, 1000) : [];
    if (!ids.length) fail(400, 'Select at least one business.');
    let biz;
    try {
      biz = await getBusinesses(ids);
    } catch {
      fail(502, 'The Rebphil directory is not reachable right now.');
    }
    const out = { created: 0, existing: 0, list_id: null };
    tx(() => {
      const leadIds = [];
      for (const b of biz) {
        try {
          const id = createLead(ctx, {
            name: b.contact_name || b.business_name, company_name: b.business_name, position: b.position, mobile: b.mobile, email: b.email,
            industry: b.industry, city: b.city, province: b.province, business_size: b.size, rebphil_id: b.id,
            source: 'Rebphil directory', consent: 1, consent_at: b.opted_in_at, product_id: ctx.body.product_id,
          }, { mode: 'import', consentSource: 'Rebphil directory opt-in' });
          leadIds.push(id);
          out.created++;
        } catch (e) {
          if (e.status === 409 && e.data?.duplicate) { leadIds.push(e.data.duplicate.id); out.existing++; }
          else throw e;
        }
      }
      if (ctx.body.call_list_name && can(ctx.role, 'calllists.manage')) {
        out.list_id = createCallList(ctx, { name: ctx.body.call_list_name, script_id: ctx.body.script_id, product_id: ctx.body.product_id, agent_ids: ctx.body.agent_ids, filters: { source: 'Rebphil directory' } });
        addToList(ctx, out.list_id, leadIds);
      }
    });
    return out;
  });
}

// Shared with call-list routes.
export function createCallList(ctx, b) {
  const name = str(b.name, 200);
  if (!name) fail(400, 'Give the call list a name.');
  const id = insert('call_lists', stamp(ctx, {
    name, description: str(b.description, 1000), script_id: checkRef(ctx, 'scripts', int(b.script_id), 'Script'),
    product_id: checkRef(ctx, 'products', int(b.product_id), 'Product'), status: 'active', filters: JSON.stringify(b.filters || {}),
  }, true));
  setListAgents(ctx, id, b.agent_ids);
  audit(ctx, 'call_list', id, 'create', 'name', null, name);
  return id;
}

export function setListAgents(ctx, listId, agentIds) {
  run('DELETE FROM call_list_agents WHERE tenant_id=? AND call_list_id=?', ctx.tenantId, listId);
  for (const a of agentIds || []) {
    const uid = activeUser(ctx, int(a));
    run('INSERT OR IGNORE INTO call_list_agents(tenant_id, call_list_id, user_id) VALUES(?,?,?)', ctx.tenantId, listId, uid);
  }
  const ids = (agentIds || []).map(int).filter((x) => x && x !== ctx.user.id);
  if (ids.length) {
    const l = get('SELECT name FROM call_lists WHERE id=?', listId);
    notify(ctx.tenantId, ids, 'call_list', `You were assigned the call list "${l.name}".`, `#/call-lists/${listId}`);
  }
}

export function addToList(ctx, listId, leadIds) {
  if (!get('SELECT 1 FROM call_lists WHERE id=? AND tenant_id=? AND archived_at IS NULL', listId, ctx.tenantId)) fail(404, 'Call list not found.');
  let n = 0;
  const t = nowIso();
  for (const id of leadIds) {
    const l = get("SELECT id, mobile, status, mobile_status FROM leads WHERE id=? AND tenant_id=? AND archived_at IS NULL", id, ctx.tenantId);
    if (!l || !l.mobile || ['dnc', 'converted', 'bad_number'].includes(l.status) || isDnc(ctx.tenantId, l.mobile)) continue;
    const r = run("INSERT INTO call_list_items(tenant_id, call_list_id, lead_id, status, added_at) VALUES(?,?,?,?,?) ON CONFLICT(call_list_id, lead_id) DO UPDATE SET status='pending' WHERE status='removed'", ctx.tenantId, listId, id, 'pending', t);
    n += Number(r.changes);
  }
  return n;
}

