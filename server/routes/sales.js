import { all, get, run, insert, update, tx } from '../db.js';
import { fail, str, int, num } from '../http.js';
import { stamp, audit, auditChanges, getRow, activeUser, pageParams, findOrCreateCompany, findOrCreateContact, leadScope } from '../core.js';
import { can, need, discountLimit } from '../perm.js';
import { priceLines, saveLines, handoffWon, applyDiscountRule } from '../deals.js';
import { saveAttachment } from './deals.js';
import { csvObjects } from '../csv.js';
import { normalizePH, normalizeEmail } from '../phone.js';
import { nowIso, manilaDate, addDays } from '../time.js';

const PRICING_MODELS = ['one_time', 'monthly', 'yearly', 'per_learner_year', 'per_unit', 'per_booking', 'per_user_month'];
const PAYMENT_STATUS = ['paid', 'partial', 'not_paid'];
const PAYMENT_METHODS = ['GCash', 'Cash', 'Bank transfer', 'Check', 'Maya', 'Other'];
const ownerOnly = (ctx, what) => { if (ctx.role !== 'owner') fail(403, `Only the Owner can ${what}.`); };

export function recordSale(ctx, b, { imported = false } = {}) {
  need(ctx, 'sales.create');
  const priced = priceLines(ctx, b.lines);
  if (!priced.lines.length) fail(400, 'Add at least one product from the price list.');
  // A recorded sale is Won at once and goes straight to delivery and billing, so it cannot wait
  // for a discount approval. Above-limit discounts go through a deal instead.
  if (!imported && priced.maxDiscount > discountLimit(ctx)) {
    fail(400, `A ${priced.maxDiscount}% discount is above your ${discountLimit(ctx)}% limit. Create a deal instead so the Owner can approve the discount, or lower it.`);
  }
  const saleDate = str(b.sale_date, 20) || manilaDate();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(saleDate)) fail(400, 'Sale date must look like 2026-12-31.');
  const status = PAYMENT_STATUS.includes(b.payment_status) ? b.payment_status : 'not_paid';
  const received = status === 'paid' && b.amount_received == null ? priced.total : num(b.amount_received);
  if (received < 0) fail(400, 'Amount received cannot be negative.');
  const method = b.payment_method && PAYMENT_METHODS.includes(b.payment_method) ? b.payment_method : str(b.payment_method, 40);
  const seller = b.salesperson_id && ['owner', 'manager', 'admin'].includes(ctx.role) ? activeUser(ctx, int(b.salesperson_id)) : ctx.user.id;
  const source = str(b.source, 100);
  const campaignId = b.campaign_id ? getRow(ctx, 'campaigns', int(b.campaign_id), 'Campaign not found.').id : null;

  return tx(() => {
    let companyId = b.company_id ? getRow(ctx, 'companies', int(b.company_id), 'Customer not found.').id : null;
    if (!companyId) {
      const c = b.company || {};
      if (!str(c.name)) fail(400, 'Pick an existing customer or type the new customer name.');
      companyId = findOrCreateCompany(ctx, { name: c.name, type: str(c.type, 100), city: str(c.city, 100) });
    }
    let contactId = b.contact_id ? getRow(ctx, 'contacts', int(b.contact_id), 'Contact not found.').id : null;
    if (!contactId && b.contact && str(b.contact.name)) {
      const n = normalizePH(b.contact.mobile);
      contactId = findOrCreateContact(ctx, companyId, { name: b.contact.name, mobile: n.valid ? n.number : null, email: normalizeEmail(b.contact.email) || null });
    }
    const company = get('SELECT name FROM companies WHERE id=?', companyId);
    const product = priced.lines[0]._name + (priced.lines.length > 1 ? ` +${priced.lines.length - 1}` : '');
    const t = nowIso();
    const wonAt = new Date(saleDate + 'T12:00:00+08:00').toISOString();
    const dealRow = stamp(ctx, {
      title: `${company.name} — ${product}`, company_id: companyId, contact_id: contactId,
      stage: 'won', probability: 100, value: priced.value, owner_id: seller,
      next_step: 'Deliver and onboard', next_step_due: addDays(new Date(), 2).toISOString(),
      payment_terms: str(b.payment_terms, 300) || ({ paid: 'Fully paid', partial: 'Partly paid', not_paid: 'Not yet paid' })[status],
      source, campaign_id: campaignId, stage_changed_at: t, won_at: wonAt, closed_at: wonAt,
    }, true);
    const dealId = insert('deals', dealRow);
    saveLines(ctx, dealId, priced);
    if (!imported) applyDiscountRule(ctx, dealId, priced);
    const verified = ctx.role === 'owner' ? 1 : 0;
    const saleId = insert('sales', stamp(ctx, {
      deal_id: dealId, company_id: companyId, contact_id: contactId, source, campaign_id: campaignId, salesperson_id: seller,
      sale_date: saleDate, subtotal: priced.subtotal, discount: priced.discount, vat: priced.vat, total: priced.total,
      payment_status: status, amount_received: received, payment_method: method, notes: str(b.notes, 4000),
      verified, verified_by: verified ? ctx.user.id : null, verified_at: verified ? t : null,
    }, true));
    audit(ctx, 'deal', dealId, 'create', 'stage', null, 'won');
    audit(ctx, 'deal', dealId, 'create', 'value', null, priced.value);
    audit(ctx, 'sale', saleId, 'create', 'total', null, priced.total);
    if (b.attachment?.data) saveAttachment(ctx, { entity: 'sale', entity_id: saleId, kind: 'receipt', ...b.attachment });
    if (!imported) handoffWon(ctx, { ...dealRow, id: dealId });
    if (b.lead_id) {
      const sc = leadScope(ctx);
      const l = get(`SELECT l.id FROM leads l WHERE l.id=? AND l.tenant_id=? AND ${sc.sql}`, int(b.lead_id), ctx.tenantId, ...sc.params);
      if (l) {
        run("UPDATE leads SET status='converted', deal_id=?, company_id=? WHERE id=?", dealId, companyId, l.id);
        run("UPDATE call_list_items SET status='done' WHERE tenant_id=? AND lead_id=? AND status='pending'", ctx.tenantId, l.id);
      }
    }
    return { id: saleId, deal_id: dealId, total: priced.total, verified: !!verified };
  });
}

export default function (r) {
  // --- Product catalog and price list (only the Owner edits)
  r.get('/api/products', (ctx) => {
    const where = ['tenant_id=?', ctx.query.archived === '1' ? 'archived_at IS NOT NULL' : 'archived_at IS NULL'];
    if (ctx.query.active === '1') where.push('active=1');
    return all(`SELECT * FROM products WHERE ${where.join(' AND ')} ORDER BY developer_team, name, edition`, ctx.tenantId);
  }, { perm: 'products.view' });

  const productBody = (b) => ({
    name: str(b.name, 200), developer_team: str(b.developer_team, 100), edition: str(b.edition, 60),
    kind: ['software', 'hardware', 'service', 'bundle', 'addon'].includes(b.kind) ? b.kind : 'software',
    pricing_model: PRICING_MODELS.includes(b.pricing_model) ? b.pricing_model : null,
    price: Math.max(num(b.price), 0), maintenance_pct: Math.max(num(b.maintenance_pct), 0),
    description: str(b.description, 4000), active: b.active === false || b.active === 0 || b.active === '0' ? 0 : 1,
  });
  r.post('/api/products', (ctx) => {
    ownerOnly(ctx, 'edit the price list');
    const row = productBody(ctx.body);
    if (!row.name) fail(400, 'Product name is required.');
    const id = insert('products', stamp(ctx, row, true));
    audit(ctx, 'product', id, 'create', 'price', null, row.price);
    return { id };
  });
  r.patch('/api/products/:id', (ctx) => {
    ownerOnly(ctx, 'edit the price list');
    const p = getRow(ctx, 'products', int(ctx.params.id), 'Product not found.');
    const row = productBody({ ...p, ...ctx.body });
    if (!row.name) fail(400, 'Product name is required.');
    update('products', ctx.tenantId, p.id, stamp(ctx, row, false));
    auditChanges(ctx, 'product', p.id, p, row, ['price', 'maintenance_pct', 'pricing_model', 'edition', 'active', 'name']);
    return { ok: true };
  });

  // --- Record a sale (sales closed outside the dialer)
  r.post('/api/sales', (ctx) => recordSale(ctx, ctx.body), { limit: 15e6 });

  r.get('/api/sales', (ctx) => {
    const q = ctx.query;
    const where = ['s.tenant_id=?', 's.archived_at IS NULL'];
    const params = [ctx.tenantId];
    if (!can(ctx.role, 'sales.viewAll')) { where.push('(s.salesperson_id=? OR s.created_by=?)'); params.push(ctx.user.id, ctx.user.id); }
    if (q.verified === '0') where.push('s.verified=0');
    if (q.from) { where.push('s.sale_date>=?'); params.push(q.from); }
    if (q.to) { where.push('s.sale_date<=?'); params.push(q.to); }
    if (q.campaign_id) { where.push('s.campaign_id=?'); params.push(int(q.campaign_id)); }
    const { limit, offset, page } = pageParams(q, 500);
    const from = `FROM sales s LEFT JOIN companies c ON c.id=s.company_id LEFT JOIN users u ON u.id=s.salesperson_id LEFT JOIN campaigns cp ON cp.id=s.campaign_id WHERE ${where.join(' AND ')}`;
    return {
      page, limit, total: get(`SELECT COUNT(*) n ${from}`, ...params).n,
      items: all(
        `SELECT s.*, c.name AS company_name, u.name AS salesperson_name, cp.name AS campaign_name,
           (SELECT group_concat(p.name, ', ') FROM deal_lines dl JOIN products p ON p.id=dl.product_id WHERE dl.deal_id=s.deal_id) AS products,
           (SELECT id FROM attachments a WHERE a.tenant_id=s.tenant_id AND a.entity='sale' AND a.entity_id=s.id ORDER BY id DESC LIMIT 1) AS attachment_id
         ${from} ORDER BY s.sale_date DESC, s.id DESC LIMIT ? OFFSET ?`, ...params, limit, offset),
    };
  });

  r.post('/api/sales/:id/verify', (ctx) => {
    need(ctx, 'sales.verify');
    const s = getRow(ctx, 'sales', int(ctx.params.id), 'Sale not found.');
    const patch = { verified: 1, verified_by: ctx.user.id, verified_at: nowIso() };
    if (ctx.body.payment_status && PAYMENT_STATUS.includes(ctx.body.payment_status)) patch.payment_status = ctx.body.payment_status;
    if (ctx.body.amount_received != null) patch.amount_received = num(ctx.body.amount_received);
    update('sales', ctx.tenantId, s.id, stamp(ctx, patch, false));
    audit(ctx, 'sale', s.id, 'verify_payment', 'amount_received', s.amount_received, patch.amount_received ?? s.amount_received);
    return { ok: true };
  });

  r.post('/api/sales/import', (ctx) => {
    ownerOnly(ctx, 'import past sales');
    const rows = csvObjects(ctx.body.csv);
    if (!rows.length) fail(400, 'The file has no rows.');
    if (rows.length > 3000) fail(400, 'Import up to 3,000 sales at a time.');
    const products = all('SELECT id, name FROM products WHERE tenant_id=? AND archived_at IS NULL', ctx.tenantId);
    const users = all('SELECT id, email, name FROM users WHERE tenant_id=?', ctx.tenantId);
    const campaigns = all('SELECT id, name FROM campaigns WHERE tenant_id=?', ctx.tenantId);
    const out = { created: 0, errors: [] };
    const statusMap = { paid: 'paid', 'fully paid': 'paid', partial: 'partial', 'partly paid': 'partial', 'not paid': 'not_paid', unpaid: 'not_paid', not_paid: 'not_paid' };
    rows.forEach((row, i) => {
      try {
        const prodName = row.product || row.product_name || '';
        const prod = products.find((p) => p.name.toLowerCase() === prodName.toLowerCase());
        if (!prod) throw new Error(`Product "${prodName}" is not in the price list.`);
        const sp = row.salesperson || row.salesperson_email || '';
        const user = users.find((u) => u.email.toLowerCase() === sp.toLowerCase() || u.name.toLowerCase() === sp.toLowerCase());
        const camp = campaigns.find((c) => c.name.toLowerCase() === String(row.campaign || '').toLowerCase());
        recordSale(ctx, {
          company: { name: row.customer || row.company || row.customer_name },
          contact: { name: row.contact || row.contact_name, mobile: row.mobile, email: row.email },
          lines: [{ product_id: prod.id, quantity: row.quantity || 1, unit_price: row.unit_price || null, discount_pct: row.discount_pct || 0 }],
          sale_date: row.date || row.sale_date, source: row.source, campaign_id: camp?.id, salesperson_id: user?.id,
          payment_status: statusMap[String(row.payment_status || '').toLowerCase()] || 'paid',
          amount_received: row.amount_received === '' || row.amount_received == null ? undefined : row.amount_received,
          payment_method: row.payment_method, notes: row.notes || 'Imported past sale',
        }, { imported: true });
        out.created++;
      } catch (e) {
        out.errors.push({ row: i + 2, message: e.message });
      }
    });
    audit(ctx, 'sale', null, 'import', 'rows', null, `${rows.length} rows, ${out.created} created`);
    return out;
  });

  // --- Ad campaigns with cost per lead, cost per sale, revenue, and ROAS
  r.get('/api/campaigns', (ctx) => {
    if (!can(ctx.role, 'campaigns.view') && !can(ctx.role, 'sales.create') && !can(ctx.role, 'leads.write')) fail(403, 'Not allowed.');
    const rows = all('SELECT * FROM campaigns WHERE tenant_id=? AND archived_at IS NULL ORDER BY COALESCE(start_date, created_at) DESC', ctx.tenantId);
    if (!can(ctx.role, 'campaigns.view')) return rows.map(({ id, name, channel }) => ({ id, name, channel }));
    return rows.map((c) => {
      const leads = get('SELECT COUNT(*) n FROM leads WHERE tenant_id=? AND campaign_id=? AND archived_at IS NULL', ctx.tenantId, c.id).n;
      const won = get("SELECT COUNT(*) n, COALESCE(SUM(value),0) revenue FROM deals WHERE tenant_id=? AND campaign_id=? AND stage='won' AND archived_at IS NULL", ctx.tenantId, c.id);
      const spend = c.ad_spend || 0;
      return {
        ...c, leads, sales: won.n, revenue: won.revenue,
        cost_per_lead: leads ? spend / leads : null, cost_per_sale: won.n ? spend / won.n : null,
        roas: spend ? won.revenue / spend : null,
      };
    });
  });
  const campaignBody = (b) => ({
    name: str(b.name, 200), channel: str(b.channel, 60), start_date: str(b.start_date, 20), end_date: str(b.end_date, 20),
    ad_spend: Math.max(num(b.ad_spend), 0), notes: str(b.notes, 2000),
  });
  r.post('/api/campaigns', (ctx) => {
    ownerOnly(ctx, 'add ad campaigns');
    const row = campaignBody(ctx.body);
    if (!row.name) fail(400, 'Campaign name is required.');
    const id = insert('campaigns', stamp(ctx, row, true));
    audit(ctx, 'campaign', id, 'create', 'ad_spend', null, row.ad_spend);
    return { id };
  });
  r.patch('/api/campaigns/:id', (ctx) => {
    ownerOnly(ctx, 'edit ad campaigns');
    const c = getRow(ctx, 'campaigns', int(ctx.params.id), 'Campaign not found.');
    const row = campaignBody({ ...c, ...ctx.body });
    update('campaigns', ctx.tenantId, c.id, stamp(ctx, row, false));
    auditChanges(ctx, 'campaign', c.id, c, row, ['ad_spend', 'name']);
    return { ok: true };
  });
}

export { PRICING_MODELS, PAYMENT_METHODS };
