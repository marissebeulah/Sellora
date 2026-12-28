import { state, html, raw, mount, $, $$, on, GET, POST, PATCH, PUT, qs, can, isOwner, modal, confirmBox, field, toast, showError, celebrate, products, users, campaigns, phone, peso, peso2, pesoShort, dateTime, date, rel, stageName, empty, pager, setQuery, fromLocalInput, toLocalInput, fileToBase64, isPast, download, isMobile } from '../lib.js';
import { landed } from '../fx.js';
import { timeline, logActivity } from './leads.js';

const S = () => state.me.settings;
const OPEN = ['new', 'contacted', 'qualified', 'demo', 'proposal', 'negotiation'];

async function moveStage(deal, stage, onDone) {
  let extra = {};
  if (stage === 'lost') {
    const r = await modal({
      title: 'Mark as lost',
      body: html`${field('lost_reason', 'Reason', { type: 'select', options: S().lost_reasons, required: true })}${field('lost_note', 'Notes', { type: 'textarea', rows: 2 })}
        ${field('reopen_at', 'Remind me to try again on (optional)', { type: 'date', help: 'For example, next school year.' })}`,
      submit: 'Mark lost', danger: true,
    });
    if (!r) return onDone?.(false);
    extra = { ...r, reopen_at: r.reopen_at ? r.reopen_at + 'T01:00:00.000Z' : null };
  }
  try {
    await POST(`/api/deals/${deal.id}/stage`, { stage, ...extra });
    if (stage === 'won') celebrate(`Deal won: ${deal.title}! Handed off to delivery and billing.`);
    onDone?.(true);
  } catch (e) {
    if (e.data?.missing) {
      await modal({
        title: `Not ready for ${stageName(stage)}`, cancel: '', submit: 'Open deal',
        body: html`<p>Before this deal can move to <b>${stageName(stage)}</b> it needs:</p><ul>${e.data.missing.map((m) => html`<li>${m}</li>`)}</ul>`,
      }).then((ok) => { if (ok && !location.hash.startsWith('#/deals/' + deal.id)) location.hash = '#/deals/' + deal.id; });
    } else showError(e);
    onDone?.(false);
  }
}

function linesEditor(prods, lines, { owner, readOnly }) {
  const opts = prods.map((p) => [p.id, `${p.name}${p.edition ? ' ' + p.edition : ''} — ${peso(p.price)}${p.price ? '' : ' (price not set)'}`]);
  const row = (l = {}) => html`<tr class="line">
    <td>${readOnly ? l.product_name : html`<select name="product_id" aria-label="Product"><option value="">Choose…</option>${opts.map(([v, t]) => html`<option value="${v}" ${String(v) === String(l.product_id) ? raw('selected') : ''}>${t}</option>`)}</select>`}</td>
    <td style="width:90px">${readOnly ? l.quantity : html`<input name="quantity" type="number" min="0" step="any" value="${l.quantity ?? 1}" aria-label="Quantity">`}</td>
    <td style="width:130px" class="num">${owner && !readOnly ? html`<input name="unit_price" type="number" min="0" step="any" value="${l.unit_price ?? ''}" placeholder="List price" aria-label="Unit price">` : peso2(l.unit_price)}</td>
    <td style="width:90px">${readOnly ? (l.discount_pct || 0) + '%' : html`<input name="discount_pct" type="number" min="0" max="100" step="any" value="${l.discount_pct ?? 0}" aria-label="Discount percent">`}</td>
    <td class="num">${l.line_total != null ? peso2(l.line_total) : ''}</td>
    ${readOnly ? '' : html`<td><button type="button" class="icon-btn" data-del-line aria-label="Remove line">✕</button></td>`}</tr>`;
  return { row, table: html`<div class="table-wrap"><table class="lines"><thead><tr><th>Product</th><th>Qty</th><th class="num">Unit price</th><th>Disc. %</th><th class="num">Line total</th>${readOnly ? '' : html`<th></th>`}</tr></thead><tbody>${(lines.length ? lines : readOnly ? [] : [{}]).map(row)}</tbody></table></div>
    ${readOnly ? '' : html`<button type="button" class="btn sm" data-add-line>+ Add product</button>`}` };
}

function readLines(root) {
  return $$('tr.line', root).map((tr) => ({
    product_id: $('[name=product_id]', tr)?.value, quantity: $('[name=quantity]', tr)?.value,
    discount_pct: $('[name=discount_pct]', tr)?.value, unit_price: $('[name=unit_price]', tr)?.value || null,
  })).filter((l) => l.product_id);
}

function wireLines(root, row) {
  on(root, 'click', '[data-add-line]', () => { const tb = $('table.lines tbody', root); tb.insertAdjacentHTML('beforeend', row({}).toString()); });
  on(root, 'click', '[data-del-line]', (e, b) => b.closest('tr').remove());
}

export async function newDeal(prefill = {}) {
  const [prods, companies, camps] = await Promise.all([products(), GET('/api/companies?limit=500'), campaigns()]);
  const ed = linesEditor(prods, [], { owner: isOwner() });
  const r = await modal({
    title: 'New deal', wide: true,
    body: html`<datalist id="coList">${companies.items.map((c) => html`<option value="${c.name}">`)}</datalist>
      <div class="grid g2">
        ${field('company', 'Company / school / office', { required: true, list: 'coList', value: prefill.company })}
        ${field('title', 'Deal title', { placeholder: 'Defaults to company — product' })}
        ${field('contact_name', 'Contact person')}${field('contact_mobile', 'Contact mobile', { type: 'tel', inputmode: 'tel' })}
        ${field('next_step', 'Next step', { required: true, placeholder: 'e.g. Call to set demo' })}${field('next_step_due', 'Next step due', { type: 'datetime-local', required: true })}
        ${field('expected_close', 'Expected close', { type: 'date' })}${field('source', 'Source', { type: 'select', options: S().lead_sources, required: true })}
        ${camps.length ? field('campaign_id', 'Ad campaign', { type: 'select', options: camps.map((c) => [c.id, c.name]), empty: 'None' }) : ''}
      </div><h3>Products</h3>${ed.table}`,
    submit: 'Create deal',
    onOpen: (form) => wireLines(form, ed.row),
    onSubmit: async (d, form) => {
      const lines = readLines(form);
      let company = companies.items.find((c) => c.name.toLowerCase() === String(d.company).trim().toLowerCase());
      if (!company && d.company) company = { id: (await POST('/api/companies', { name: d.company })).id };
      let contact_id = null;
      if (d.contact_name) contact_id = (await POST('/api/contacts', { name: d.contact_name, mobile: d.contact_mobile, company_id: company?.id })).id;
      const title = d.title || `${d.company}${lines[0] ? ' — ' + (prods.find((p) => String(p.id) === lines[0].product_id)?.name || '') : ''}`;
      return POST('/api/deals', { title, company_id: company?.id, contact_id, next_step: d.next_step, next_step_due: fromLocalInput(d.next_step_due), expected_close: d.expected_close, source: d.source, campaign_id: d.campaign_id, lines });
    },
  });
  if (r?.id) location.hash = '#/deals/' + r.id;
}

export async function pipeline(el, params, q) {
  const view = q.view || 'board';
  const [data, team] = await Promise.all([GET('/api/deals' + qs({ view, ...q, limit: 200 })), can('deals.viewAll') ? users() : []]);
  const teams = [...new Set((await products()).map((p) => p.developer_team).filter(Boolean))];
  const stages = S().stages;
  const stuckDays = data.stuck_days;
  const card = (d) => html`<div class="deal-card ${d.days_in_stage > stuckDays && OPEN.includes(d.stage) ? 'stuck' : ''}" draggable="${can('deals.write') ? 'true' : 'false'}" data-id="${d.id}">
    <a class="t" href="#/deals/${d.id}">${d.title}</a>
    <div class="muted">${d.company_name || ''}</div>
    <div class="meta"><b>${peso(d.value)}</b><span>${d.owner_name || ''}</span></div>
    <div class="meta"><span class="${isPast(d.next_step_due) && OPEN.includes(d.stage) ? 'overdue' : ''}">${d.next_step || ''} · ${date(d.next_step_due)}</span>
      ${d.days_in_stage > stuckDays && OPEN.includes(d.stage) ? html`<span class="badge warn">${d.days_in_stage}d in stage</span>` : ''}${d.discount_status === 'pending' ? html`<span class="badge warn">Discount approval</span>` : ''}</div>
    ${can('deals.write') ? html`<select data-move="${d.id}" aria-label="Move to stage"><option value="">Move to…</option>${stages.filter((s) => s.key !== d.stage).map((s) => html`<option value="${s.key}">${s.name}</option>`)}</select>` : ''}
  </div>`;
  mount(el, html`
    <div class="page-head"><h1>Pipeline</h1><span class="muted">${data.total} deals</span>
      <div class="actions">
        <div class="row"><a class="btn sm ${view === 'board' ? 'primary' : ''}" href="#/pipeline${qs({ ...q, view: 'board' })}">Board</a><a class="btn sm ${view === 'list' ? 'primary' : ''}" href="#/pipeline${qs({ ...q, view: 'list' })}">List</a></div>
        ${isOwner() ? html`<button class="btn" id="export">Export</button>` : ''}
        ${can('deals.write') ? html`<button class="btn primary" id="new">New deal</button>` : ''}</div></div>
    <form class="filters" id="f">
      <input type="search" name="q" placeholder="Deal, company, or contact" value="${q.q || ''}">
      ${team.length ? html`<select name="owner"><option value="">Everyone</option><option value="me" ${q.owner === 'me' ? raw('selected') : ''}>Mine</option>${team.map((u) => html`<option value="${u.id}" ${String(q.owner) === String(u.id) ? raw('selected') : ''}>${u.name}</option>`)}</select>` : ''}
      <select name="team"><option value="">All developer teams</option>${teams.map((t) => html`<option ${q.team === t ? raw('selected') : ''}>${t}</option>`)}</select>
      <label class="check"><input type="checkbox" name="stuck" value="1" ${q.stuck === '1' ? raw('checked') : ''}> Stuck only (${stuckDays}+ days)</label>
      ${view === 'list' ? html`<select name="stage"><option value="">All stages</option>${stages.map((s) => html`<option value="${s.key}" ${q.stage === s.key ? raw('selected') : ''}>${s.name}</option>`)}</select>` : ''}
    </form>
    ${view === 'board' ? html`<div class="board">${stages.map((s) => {
      const items = data.items.filter((d) => d.stage === s.key);
      return html`<div class="col" data-stage="${s.key}"><div class="col-head"><b>${s.name}</b><span>${items.length} · ${pesoShort(items.reduce((a, d) => a + d.value, 0))}${OPEN.includes(s.key) ? ` · ${s.probability}%` : s.key === 'won' || s.key === 'lost' ? ' · last 30 days' : ''}</span></div>${items.map(card)}</div>`;
    })}</div>` : html`<div class="card flush"><div class="table-wrap"><table><thead><tr><th>Deal</th><th>Stage</th><th class="num">Value</th><th class="num">Prob.</th><th>Owner</th><th>Next step</th><th>Expected close</th></tr></thead>
      <tbody>${data.items.map((d) => html`<tr><td><a href="#/deals/${d.id}">${d.title}</a><span class="sub">${d.company_name || ''}</span></td><td>${stageName(d.stage)}${d.days_in_stage > stuckDays && OPEN.includes(d.stage) ? html` <span class="badge warn">stuck</span>` : ''}</td><td class="num">${peso(d.value)}</td><td class="num">${d.probability}%</td><td>${d.owner_name || ''}</td><td>${d.next_step}<span class="sub ${isPast(d.next_step_due) && OPEN.includes(d.stage) ? 'overdue' : ''}">${dateTime(d.next_step_due)}</span></td><td>${date(d.expected_close)}</td></tr>`)}</tbody></table></div>${data.items.length ? '' : empty('No deals match.')}</div>`}`);

  const f = $('#f', el);
  f.addEventListener('change', () => setQuery({ ...Object.fromEntries(new FormData(f)), stuck: f.stuck.checked ? '1' : '' }));
  f.addEventListener('submit', (e) => { e.preventDefault(); setQuery(Object.fromEntries(new FormData(f))); });
  $('#new', el)?.addEventListener('click', () => newDeal());
  $('#export', el)?.addEventListener('click', () => download('/api/export/deals'));
  const reload = () => pipeline(el, params, q);
  // After a move, redraw the board and let the card spring into its new column.
  const moved = (id) => async (ok) => { await reload(); if (ok) landed($(`.deal-card[data-id="${id}"]`, el)); };
  const find = (id) => data.items.find((d) => String(d.id) === String(id));
  on(el, 'change', '[data-move]', (e, s) => { if (s.value) moveStage(find(s.dataset.move), s.value, moved(s.dataset.move)); });
  // Drag and drop between columns.
  let dragId = null;
  on(el, 'dragstart', '.deal-card', (e, c) => { dragId = c.dataset.id; e.dataTransfer.effectAllowed = 'move'; requestAnimationFrame(() => c.classList.add('dragging')); });
  on(el, 'dragend', '.deal-card', (e, c) => c.classList.remove('dragging'));
  $$('.col', el).forEach((col) => {
    col.addEventListener('dragover', (e) => { if (dragId) { e.preventDefault(); col.classList.add('drop'); } });
    col.addEventListener('dragleave', () => col.classList.remove('drop'));
    col.addEventListener('drop', (e) => {
      e.preventDefault();
      col.classList.remove('drop');
      const d = find(dragId);
      dragId = null;
      if (d && d.stage !== col.dataset.stage) moveStage(d, col.dataset.stage, moved(d.id));
    });
  });
}

const KIND = { proposal: 'Proposal / quote', moa_po: 'Signed MOA or PO', receipt: 'Receipt', other: 'Other' };

export async function detail(el, { id }) {
  const [d, prods] = await Promise.all([GET('/api/deals/' + id), products()]);
  const deal = d.deal;
  const edit = d.can_edit;
  const owner = isOwner();
  const closed = deal.stage === 'won' || deal.stage === 'lost';
  const team = can('deals.assign') ? await users() : [];
  const stIdx = S().stages.findIndex((s) => s.key === deal.stage);
  const ed = linesEditor(prods, d.lines, { owner, readOnly: !edit || (deal.stage === 'won' && !owner) });
  const t = d.totals;
  mount(el, html`
    <div class="page-head"><div><h1>${deal.title}</h1><span class="muted">${deal.company_id ? html`<a href="#/companies/${deal.company_id}">${deal.company_name}</a>` : ''}${deal.contact_name ? ' · ' + deal.contact_name : ''}${deal.contact_mobile ? ' · ' + phone(deal.contact_mobile) : ''}</span></div>
      ${deal.archived_at ? html`<span class="badge bad">Archived</span>` : ''}
      <div class="actions">
        ${deal.contact_id && deal.contact_mobile && can('dialer.use') ? html`<button class="btn" id="call">✆ Call contact</button>` : ''}
        ${edit && !closed ? html`<button class="btn primary" data-stage="won">Mark won</button><button class="btn" data-stage="lost">Mark lost</button>` : ''}
        ${owner && !deal.archived_at ? html`<button class="btn" id="archive">Delete (archive)</button>` : ''}
      </div></div>
    <div class="stagebar" role="group" aria-label="Stage">${S().stages.map((s, i) => html`<button type="button" class="${s.key === deal.stage ? 'cur' : i < stIdx && deal.stage !== 'lost' ? 'done' : ''} ${s.key === 'lost' ? 'lost' : ''}" ${edit ? raw(`data-stage="${s.key}"`) : raw('disabled')} title="${s.requires}">${s.name}</button>`)}</div>
    <p class="muted">${stageName(deal.stage)} for ${deal.days_in_stage ?? 0} days${deal.stage === 'lost' ? ` · Lost: ${deal.lost_reason}${deal.lost_note ? ' — ' + deal.lost_note : ''}` : ''}${deal.won_at ? ' · Won ' + date(deal.won_at) : ''}</p>
    ${deal.discount_status === 'pending' ? html`<div class="alert">A discount on this deal is waiting for approval. ${can('deals.approveDiscount') ? html`<button class="btn sm primary" id="approve">Approve</button> <button class="btn sm" id="reject">Reject</button>` : 'It cannot move to Proposal, Negotiation, or Won until approved.'}</div>` : ''}
    ${deal.discount_status === 'rejected' ? html`<div class="alert err">The discount was rejected. Lower it to the allowed limit (${d.discount_limit}%).</div>` : ''}
    <div class="cols">
      <div class="stack">
        <section class="card"><form id="main">
          <div class="card-head"><h2>Deal</h2>${edit ? html`<div class="actions"><button class="btn sm primary">Save</button></div>` : ''}</div>
          <fieldset ${edit ? '' : raw('disabled')} style="border:0;padding:0;margin:0"><div class="grid g2">
            ${field('title', 'Title', { value: deal.title, required: true })}
            ${team.length ? field('owner_id', 'Owner', { type: 'select', options: team.map((u) => [u.id, u.name]), value: deal.owner_id }) : field('owner', 'Owner', { value: deal.owner_name, readonly: true })}
            ${field('next_step', 'Next step', { value: deal.next_step, required: true })}
            ${field('next_step_due', 'Next step due', { type: 'datetime-local', value: toLocalInput(deal.next_step_due), required: true })}
            ${field('expected_close', 'Expected close', { type: 'date', value: deal.expected_close })}
            ${['owner', 'manager'].includes(state.me.user.role) ? field('probability', 'Probability %', { type: 'number', min: 0, max: 100, value: deal.probability }) : field('prob', 'Probability', { value: deal.probability + '%', readonly: true })}
            ${field('budget', 'Budget', { value: deal.budget })}${field('decision_maker', 'Decision maker', { value: deal.decision_maker })}
            ${field('timeline', 'Timeline', { value: deal.timeline })}${field('demo_at', 'Demo date', { type: 'datetime-local', value: toLocalInput(deal.demo_at) })}
            ${field('demo_notes', 'Demo notes', { type: 'textarea', rows: 2, value: deal.demo_notes, cls: 'span2' })}
            ${field('client_feedback', 'Client feedback', { type: 'textarea', rows: 2, value: deal.client_feedback, cls: 'span2' })}
            ${field('payment_terms', 'First payment terms', { value: deal.payment_terms, placeholder: 'e.g. 50% down, 50% on go-live' })}
            ${field('source', 'Source', { type: 'select', options: S().lead_sources, value: deal.source, empty: '—' })}
          </div></fieldset></form></section>
        <section class="card"><form id="linesForm"><div class="card-head"><h2>Products</h2>${edit && !(deal.stage === 'won' && !owner) ? html`<div class="actions"><button class="btn sm primary">Save products</button></div>` : ''}</div>
          ${ed.table}
          <dl class="kv" style="margin-top:12px;max-width:360px;margin-left:auto"><dt>Subtotal</dt><dd class="num">${peso2(t.subtotal)}</dd><dt>Discount</dt><dd class="num">−${peso2(t.discount)}</dd><dt>VAT ${S().vat_pct}%${S().prices_include_vat ? ' (included)' : ''}</dt><dd class="num">${peso2(t.vat)}</dd><dt><b>Total</b></dt><dd class="num"><b>${peso2(t.total)}</b></dd><dt>Deal value</dt><dd class="num">${peso2(deal.value)} <small>(net of VAT)</small></dd></dl>
          ${!owner ? html`<small>Prices come from the price list. Your discount limit is ${d.discount_limit}%; more needs Owner approval.</small>` : ''}
        </form></section>
        <section class="card"><div class="card-head"><h2>Activity</h2><div class="actions">${can('activities.write') ? html`<button class="btn sm" id="log">Log activity</button><button class="btn sm" id="sched">Schedule follow-up</button>` : ''}</div></div>${timeline(d.calls, d.activities)}</section>
      </div>
      <div class="stack">
        <section class="card"><h2>Stage checklist</h2><ul class="list checklist">${d.checklist.filter((c) => c.key !== 'lost').map((c) => html`<li><div class="grow"><b>${c.name}</b><div><small>${c.requires}</small></div>${c.missing.length ? html`<div><small class="red">Missing: ${c.missing.join(', ')}</small></div>` : ''}</div><span aria-label="${c.missing.length ? 'not ready' : 'ready'}">${c.missing.length ? '○' : '✓'}</span></li>`)}</ul></section>
        <section class="card"><div class="card-head"><h2>Files</h2></div>
          ${d.attachments.length ? html`<ul class="list">${d.attachments.map((a) => html`<li><div class="grow"><a href="/api/attachments/${a.id}" target="_blank" rel="noopener">${a.filename}</a><small> · ${KIND[a.kind] || a.kind} · ${a.by_name || ''} · ${date(a.created_at)}</small></div></li>`)}</ul>` : html`<p class="muted">No files yet.</p>`}
          ${edit ? html`<form id="upload" class="grid" style="margin-top:10px">${field('kind', 'File type', { type: 'select', options: [['proposal', 'Proposal / quote (sent)'], ['moa_po', 'Signed MOA or PO'], ['other', 'Other']] })}<input type="file" name="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx" aria-label="File"><button class="btn sm">Upload</button></form>` : ''}
          <small>Proposal builder with PDF and approvals arrives in Phase 2. For now attach the proposal you sent.</small></section>
        ${d.sale ? html`<section class="card"><h2>Sale</h2><p>${peso2(d.sale.total)} · ${d.sale.payment_status.replace('_', ' ')} · ${d.sale.verified ? html`<span class="badge ok">Verified</span>` : html`<span class="badge warn">Payment check</span>`}</p></section>` : ''}
        <section class="card"><h2>History</h2><ul class="list">${d.history.map((h) => html`<li><div class="grow"><small><b>${h.user_name || 'System'}</b> ${h.action} ${h.field || ''}${h.old_value != null || h.new_value != null ? html`: ${h.field === 'stage' ? stageName(h.old_value) : h.old_value ?? '—'} → ${h.field === 'stage' ? stageName(h.new_value) : h.new_value ?? '—'}` : ''}</small></div><span class="when">${dateTime(h.at)}</span></li>`)}</ul></section>
      </div>
    </div>`);
  const reload = () => detail(el, { id });
  on(el, 'click', '[data-stage]', (e, b) => moveStage(deal, b.dataset.stage, (ok) => ok && reload()));
  if (edit) wireLines($('#linesForm', el), ed.row);
  $('#main', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    delete f.owner; delete f.prob;
    try {
      await PATCH('/api/deals/' + id, { ...f, next_step_due: fromLocalInput(f.next_step_due), demo_at: f.demo_at ? fromLocalInput(f.demo_at) : null, expected_close: f.expected_close || null });
      toast('Saved.'); reload();
    } catch (ex) { showError(ex); }
  });
  $('#linesForm', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    try { const r = await PUT(`/api/deals/${id}/lines`, { lines: readLines(e.target) }); toast(`Saved. Deal value ${peso(r.value)}.`); reload(); } catch (ex) { showError(ex); }
  });
  $('#upload', el)?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const file = e.target.file.files[0];
    if (!file) return showError(new Error('Choose a file.'));
    try { await POST('/api/attachments', { entity: 'deal', entity_id: id, kind: e.target.kind.value, filename: file.name, mime: file.type, data: await fileToBase64(file) }); toast('Uploaded.'); reload(); } catch (ex) { showError(ex); }
  });
  $('#approve', el)?.addEventListener('click', async () => { await POST(`/api/deals/${id}/discount`, { approve: true }).catch(showError); reload(); });
  $('#reject', el)?.addEventListener('click', async () => { await POST(`/api/deals/${id}/discount`, { approve: false }).catch(showError); reload(); });
  $('#log', el)?.addEventListener('click', async () => { if (await logActivity({ deal_id: deal.id })) reload(); });
  $('#sched', el)?.addEventListener('click', async () => { if (await logActivity({ deal_id: deal.id, schedule: true })) reload(); });
  on(el, 'click', '[data-done-act]', async (e, b) => { await PATCH('/api/activities/' + b.dataset.doneAct, { done: true }).catch(showError); reload(); });
  $('#call', el)?.addEventListener('click', () => callContact(deal.contact_id, deal.id, reload));
  $('#archive', el)?.addEventListener('click', async () => {
    if (!(await confirmBox('Delete deal', 'Archive this deal? You can restore it in Settings → Archived.', 'Archive', true))) return;
    await POST(`/api/archive/deal/${id}`).catch(showError);
    location.hash = '#/pipeline';
  });
}

// Click-to-call a contact (not a lead): start the call, open the phone, then ask for the outcome.
export async function callContact(contactId, dealId, after) {
  try {
    const r = await POST('/api/calls', { contact_id: contactId, deal_id: dealId, push_to_phone: !isMobile() && (await GET('/api/phone-linked')).linked });
    if (isMobile() && !document.querySelector('meta[name="sellora-demo"]')) location.href = r.tel;
    else if (!r.pushed) { const a = document.createElement('a'); a.href = r.tel; a.click(); }
    const res = await modal({
      title: `Calling ${phone(r.number)}`, cancel: '',
      body: html`<p class="muted">${r.pushed ? 'Sent to your phone.' : 'Your phone app should open.'} When the call ends, save how it went.</p>
        ${field('code', 'Outcome', { type: 'select', options: state.me.dispositions.filter((x) => x.grp !== 'inbound').map((x) => [x.code, x.name]), value: 'callback', required: true })}
        ${field('callback_at', 'Call back on (for Call back / Gatekeeper)', { type: 'datetime-local' })}
        ${field('notes', 'Notes', { type: 'textarea' })}${field('mins', 'Talk time (minutes)', { type: 'number', step: '0.1', min: 0 })}`,
      submit: 'Save outcome',
      onSubmit: (dt) => POST(`/api/calls/${r.call_id}/disposition`, { code: dt.code, notes: dt.notes, callback_at: fromLocalInput(dt.callback_at), duration_sec: dt.mins ? Math.round(dt.mins * 60) : undefined }),
    });
    if (res) { toast('Call saved.'); after?.(); }
  } catch (e) { showError(e); }
}

// ---------------- Companies ----------------
async function companyForm(c = {}) {
  return html`<div class="grid g2">${field('name', 'Name', { required: true, value: c.name })}${field('type', 'Type', { type: 'select', options: S().industries, value: c.type, empty: 'Choose…' })}
    ${field('address', 'Address', { value: c.address, cls: 'span2' })}${field('city', 'City', { value: c.city })}${field('province', 'Province', { value: c.province })}
    ${field('tin', 'TIN (optional)', { value: c.tin })}${field('tags', 'Tags', { value: c.tags, placeholder: 'comma separated' })}
    ${field('notes', 'Notes', { type: 'textarea', value: c.notes, cls: 'span2' })}</div>`;
}

export async function companies(el, params, q) {
  const data = await GET('/api/companies' + qs({ limit: 50, ...q }));
  mount(el, html`
    <div class="page-head"><h1>Companies</h1><span class="muted">${data.total}</span>
      <div class="actions">${isOwner() ? html`<button class="btn" id="exp">Export</button>` : ''}${can('companies.write') ? html`<button class="btn primary" id="new">Add company</button>` : ''}</div></div>
    <form class="filters" id="f"><input type="search" name="q" placeholder="Name or city" value="${q.q || ''}">
      <select name="type"><option value="">All types</option>${S().industries.map((i) => html`<option ${q.type === i ? raw('selected') : ''}>${i}</option>`)}</select></form>
    <div class="card flush">${data.items.length ? html`<div class="table-wrap"><table><thead><tr><th>Company</th><th>Type</th><th>Area</th><th class="num">Contacts</th><th class="num">Deals</th><th class="num">Won</th></tr></thead>
      <tbody>${data.items.map((c) => html`<tr><td><a href="#/companies/${c.id}"><b>${c.name}</b></a>${c.tags ? html`<span class="sub">${c.tags}</span>` : ''}</td><td>${c.type || ''}</td><td>${[c.city, c.province].filter(Boolean).join(', ')}</td><td class="num">${c.contacts}</td><td class="num">${c.deals}</td><td class="num">${c.won_value ? peso(c.won_value) : ''}</td></tr>`)}</tbody></table></div>${pager(data.total, data.page, data.limit)}` : empty('No companies yet. They are created when leads become deals or sales.')}</div>`);
  const f = $('#f', el);
  f.addEventListener('change', () => setQuery(Object.fromEntries(new FormData(f))));
  f.addEventListener('submit', (e) => { e.preventDefault(); setQuery(Object.fromEntries(new FormData(f))); });
  on(el, 'click', '[data-page]', (e, b) => setQuery({ page: b.dataset.page }));
  $('#exp', el)?.addEventListener('click', () => download('/api/export/companies'));
  $('#new', el)?.addEventListener('click', async () => {
    const r = await modal({ title: 'Add company', wide: true, body: await companyForm(), onSubmit: (d) => POST('/api/companies', d) });
    if (r?.id) location.hash = '#/companies/' + r.id;
  });
}

export async function company(el, { id }) {
  const d = await GET('/api/companies/' + id);
  const c = d.company;
  const w = can('companies.write');
  mount(el, html`
    <div class="page-head"><div><h1>${c.name}</h1><span class="muted">${[c.type, c.city, c.province].filter(Boolean).join(' · ')}</span></div>
      <div class="actions">${w ? html`<button class="btn" id="edit">Edit</button>` : ''}${can('deals.write') ? html`<button class="btn" id="deal">New deal</button>` : ''}${can('sales.create') ? html`<a class="btn" href="#/sales/new?company=${c.id}">Record a sale</a>` : ''}${isOwner() && !c.archived_at ? html`<button class="btn" id="archive">Delete (archive)</button>` : ''}</div></div>
    <div class="cols">
      <div class="stack">
        <section class="card flush"><div class="card-head" style="padding:14px 16px 0"><h2>Deals</h2></div>${d.deals.length ? html`<div class="table-wrap"><table><thead><tr><th>Deal</th><th>Stage</th><th class="num">Value</th><th>Owner</th></tr></thead><tbody>${d.deals.map((x) => html`<tr><td><a href="#/deals/${x.id}">${x.title}</a></td><td>${stageName(x.stage)}</td><td class="num">${peso(x.value)}</td><td>${x.owner_name || ''}</td></tr>`)}</tbody></table></div>` : empty('No deals you can see.')}</section>
        <section class="card"><div class="card-head"><h2>Timeline</h2>${can('activities.write') ? html`<div class="actions"><button class="btn sm" id="log">Log activity</button></div>` : ''}</div>${timeline([], d.activities)}</section>
      </div>
      <div class="stack">
        <section class="card"><div class="card-head"><h2>Contacts</h2>${w ? html`<div class="actions"><button class="btn sm" id="addContact">Add</button></div>` : ''}</div>
          ${d.contacts.length ? html`<ul class="list">${d.contacts.map((p) => html`<li><div class="grow"><b>${p.name}</b>${p.decision_maker ? html` <span class="badge ok">Decision maker</span>` : ''}<div><small>${[p.position, phone(p.mobile), p.email].filter(Boolean).join(' · ')}</small></div></div>
            ${p.mobile && can('dialer.use') ? html`<button class="btn sm" data-call="${p.id}">Call</button>` : ''}${w ? html`<button class="btn sm" data-edit-contact="${p.id}">Edit</button>` : ''}</li>`)}</ul>` : empty('No contacts.')}</section>
        <section class="card"><h2>Products owned</h2>${d.products_owned.length ? html`<ul class="list">${d.products_owned.map((p) => html`<li><div class="grow">${p.name}<small> · ${p.developer_team || ''}</small></div><small>×${p.qty} · ${date(p.last_won)}</small></li>`)}</ul>` : html`<p class="muted">None yet.</p>`}</section>
        <section class="card"><h2>Details</h2><dl class="kv"><dt>Address</dt><dd>${c.address || '—'}</dd><dt>TIN</dt><dd>${c.tin || '—'}</dd><dt>Tags</dt><dd>${c.tags || '—'}</dd></dl>${c.notes ? html`<p style="white-space:pre-wrap;margin-top:8px">${c.notes}</p>` : ''}</section>
        ${d.sales.length ? html`<section class="card"><h2>Sales</h2><ul class="list">${d.sales.map((s) => html`<li><div class="grow">${peso(s.total)} <small>· ${s.payment_status.replace('_', ' ')}</small></div><small>${date(s.sale_date)}</small></li>`)}</ul></section>` : ''}
      </div>
    </div>`);
  const reload = () => company(el, { id });
  const contactForm = (p = {}) => html`<div class="grid g2">${field('name', 'Name', { required: true, value: p.name })}${field('position', 'Position', { value: p.position })}${field('mobile', 'Mobile', { type: 'tel', value: p.mobile })}${field('email', 'Email', { type: 'email', value: p.email })}</div>${field('decision_maker', 'Decision maker', { type: 'checkbox', value: !!p.decision_maker })}`;
  $('#edit', el)?.addEventListener('click', async () => { if (await modal({ title: 'Edit company', wide: true, body: await companyForm(c), onSubmit: (x) => PATCH('/api/companies/' + id, x) })) reload(); });
  $('#addContact', el)?.addEventListener('click', async () => { if (await modal({ title: 'Add contact', body: contactForm(), onSubmit: (x) => POST('/api/contacts', { ...x, company_id: id }) })) reload(); });
  on(el, 'click', '[data-edit-contact]', async (e, b) => { const p = d.contacts.find((x) => String(x.id) === b.dataset.editContact); if (await modal({ title: 'Edit contact', body: contactForm(p), onSubmit: (x) => PATCH('/api/contacts/' + p.id, x) })) reload(); });
  on(el, 'click', '[data-call]', (e, b) => callContact(b.dataset.call, null, reload));
  $('#deal', el)?.addEventListener('click', () => newDeal({ company: c.name }));
  $('#log', el)?.addEventListener('click', async () => { if (await logActivity({ company_id: c.id })) reload(); });
  $('#archive', el)?.addEventListener('click', async () => { if (await confirmBox('Delete company', 'Archive this company?', 'Archive', true)) { await POST(`/api/archive/company/${id}`).catch(showError); location.hash = '#/companies'; } });
}

void rel; void dateTime;
