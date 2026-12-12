import { state, html, raw, mount, $, $$, on, GET, POST, PATCH, qs, can, isOwner, modal, confirmBox, field, toast, showError, products, users, campaigns, peso, peso2, date, empty, pager, setQuery, fileToBase64, fileToText, todayStr, PRICING, resetCache, download, celebrate } from '../lib.js';

const S = () => state.me.settings;
const PAY = { paid: 'Fully paid', partial: 'Partly paid', not_paid: 'Not yet paid' };
const METHODS = ['GCash', 'Cash', 'Bank transfer', 'Check', 'Maya', 'Other'];

export async function list(el, params, q) {
  const data = await GET('/api/sales' + qs({ limit: 50, ...q }));
  mount(el, html`
    <div class="page-head"><h1>Sales</h1><span class="muted">${data.total}</span>
      <div class="actions">${isOwner() ? html`<button class="btn" id="import">Import past sales</button><button class="btn" id="exp">Export</button>` : ''}${can('sales.create') ? html`<a class="btn primary" href="#/sales/new">Record a sale</a>` : ''}</div></div>
    <form class="filters" id="f">
      <select name="verified"><option value="">All sales</option><option value="0" ${q.verified === '0' ? raw('selected') : ''}>Waiting for payment check</option></select>
      <input type="date" name="from" value="${q.from || ''}" aria-label="From"><input type="date" name="to" value="${q.to || ''}" aria-label="To">
    </form>
    <div class="card flush">${data.items.length ? html`<div class="table-wrap"><table><thead><tr><th>Date</th><th>Customer</th><th>Products</th><th>Salesperson</th><th>Source</th><th class="num">Total</th><th>Payment</th><th></th></tr></thead>
      <tbody>${data.items.map((s) => html`<tr><td>${date(s.sale_date)}</td><td>${s.company_id ? html`<a href="#/companies/${s.company_id}">${s.company_name}</a>` : ''}</td><td><a href="#/deals/${s.deal_id}">${s.products || 'Deal'}</a></td><td>${s.salesperson_name || ''}</td><td>${s.source || ''}${s.campaign_name ? html`<span class="sub">${s.campaign_name}</span>` : ''}</td>
        <td class="num">${peso2(s.total)}</td><td>${PAY[s.payment_status]}<span class="sub">${peso(s.amount_received)} ${s.payment_method ? 'via ' + s.payment_method : ''}</span></td>
        <td>${s.verified ? html`<span class="badge ok">Verified</span>` : can('sales.verify') ? html`<button class="btn sm" data-verify="${s.id}">Verify payment</button>` : html`<span class="badge warn">Payment check</span>`}${s.attachment_id ? html` <a href="/api/attachments/${s.attachment_id}" target="_blank" rel="noopener">receipt</a>` : ''}</td></tr>`)}</tbody></table></div>${pager(data.total, data.page, data.limit)}` : empty('No sales recorded yet.')}</div>`);
  const f = $('#f', el);
  f.addEventListener('change', () => setQuery(Object.fromEntries(new FormData(f))));
  on(el, 'click', '[data-page]', (e, b) => setQuery({ page: b.dataset.page }));
  $('#exp', el)?.addEventListener('click', () => download('/api/export/sales'));
  on(el, 'click', '[data-verify]', async (e, b) => {
    const s = data.items.find((x) => String(x.id) === b.dataset.verify);
    const r = await modal({
      title: 'Verify payment',
      body: html`<p>${s.company_name} · ${peso2(s.total)}</p><div class="grid g2">${field('payment_status', 'Payment status', { type: 'select', options: Object.entries(PAY), value: s.payment_status })}${field('amount_received', 'Amount received', { type: 'number', step: 'any', value: s.amount_received })}</div>`,
      submit: 'Mark verified', onSubmit: (d) => POST(`/api/sales/${s.id}/verify`, d),
    });
    if (r) { toast('Payment verified.'); list(el, params, q); }
  });
  $('#import', el)?.addEventListener('click', async () => {
    const r = await modal({
      title: 'Import past sales (CSV)', wide: true,
      body: html`<p class="muted">One row per sale. Columns: <code>date</code> (YYYY-MM-DD), <code>customer</code>, <code>contact</code>, <code>mobile</code>, <code>email</code>, <code>product</code> (exact price-list name), <code>quantity</code>, <code>unit_price</code> (optional; defaults to the price list), <code>discount_pct</code>, <code>payment_status</code> (paid / partly paid / not paid), <code>amount_received</code>, <code>payment_method</code>, <code>salesperson</code> (email or name), <code>source</code>, <code>campaign</code>. Imported sales do not trigger TaskIQ or invoices.</p>${field('file', 'CSV file', { type: 'file', required: true })}`,
      submit: 'Import',
      onSubmit: async (d) => { const file = d.file?.[0]; if (!file) throw new Error('Choose a CSV file.'); return POST('/api/sales/import', { csv: await fileToText(file) }); },
    });
    if (r) {
      await modal({ title: 'Import finished', cancel: '', submit: 'Done', body: html`<p><b>${r.created}</b> sales imported. ${r.errors.length} rows had problems.</p>${r.errors.length ? html`<ul>${r.errors.slice(0, 200).map((x) => html`<li>Row ${x.row}: ${x.message}</li>`)}</ul>` : ''}` });
      list(el, params, q);
    }
  });
}

export async function record(el, params, q) {
  const [prods, camps, team, companies] = await Promise.all([products(), campaigns(), ['owner', 'manager', 'admin'].includes(state.me.user.role) ? users() : [], GET('/api/companies?limit=500')]);
  let lead = null;
  if (q.lead) lead = (await GET('/api/leads/' + q.lead).catch(() => null))?.lead;
  const pre = q.company ? companies.items.find((c) => String(c.id) === q.company) : null;
  const opts = prods.map((p) => [p.id, `${p.name}${p.edition ? ' ' + p.edition : ''} — ${peso(p.price)}`]);
  const line = () => html`<tr class="line"><td><select name="product_id" aria-label="Product"><option value="">Choose…</option>${opts.map(([v, t]) => html`<option value="${v}" ${lead && String(lead.product_id) === String(v) ? raw('selected') : ''}>${t}</option>`)}</select></td>
    <td style="width:90px"><input name="quantity" type="number" min="0" step="any" value="1" aria-label="Quantity"></td>
    ${isOwner() ? html`<td style="width:130px"><input name="unit_price" type="number" min="0" step="any" placeholder="List price" aria-label="Unit price"></td>` : ''}
    <td style="width:90px"><input name="discount_pct" type="number" min="0" max="100" step="any" value="0" aria-label="Discount percent"></td><td class="num lt"></td><td><button type="button" class="icon-btn" data-del aria-label="Remove">✕</button></td></tr>`;
  mount(el, html`
    <div class="page-head"><h1>Record a sale</h1><span class="muted">For sales closed outside the dialer: Facebook ads, Messenger, Rebphil ads, walk-ins, events.</span></div>
    <div class="alert info">Not bought yet? <a href="#" id="toLead">Add them as a lead instead</a>.</div>
    <form id="sale" class="stack" novalidate>
      <section class="card"><h2>Customer</h2><datalist id="coList">${companies.items.map((c) => html`<option value="${c.name}">`)}</datalist>
        <div class="grid g3">
          ${field('company', 'Customer (find or type a new one)', { required: true, list: 'coList', value: pre?.name || lead?.company_name || lead?.name })}
          ${field('company_type', 'Type (new customers)', { type: 'select', options: S().industries, empty: '—', value: lead?.industry })}
          ${field('company_city', 'City (new customers)', { value: lead?.city })}
          ${field('contact_name', 'Contact person', { value: lead?.name })}${field('contact_mobile', 'Mobile', { type: 'tel', inputmode: 'tel', value: lead?.mobile })}${field('contact_email', 'Email', { type: 'email', value: lead?.email })}
        </div></section>
      <section class="card"><h2>Products</h2><div class="table-wrap"><table class="lines"><thead><tr><th>Product</th><th>Qty</th>${isOwner() ? html`<th>Unit price</th>` : ''}<th>Disc. %</th><th class="num">Line total</th><th></th></tr></thead><tbody>${line()}</tbody></table></div>
        <button type="button" class="btn sm" id="addLine">+ Add product</button>
        <dl class="kv" style="margin-top:12px;max-width:340px;margin-left:auto" id="totals"></dl></section>
      <section class="card"><h2>Sale details</h2><div class="grid g3">
        ${field('source', 'Source', { type: 'select', options: S().lead_sources, value: lead?.source || 'Facebook page / Messenger', required: true })}
        ${field('campaign_id', 'Ad campaign', { type: 'select', options: camps.map((c) => [c.id, c.name]), empty: 'None', value: lead?.campaign_id })}
        ${team.length ? field('salesperson_id', 'Salesperson credited', { type: 'select', options: team.filter((u) => u.role !== 'viewer').map((u) => [u.id, u.name]), value: state.me.user.id }) : ''}
        ${field('sale_date', 'Date of sale', { type: 'date', value: todayStr(), required: true })}
        ${field('payment_status', 'Payment status', { type: 'select', options: Object.entries(PAY), value: 'paid' })}
        ${field('amount_received', 'Amount received (₱)', { type: 'number', step: 'any', min: 0, help: 'Leave blank when fully paid to use the total.' })}
        ${field('payment_method', 'Payment method', { type: 'select', options: METHODS, empty: '—' })}
        <div class="field"><label for="att">Receipt, PO, or payment screenshot</label><input id="att" type="file" name="file" accept=".pdf,.png,.jpg,.jpeg,.webp"></div>
        ${field('notes', 'Notes', { type: 'textarea', rows: 2 })}
      </div>
      ${isOwner() ? '' : html`<p class="muted">Sales you record show “Payment check” until the Owner or Admin verifies the payment.</p>`}
      <p class="form-error" hidden></p>
      <button class="btn primary lg">Save sale</button></section>
    </form>`);
  const form = $('#sale', el);
  const tbody = $('table.lines tbody', form);
  const calc = () => {
    let sub = 0, disc = 0;
    $$('tr.line', form).forEach((tr) => {
      const p = prods.find((x) => String(x.id) === $('[name=product_id]', tr).value);
      const qty = +$('[name=quantity]', tr).value || 0;
      const unit = $('[name=unit_price]', tr)?.value !== '' && $('[name=unit_price]', tr) ? +$('[name=unit_price]', tr).value : p?.price || 0;
      const d = Math.min(+$('[name=discount_pct]', tr).value || 0, 100);
      const g = qty * unit;
      sub += g; disc += (g * d) / 100;
      $('.lt', tr).textContent = p ? peso2(g - (g * d) / 100) : '';
    });
    const net = sub - disc, v = S().vat_pct, inc = S().prices_include_vat;
    const vat = inc ? (net * v) / (100 + v) : (net * v) / 100;
    mount($('#totals', form), html`<dt>Subtotal</dt><dd class="num">${peso2(sub)}</dd><dt>Discount</dt><dd class="num">−${peso2(disc)}</dd><dt>VAT ${v}%${inc ? ' (incl.)' : ''}</dt><dd class="num">${peso2(vat)}</dd><dt><b>Total</b></dt><dd class="num"><b>${peso2(inc ? net : net + vat)}</b></dd>`);
  };
  form.addEventListener('input', calc);
  calc();
  $('#addLine', el).onclick = () => { tbody.insertAdjacentHTML('beforeend', line().toString()); };
  on(form, 'click', '[data-del]', (e, b) => { b.closest('tr').remove(); calc(); });
  $('#toLead', el).onclick = (e) => { e.preventDefault(); import('./leads.js').then((m) => m.quickAdd()); };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('.form-error', form);
    err.hidden = true;
    const d = Object.fromEntries(new FormData(form));
    const lines = $$('tr.line', form).map((tr) => ({ product_id: $('[name=product_id]', tr).value, quantity: $('[name=quantity]', tr).value, discount_pct: $('[name=discount_pct]', tr).value, unit_price: $('[name=unit_price]', tr)?.value || null })).filter((l) => l.product_id);
    const existing = companies.items.find((c) => c.name.toLowerCase() === String(d.company).trim().toLowerCase());
    const file = form.file.files[0];
    try {
      const body = {
        company_id: existing?.id, company: { name: d.company, type: d.company_type, city: d.company_city },
        contact: { name: d.contact_name, mobile: d.contact_mobile, email: d.contact_email }, lines,
        source: d.source, campaign_id: d.campaign_id, salesperson_id: d.salesperson_id, sale_date: d.sale_date,
        payment_status: d.payment_status, amount_received: d.amount_received === '' ? undefined : d.amount_received, payment_method: d.payment_method, notes: d.notes,
        lead_id: lead?.id,
        attachment: file ? { filename: file.name, mime: file.type, data: await fileToBase64(file) } : undefined,
      };
      const r = await POST('/api/sales', body);
      celebrate(`Sale saved: ${peso2(r.total)}!${r.verified ? '' : ' Waiting for payment check.'}`);
      location.hash = '#/deals/' + r.deal_id;
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  });
}

// ---------------- Products ----------------
export async function productsPage(el, params, q) {
  const all = await GET('/api/products' + qs({ archived: q.archived }));
  const owner = isOwner();
  const teams = [...new Set(all.map((p) => p.developer_team || 'Other'))];
  mount(el, html`
    <div class="page-head"><h1>Products and price list</h1>
      <div class="actions">${owner ? html`<button class="btn" id="exp">Export</button><button class="btn primary" id="new">Add product</button>` : ''}</div></div>
    ${owner ? '' : html`<div class="alert info">Only the Owner can change prices. Deals and sales use these prices.</div>`}
    ${all.some((p) => !p.price && p.active) && owner ? html`<div class="alert">Some products have no price yet (₱0). Set prices before agents quote them.</div>` : ''}
    ${teams.map((t) => html`<section class="card flush" style="margin-bottom:14px"><div class="card-head" style="padding:14px 16px 0"><h2>${t}</h2></div><div class="table-wrap"><table>
      <thead><tr><th>Product</th><th>Edition</th><th>Kind</th><th>Pricing model</th><th class="num">Price</th><th class="num">Maintenance</th><th>Status</th>${owner ? html`<th></th>` : ''}</tr></thead>
      <tbody>${all.filter((p) => (p.developer_team || 'Other') === t).map((p) => html`<tr><td><b>${p.name}</b>${p.description ? html`<span class="sub">${p.description}</span>` : ''}</td><td>${p.edition || ''}</td><td>${p.kind}</td><td>${PRICING[p.pricing_model] || html`<span class="muted">Not set</span>`}</td>
        <td class="num">${p.price ? peso2(p.price) : html`<span class="badge warn">Not set</span>`}</td><td class="num">${p.maintenance_pct ? p.maintenance_pct + '% / yr' : ''}</td><td>${p.active ? html`<span class="badge ok">Active</span>` : html`<span class="badge">Inactive</span>`}</td>
        ${owner ? html`<td><button class="btn sm" data-edit="${p.id}">Edit</button></td>` : ''}</tr>`)}</tbody></table></div></section>`)}`);
  const form = (p = {}) => html`<div class="grid g2">
    ${field('name', 'Name', { required: true, value: p.name })}${field('developer_team', 'Developer team', { value: p.developer_team, list: 'teams' })}<datalist id="teams">${teams.map((t) => html`<option value="${t}">`)}</datalist>
    ${field('edition', 'Edition', { value: p.edition, placeholder: 'Starter / Pro / Enterprise' })}${field('kind', 'Kind', { type: 'select', options: [['software', 'Software'], ['hardware', 'Hardware'], ['service', 'Service'], ['bundle', 'Bundle'], ['addon', 'Add-on']], value: p.kind })}
    ${field('pricing_model', 'Pricing model', { type: 'select', options: Object.entries(PRICING), value: p.pricing_model, empty: 'Choose…' })}${field('price', 'Price (₱, VAT ' + (S().prices_include_vat ? 'included' : 'excluded') + ')', { type: 'number', step: 'any', min: 0, value: p.price ?? 0 })}
    ${field('maintenance_pct', 'Annual maintenance %', { type: 'number', step: 'any', min: 0, value: p.maintenance_pct ?? 20 })}${field('active', 'Active (agents can pick it)', { type: 'checkbox', value: p.active ?? 1 })}
    ${field('description', 'Description used in proposals', { type: 'textarea', value: p.description, cls: 'span2' })}</div>`;
  const reload = () => { resetCache(); productsPage(el, params, q); };
  $('#exp', el)?.addEventListener('click', () => download('/api/export/products'));
  $('#new', el)?.addEventListener('click', async () => { if (await modal({ title: 'Add product', wide: true, body: form(), onSubmit: (d) => POST('/api/products', d) })) reload(); });
  on(el, 'click', '[data-edit]', async (e, b) => {
    const p = all.find((x) => String(x.id) === b.dataset.edit);
    if (await modal({ title: 'Edit ' + p.name, wide: true, body: form(p), onSubmit: (d) => PATCH('/api/products/' + p.id, d) })) { toast('Saved. Price changes are in the audit log.'); reload(); }
  });
}

// ---------------- Ad campaigns ----------------
export async function campaignsPage(el) {
  const rows = await GET('/api/campaigns');
  const owner = isOwner();
  const ratio = (n) => (n == null ? '—' : n.toFixed(2) + '×');
  mount(el, html`
    <div class="page-head"><h1>Ad campaigns</h1><div class="actions">${owner ? html`<button class="btn primary" id="new">Add campaign</button>` : ''}</div></div>
    <div class="card flush">${rows.length ? html`<div class="table-wrap"><table><thead><tr><th>Campaign</th><th>Channel</th><th>Dates</th><th class="num">Ad spend</th><th class="num">Leads</th><th class="num">Cost / lead</th><th class="num">Sales</th><th class="num">Cost / sale</th><th class="num">Revenue</th><th class="num">ROAS</th>${owner ? html`<th></th>` : ''}</tr></thead>
      <tbody>${rows.map((c) => html`<tr><td><b>${c.name}</b></td><td>${c.channel || ''}</td><td>${date(c.start_date)}${c.end_date ? ' – ' + date(c.end_date) : ''}</td><td class="num">${peso(c.ad_spend)}</td>
        <td class="num"><a href="#/leads?campaign_id=${c.id}&all=1">${c.leads}</a></td><td class="num">${c.cost_per_lead == null ? '—' : peso(c.cost_per_lead)}</td><td class="num">${c.sales}</td><td class="num">${c.cost_per_sale == null ? '—' : peso(c.cost_per_sale)}</td><td class="num">${peso(c.revenue)}</td><td class="num">${ratio(c.roas)}</td>
        ${owner ? html`<td><button class="btn sm" data-edit="${c.id}">Edit</button></td>` : ''}</tr>`)}</tbody></table></div>` : empty('No campaigns yet. Add each ad campaign so Sellora can show cost per lead and return on ad spend.')}</div>
    <p class="muted" style="margin-top:8px">Leads and sales tagged with a campaign are counted automatically. Revenue is won deal value (net of VAT).</p>`);
  const form = (c = {}) => html`<div class="grid g2">${field('name', 'Name', { required: true, value: c.name })}${field('channel', 'Channel', { type: 'select', options: ['Facebook ad', 'Rebphil ad', 'Peddler', 'Google ad', 'Event', 'Other'], value: c.channel })}
    ${field('start_date', 'Start', { type: 'date', value: c.start_date })}${field('end_date', 'End', { type: 'date', value: c.end_date })}${field('ad_spend', 'Ad spend (₱)', { type: 'number', step: 'any', min: 0, value: c.ad_spend ?? 0 })}${field('notes', 'Notes', { value: c.notes })}</div>`;
  const reload = () => { resetCache(); campaignsPage(el); };
  $('#new', el)?.addEventListener('click', async () => { if (await modal({ title: 'Add campaign', body: form(), onSubmit: (d) => POST('/api/campaigns', d) })) reload(); });
  on(el, 'click', '[data-edit]', async (e, b) => { const c = rows.find((x) => String(x.id) === b.dataset.edit); if (await modal({ title: 'Edit campaign', body: form(c), onSubmit: (d) => PATCH('/api/campaigns/' + c.id, d) })) reload(); });
}

// ---------------- Call scripts ----------------
export async function scripts(el) {
  const [rows, prods] = await Promise.all([GET('/api/scripts'), products()]);
  const manage = can('scripts.manage');
  mount(el, html`
    <div class="page-head"><h1>Call scripts</h1><div class="actions">${manage ? html`<button class="btn primary" id="new">New script</button>` : ''}</div></div>
    <p class="muted">The dialer shows the call list’s script, else the script for the lead’s product, else the general script. Use {name} and {agent} as placeholders.</p>
    ${rows.length ? rows.map((s) => html`<section class="card"><div class="card-head"><h2>${s.name}</h2><span class="muted">${s.product_name || 'All products'}</span>${s.active ? '' : html`<span class="badge">Off</span>`}${manage ? html`<div class="actions"><button class="btn sm" data-edit="${s.id}">Edit</button></div>` : ''}</div>
      <div class="script">${s.body}</div>${s.objections.length ? html`<h3 style="margin-top:12px">Objections</h3>${s.objections.map((o) => html`<details class="obj"><summary>${o.q}</summary><p>${o.a}</p></details>`)}` : ''}</section>`) : empty('No scripts yet.')}`);
  const form = (s = { objections: [] }) => {
    const obj = [...s.objections, { q: '', a: '' }, { q: '', a: '' }];
    return html`<div class="grid g2">${field('name', 'Name', { required: true, value: s.name })}${field('product_id', 'Product', { type: 'select', options: prods.map((p) => [p.id, p.name]), value: s.product_id, empty: 'All products' })}</div>
      ${field('body', 'Script', { type: 'textarea', rows: 10, value: s.body, max: 20000 })}
      <h3>Prepared answers to objections</h3>${obj.map((o, i) => html`<div class="grid g2">${field('q' + i, 'If they say', { value: o.q })}${field('a' + i, 'Answer', { type: 'textarea', rows: 2, value: o.a })}</div>`)}
      ${field('active', 'Active', { type: 'checkbox', value: s.active ?? 1 })}`;
  };
  const collect = (d) => {
    const objections = [];
    for (let i = 0; i < 50; i++) if (d['q' + i]) objections.push({ q: d['q' + i], a: d['a' + i] || '' });
    return { name: d.name, product_id: d.product_id || null, body: d.body, objections, active: d.active };
  };
  $('#new', el)?.addEventListener('click', async () => { if (await modal({ title: 'New script', wide: true, body: form(), onSubmit: (d) => POST('/api/scripts', collect(d)) })) scripts(el); });
  on(el, 'click', '[data-edit]', async (e, b) => { const s = rows.find((x) => String(x.id) === b.dataset.edit); if (await modal({ title: 'Edit script', wide: true, body: form(s), onSubmit: (d) => PATCH('/api/scripts/' + s.id, collect(d)) })) scripts(el); });
}

void confirmBox;
