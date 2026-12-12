// Deal rules: line pricing, discount approval, stage gates (Section 4), Won hand-off.
import { all, get, run, insert, update, tx } from './db.js';
import { fail, num, int, str } from './http.js';
import { audit, notify, ownerIds, enqueue, stamp } from './core.js';
import { can, discountLimit } from './perm.js';
import { STAGE_KEYS, OPEN_STAGES, stageProb, stageName } from './settings.js';
import { nowIso } from './time.js';

const round2 = (n) => Math.round(n * 100) / 100;

export function priceLines(ctx, input) {
  const s = ctx.settings;
  const lines = [];
  let subtotal = 0, discount = 0, maxDisc = 0;
  for (const l of input || []) {
    const pid = int(l.product_id);
    if (!pid) continue;
    const p = get('SELECT * FROM products WHERE id=? AND tenant_id=? AND archived_at IS NULL', pid, ctx.tenantId);
    if (!p) fail(400, 'A product on this deal was not found in the price list.');
    const qty = num(l.quantity, 1);
    if (qty <= 0) fail(400, `Quantity for ${p.name} must be more than zero.`);
    // Only the Owner may set a price different from the price list.
    const unit = ctx.role === 'owner' && l.unit_price != null && l.unit_price !== '' ? num(l.unit_price) : p.price;
    const disc = Math.min(Math.max(num(l.discount_pct), 0), 100);
    const gross = qty * unit;
    const d = (gross * disc) / 100;
    subtotal += gross;
    discount += d;
    maxDisc = Math.max(maxDisc, disc);
    lines.push({ product_id: pid, edition: p.edition, quantity: qty, unit_price: unit, discount_pct: disc, line_total: round2(gross - d), _name: p.name });
  }
  const net = subtotal - discount;
  const vat = s.prices_include_vat ? (net * s.vat_pct) / (100 + s.vat_pct) : (net * s.vat_pct) / 100;
  const total = s.prices_include_vat ? net : net + vat;
  return {
    lines,
    subtotal: round2(subtotal), discount: round2(discount), vat: round2(vat), total: round2(total),
    value: round2(s.prices_include_vat ? net - vat : net),
    maxDiscount: maxDisc,
  };
}

// Totals for lines already saved on a deal (no price-list lookups, so archived products still show).
export function totalsOf(ctx, lines) {
  const s = ctx.settings;
  let subtotal = 0, discount = 0;
  for (const l of lines) { const g = l.quantity * l.unit_price; subtotal += g; discount += (g * l.discount_pct) / 100; }
  const net = subtotal - discount;
  const vat = s.prices_include_vat ? (net * s.vat_pct) / (100 + s.vat_pct) : (net * s.vat_pct) / 100;
  return { subtotal: round2(subtotal), discount: round2(discount), vat: round2(vat), total: round2(s.prices_include_vat ? net : net + vat) };
}

export function saveLines(ctx, dealId, priced) {
  run('DELETE FROM deal_lines WHERE deal_id=? AND tenant_id=?', dealId, ctx.tenantId);
  for (const l of priced.lines) {
    const { _name, ...row } = l;
    insert('deal_lines', { ...row, tenant_id: ctx.tenantId, deal_id: dealId });
  }
}

export function dealLines(ctx, dealId) {
  return all(
    `SELECT dl.*, p.name AS product_name, p.developer_team, p.pricing_model FROM deal_lines dl
     JOIN products p ON p.id=dl.product_id WHERE dl.deal_id=? AND dl.tenant_id=? ORDER BY dl.id`,
    dealId, ctx.tenantId
  );
}

function hasAttachment(ctx, dealId, kind) {
  return !!get("SELECT 1 FROM attachments WHERE tenant_id=? AND entity='deal' AND entity_id=? AND kind=?", ctx.tenantId, dealId, kind);
}

function hasContact(ctx, deal) {
  const viaCall = get(
    'SELECT 1 FROM calls WHERE tenant_id=? AND (deal_id=? OR (lead_id IS NOT NULL AND lead_id=?)) LIMIT 1',
    ctx.tenantId, deal.id, deal.lead_id
  );
  const viaAct = get(
    `SELECT 1 FROM activities WHERE tenant_id=? AND done=1 AND type IN ('call','message','meeting','demo','site_visit')
     AND (deal_id=? OR (lead_id IS NOT NULL AND lead_id=?)) AND archived_at IS NULL LIMIT 1`,
    ctx.tenantId, deal.id, deal.lead_id
  );
  return !!(viaCall || viaAct);
}

// What is missing before this deal may move into `stage`.
export function missingFor(ctx, deal, stage) {
  const m = [];
  const lines = get('SELECT COUNT(*) n FROM deal_lines WHERE deal_id=? AND tenant_id=?', deal.id, ctx.tenantId).n;
  switch (stage) {
    case 'new':
      if (!deal.contact_id && !deal.company_id) m.push('Company or contact');
      if (!deal.source) m.push('Lead source');
      if (!lines) m.push('At least one product');
      break;
    case 'contacted':
      if (!hasContact(ctx, deal)) m.push('A logged call or message');
      break;
    case 'qualified':
      if (!deal.budget) m.push('Budget');
      if (!deal.decision_maker) m.push('Decision maker');
      if (!deal.timeline) m.push('Timeline');
      break;
    case 'demo':
      if (!deal.demo_at) m.push('Demo date');
      if (!deal.demo_notes) m.push('Demo notes');
      break;
    case 'proposal':
      if (!hasAttachment(ctx, deal.id, 'proposal')) m.push('Proposal or quote file (attach it as "Proposal sent")');
      break;
    case 'negotiation':
      if (!deal.client_feedback) m.push('Client feedback');
      break;
    case 'won':
      if (!hasAttachment(ctx, deal.id, 'proposal')) m.push('Accepted proposal file');
      if (!hasAttachment(ctx, deal.id, 'moa_po')) m.push('Signed MOA or PO');
      if (!deal.payment_terms) m.push('First payment terms');
      if (!lines) m.push('At least one product');
      break;
    case 'lost':
      if (!deal.lost_reason || !ctx.settings.lost_reasons.includes(deal.lost_reason)) m.push('Lost reason');
      break;
  }
  if (['proposal', 'negotiation', 'won'].includes(stage) && deal.discount_status === 'pending') m.push('Discount approval from the Owner');
  if (['proposal', 'negotiation', 'won'].includes(stage) && deal.discount_status === 'rejected') m.push('A lower discount (the requested discount was rejected)');
  return m;
}

export function stageChecklist(ctx, deal) {
  return ctx.settings.stages.map((s) => ({ key: s.key, name: s.name, requires: s.requires, missing: missingFor(ctx, deal, s.key) }));
}

export function canEditDeal(ctx, deal) {
  if (!can(ctx.role, 'deals.write')) return false;
  if (can(ctx.role, 'deals.viewAll')) return true;
  return deal.owner_id === ctx.user.id;
}

export function applyDiscountRule(ctx, dealId, priced, before = null) {
  const limit = discountLimit(ctx);
  if (priced.maxDiscount > limit) {
    run("UPDATE deals SET discount_status='pending' WHERE id=? AND tenant_id=?", dealId, ctx.tenantId);
    if (!before || before.discount_status !== 'pending') {
      audit(ctx, 'deal', dealId, 'discount_request', 'discount_pct', null, priced.maxDiscount);
      notify(ctx.tenantId, ownerIds(ctx.tenantId), 'approval', `${ctx.user.name} asks to approve a ${priced.maxDiscount}% discount.`, `#/deals/${dealId}`);
    }
    return 'pending';
  }
  const status = priced.maxDiscount > 0 ? 'approved' : 'none';
  // A discount within the user's own limit needs no approval. Lowering a pending discount clears the request.
  if (!before || before.discount_status !== 'approved' || priced.maxDiscount === 0) {
    run('UPDATE deals SET discount_status=? WHERE id=? AND tenant_id=?', status, dealId, ctx.tenantId);
  }
  return status;
}

export function createDeal(ctx, data, { system = false } = {}) {
  const next_step = str(data.next_step, 300);
  const next_step_due = str(data.next_step_due, 40);
  if (!next_step || !next_step_due) fail(400, 'A deal needs a next step and a due date. This is how nothing gets forgotten.');
  const stage = data.stage && STAGE_KEYS.includes(data.stage) ? data.stage : 'new';
  if (stage === 'won' || stage === 'lost') fail(400, 'Create the deal first, then move it to Won or Lost.');
  const owner = data.owner_id && can(ctx.role, 'deals.assign') ? int(data.owner_id) : ctx.user.id;
  return tx(() => {
    const priced = priceLines(ctx, data.lines);
    const row = stamp(ctx, {
      title: str(data.title, 200) || 'New deal',
      company_id: int(data.company_id), contact_id: int(data.contact_id), lead_id: int(data.lead_id),
      stage, probability: stageProb(ctx.settings, stage), value: priced.value,
      expected_close: str(data.expected_close, 20), owner_id: owner,
      next_step, next_step_due,
      budget: str(data.budget, 200), decision_maker: str(data.decision_maker, 200), timeline: str(data.timeline, 200),
      source: str(data.source, 100), campaign_id: int(data.campaign_id),
      stage_changed_at: nowIso(),
    }, true);
    const id = insert('deals', row);
    saveLines(ctx, id, priced);
    if (!system && stage !== 'new') {
      const missing = missingFor(ctx, { ...row, id }, stage);
      if (missing.length) fail(400, `To start this deal in "${stageName(ctx.settings, stage)}" it needs: ${missing.join(', ')}.`, { missing });
    }
    applyDiscountRule(ctx, id, priced);
    audit(ctx, 'deal', id, 'create', 'stage', null, stage);
    audit(ctx, 'deal', id, 'create', 'value', null, priced.value);
    audit(ctx, 'deal', id, 'create', 'owner_id', null, owner);
    if (priced.value >= ctx.settings.high_value) highValue(ctx, id, row.title, priced.value);
    return id;
  });
}

function highValue(ctx, id, title, value) {
  notify(ctx.tenantId, ownerIds(ctx.tenantId), 'high_value', `High-value deal: ${title} (₱${Math.round(value).toLocaleString('en-PH')}).`, `#/deals/${id}`);
}

export function changeStage(ctx, deal, stage, extra = {}, { system = false } = {}) {
  if (!STAGE_KEYS.includes(stage)) fail(400, 'Unknown stage.');
  if (deal.stage === stage) return deal;
  const patch = { stage, probability: stageProb(ctx.settings, stage), stage_changed_at: nowIso() };
  if (stage === 'lost') {
    patch.lost_reason = str(extra.lost_reason, 100);
    patch.lost_note = str(extra.lost_note, 1000);
    patch.reopen_at = str(extra.reopen_at, 40);
    patch.closed_at = nowIso();
  }
  if (OPEN_STAGES.includes(stage)) Object.assign(patch, { closed_at: null, won_at: null });
  if (stage === 'won') Object.assign(patch, { won_at: nowIso(), closed_at: nowIso() });
  const merged = { ...deal, ...patch };
  if (!system) {
    const missing = missingFor(ctx, merged, stage);
    if (missing.length) fail(400, `Before moving to "${stageName(ctx.settings, stage)}" this deal needs: ${missing.join(', ')}.`, { missing });
  }
  tx(() => {
    update('deals', ctx.tenantId, deal.id, stamp(ctx, patch, false));
    audit(ctx, 'deal', deal.id, 'stage', 'stage', deal.stage, stage);
    if (deal.probability !== patch.probability) audit(ctx, 'deal', deal.id, 'stage', 'probability', deal.probability, patch.probability);
    if (stage === 'lost') {
      audit(ctx, 'deal', deal.id, 'stage', 'lost_reason', deal.lost_reason, patch.lost_reason);
      if (patch.reopen_at) {
        insert('activities', stamp(ctx, { type: 'task', subject: `Re-open: ${deal.title}`, deal_id: deal.id, owner_id: deal.owner_id, due_at: patch.reopen_at }, true));
      }
      notify(ctx.tenantId, ownerIds(ctx.tenantId), 'deal_lost', `Deal lost: ${deal.title} (${patch.lost_reason}).`, `#/deals/${deal.id}`);
    }
    if (stage === 'won') handoffWon(ctx, merged);
  });
  return merged;
}

// Won hands off to delivery (TaskIQ) and billing (Accruvia/Finara) through the outbox, so a
// missing or down integration never blocks the sale.
export function handoffWon(ctx, deal) {
  const lines = dealLines(ctx, deal.id);
  const company = deal.company_id ? get('SELECT * FROM companies WHERE id=? AND tenant_id=?', deal.company_id, ctx.tenantId) : null;
  const contact = deal.contact_id ? get('SELECT * FROM contacts WHERE id=? AND tenant_id=?', deal.contact_id, ctx.tenantId) : null;
  const payload = {
    deal_id: deal.id, title: deal.title, value: deal.value, payment_terms: deal.payment_terms,
    company: company && { id: company.id, name: company.name, tin: company.tin, address: company.address, city: company.city },
    contact: contact && { name: contact.name, mobile: contact.mobile, email: contact.email },
    lines: lines.map((l) => ({ product: l.product_name, developer_team: l.developer_team, quantity: l.quantity, unit_price: l.unit_price, discount_pct: l.discount_pct, line_total: l.line_total })),
    won_at: deal.won_at || nowIso(),
  };
  enqueue(ctx.tenantId, 'taskiq', 'deal.won.onboarding', payload);
  enqueue(ctx.tenantId, 'accounting', 'deal.won.invoice', payload);
  insert('activities', stamp(ctx, { type: 'task', subject: 'Handoff to delivery: confirm onboarding started', deal_id: deal.id, company_id: deal.company_id, owner_id: deal.owner_id, due_at: new Date(Date.now() + 2 * 86400e3).toISOString() }, true));
  notify(ctx.tenantId, ownerIds(ctx.tenantId), 'deal_won', `Deal won: ${deal.title} (₱${Math.round(deal.value).toLocaleString('en-PH')}).`, `#/deals/${deal.id}`);
}

export { highValue };
