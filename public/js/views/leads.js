import { state, html, raw, mount, $, $$, on, GET, POST, PATCH, qs, can, isOwner, modal, confirmBox, field, toast, showError, products, users, campaigns, phone, dateTime, date, rel, scoreBadge, statusBadge, LEAD_STATUS, ACT_TYPES, dispoName, dispo, empty, pager, setQuery, fileToText, fromLocalInput, toLocalInput, peso, stageName, download, isPast } from '../lib.js';

const S = () => state.me.settings;

async function leadFields(v = {}, mode = 'quick') {
  const [prods, camps] = await Promise.all([products(), campaigns()]);
  const prodOpts = prods.map((p) => [p.id, p.name + (p.edition ? ` (${p.edition})` : '')]);
  const sources = state.me.user.role === 'partner' ? ['Legacy Builder agent'] : S().lead_sources;
  const base = html`
    ${field('name', 'Name', { required: true, value: v.name })}
    ${field('mobile', 'Mobile number', { required: mode !== 'web', value: v.mobile, inputmode: 'tel', placeholder: '09XX XXX XXXX', type: 'tel' })}
    ${field('product_id', 'Product of interest', { type: 'select', options: prodOpts, value: v.product_id, empty: 'Choose…', required: true })}
    ${field('source', 'Where they came from', { type: 'select', options: sources, value: v.source || sources[0], required: true })}
    ${camps.length ? field('campaign_id', 'Ad campaign (if any)', { type: 'select', options: camps.map((c) => [c.id, c.name]), value: v.campaign_id, empty: 'None' }) : ''}`;
  const more = html`
    ${field('company_name', 'Company / school / office', { value: v.company_name, required: mode === 'full' })}
    ${field('email', 'Email', { type: 'email', value: v.email, required: mode === 'full' })}
    ${field('industry', 'Industry', { type: 'select', options: S().industries, value: v.industry, empty: 'Choose…', required: mode === 'full' })}
    ${field('city', 'City / province', { value: v.city, required: mode === 'full' })}
    ${field('position', 'Position', { value: v.position })}
    ${field('notes', 'Notes', { type: 'textarea', value: v.notes, rows: 2 })}`;
  return { base, more };
}

export async function quickAdd(prefill = {}) {
  const { base, more } = await leadFields(prefill);
  const isFull = !!prefill.full;
  let listOpts = [];
  if (can('calllists.manage')) listOpts = (await GET('/api/call-lists').catch(() => [])).filter((l) => l.status === 'active').map((l) => [l.id, l.name]);
  const r = await modal({
    title: isFull ? 'Add lead' : 'Quick add lead',
    body: html`<div class="grid g2">${base}</div>
      <details ${isFull ? raw('open') : ''}><summary>More details (optional)</summary><div class="grid g2" style="margin-top:10px">${more}</div></details>
      ${listOpts.length ? field('call_list_id', 'Add to call list', { type: 'select', options: listOpts, empty: 'Don’t add' }) : ''}
      ${field('consent', 'They agreed to be contacted (Data Privacy Act consent). Time and source are recorded.', { type: 'checkbox', value: true })}
      <small>Tip: press <b>N</b> anywhere to open quick add.</small>`,
    submit: 'Save lead',
    onSubmit: (d) => POST('/api/leads', { ...d, mode: isFull ? 'full' : 'quick' }),
  });
  if (r?.id) {
    toast('Lead saved.');
    if (location.hash.startsWith('#/leads')) window.dispatchEvent(new HashChangeEvent('hashchange'));
  }
  return r;
}

export async function list(el, params, q) {
  const [data, team, camps] = await Promise.all([GET('/api/leads' + qs({ limit: 50, sort: 'score', ...q })), can('leads.assign') ? users() : [], campaigns()]);
  const selected = new Set();
  const owner = isOwner();
  mount(el, html`
    <div class="page-head"><h1>${state.me.user.role === 'partner' ? 'My referrals' : 'Leads'}</h1><span class="muted">${data.total} found</span>
      <div class="actions">
        ${can('leads.write') ? html`<button class="btn" id="addFull">Add lead</button>` : ''}
        ${can('leads.import') ? html`<button class="btn" id="import">Import CSV</button>` : ''}
        ${owner ? html`<button class="btn" id="export">Export</button>` : ''}
        ${can('leads.write') || can('leads.referral') ? html`<button class="btn primary" id="qa">+ Quick add</button>` : ''}
      </div></div>
    <form class="filters" id="f">
      <input type="search" name="q" placeholder="Name, company, number, email" value="${q.q || ''}">
      <select name="status"><option value="">Open leads</option>${Object.entries(LEAD_STATUS).map(([k, v]) => html`<option value="${k}" ${q.status === k ? raw('selected') : ''}>${v}</option>`)}</select>
      <select name="temp"><option value="">Any score</option>${['hot', 'warm', 'cold'].map((t) => html`<option value="${t}" ${q.temp === t ? raw('selected') : ''}>${t[0].toUpperCase() + t.slice(1)}</option>`)}</select>
      <select name="source"><option value="">Any source</option>${S().lead_sources.map((s) => html`<option ${q.source === s ? raw('selected') : ''}>${s}</option>`)}</select>
      ${camps.length ? html`<select name="campaign_id"><option value="">Any campaign</option>${camps.map((c) => html`<option value="${c.id}" ${String(q.campaign_id) === String(c.id) ? raw('selected') : ''}>${c.name}</option>`)}</select>` : ''}
      ${can('leads.viewAll') ? html`<select name="owner"><option value="">Anyone</option><option value="me" ${q.owner === 'me' ? raw('selected') : ''}>Mine</option><option value="none" ${q.owner === 'none' ? raw('selected') : ''}>Unassigned</option>${team.map((u) => html`<option value="${u.id}" ${String(q.owner) === String(u.id) ? raw('selected') : ''}>${u.name}</option>`)}</select>` : ''}
      <select name="sort">${[['score', 'Best first'], ['created', 'Newest'], ['next_call', 'Next call'], ['name', 'Name']].map(([k, v]) => html`<option value="${k}" ${q.sort === k ? raw('selected') : ''}>${v}</option>`)}</select>
    </form>
    <div class="row" id="bulk" hidden style="margin-bottom:10px">
      <b id="selCount"></b>
      ${can('leads.assign') ? html`<button class="btn sm" data-bulk="assign">Assign…</button>` : ''}
      ${can('calllists.manage') ? html`<button class="btn sm" data-bulk="list">Add to call list…</button>` : ''}
      ${owner ? html`<button class="btn sm" data-bulk="archive">Delete (archive)</button>` : ''}
    </div>
    <div class="card flush">${data.items.length ? html`<div class="table-wrap"><table>
      <thead><tr><th><input type="checkbox" id="all" aria-label="Select all"></th><th>Lead</th><th>Mobile</th><th class="hide-sm">Product</th><th class="hide-sm">Source</th><th>Status</th><th>Score</th><th class="hide-sm">Owner</th><th class="hide-sm">Last / next</th></tr></thead>
      <tbody>${data.items.map((l) => html`<tr>
        <td><input type="checkbox" data-sel="${l.id}" aria-label="Select ${l.name}"></td>
        <td><a href="#/leads/${l.id}"><b>${l.name}</b></a><span class="sub">${l.company_name || ''}${l.city ? ' · ' + l.city : ''}</span></td>
        <td>${phone(l.mobile)}${l.mobile_status === 'invalid' || l.mobile_status === 'wrong' ? html` <span class="badge bad">bad</span>` : ''}${l.on_dnc ? html` <span class="badge bad">DNC</span>` : ''}</td>
        <td class="hide-sm">${l.product_name || l.product_interest || ''}</td>
        <td class="hide-sm">${l.source || ''}${l.campaign_name ? html`<span class="sub">${l.campaign_name}</span>` : ''}</td>
        <td>${statusBadge(l.status)}${l.attempts ? html`<span class="sub">${l.attempts} tries</span>` : ''}</td>
        <td>${scoreBadge(l.score)}</td>
        <td class="hide-sm">${l.owner_name || html`<span class="muted">Unassigned</span>`}</td>
        <td class="hide-sm">${l.last_disposition ? dispoName(l.last_disposition) : ''}${l.next_call_at ? html`<span class="sub ${isPast(l.next_call_at) ? 'overdue' : ''}">${dateTime(l.next_call_at)}</span>` : ''}</td>
      </tr>`)}</tbody></table></div>${pager(data.total, data.page, data.limit)}` : empty('No leads match. Add one with Quick add, import a CSV, or use the Lead finder.')}</div>`);

  const f = $('#f', el);
  f.addEventListener('change', () => setQuery({ ...Object.fromEntries(new FormData(f)), page: '' }));
  f.addEventListener('submit', (e) => { e.preventDefault(); setQuery({ ...Object.fromEntries(new FormData(f)), page: '' }); });
  on(el, 'click', '[data-page]', (e, t) => setQuery({ page: t.dataset.page }));
  $('#qa', el)?.addEventListener('click', () => quickAdd());
  $('#addFull', el)?.addEventListener('click', () => quickAdd({ full: true }));
  $('#import', el)?.addEventListener('click', importLeads);
  $('#export', el)?.addEventListener('click', () => download('/api/export/leads'));
  const sync = () => { $('#bulk', el).hidden = !selected.size; $('#selCount', el).textContent = `${selected.size} selected`; };
  on(el, 'change', '[data-sel]', (e, t) => { t.checked ? selected.add(+t.dataset.sel) : selected.delete(+t.dataset.sel); sync(); });
  $('#all', el)?.addEventListener('change', (e) => { $$('[data-sel]', el).forEach((c) => { c.checked = e.target.checked; c.checked ? selected.add(+c.dataset.sel) : selected.delete(+c.dataset.sel); }); sync(); });
  on(el, 'click', '[data-bulk]', async (e, t) => {
    const ids = [...selected];
    try {
      if (t.dataset.bulk === 'assign') {
        const r = await modal({ title: `Assign ${ids.length} leads`, body: field('owner_id', 'Assign to', { type: 'select', options: team.map((u) => [u.id, u.name]), empty: 'Unassigned' }), submit: 'Assign', onSubmit: (d) => POST('/api/leads/bulk', { action: 'assign', ids, owner_id: d.owner_id || null }) });
        if (r) toast('Leads assigned.');
      } else if (t.dataset.bulk === 'list') {
        const lists = (await GET('/api/call-lists')).filter((l) => l.status !== 'done');
        const r = await modal({ title: `Add ${ids.length} leads to a call list`, body: field('call_list_id', 'Call list', { type: 'select', options: lists.map((l) => [l.id, l.name]), required: true }), submit: 'Add', onSubmit: (d) => POST('/api/leads/bulk', { action: 'add_to_list', ids, call_list_id: d.call_list_id }) });
        if (r) toast(`${r.added} added. Do-Not-Call, converted, and bad numbers are skipped.`);
      } else if (t.dataset.bulk === 'archive') {
        if (!(await confirmBox('Delete leads', `Archive ${ids.length} leads? Only the Owner can restore them.`, 'Archive', true))) return;
        await POST('/api/leads/bulk', { action: 'archive', ids });
        toast('Archived.');
      }
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } catch (ex) { showError(ex); }
  });
}

async function importLeads() {
  const [camps, team, lists] = await Promise.all([campaigns(), users(), can('calllists.manage') ? GET('/api/call-lists') : []]);
  const r = await modal({
    title: 'Import leads from CSV', wide: true,
    body: html`<p class="muted">Save your Excel or Google Sheet as <b>CSV</b>. Use a header row. Sellora understands columns like
      <code>name</code>, <code>company</code>, <code>mobile</code>, <code>email</code>, <code>industry</code>, <code>city</code>, <code>province</code>, <code>position</code>, <code>product</code>, <code>source</code>, <code>notes</code>.
      Every row is checked: duplicates (same mobile or email) are skipped, numbers are converted to +63 format, and invalid numbers are flagged.</p>
      <div class="grid g2">
        ${field('file', 'CSV file', { type: 'file', required: true })}
        ${field('source', 'Lead source (if the file has none)', { type: 'select', options: S().lead_sources, value: 'Import' })}
        ${camps.length ? field('campaign_id', 'Ad campaign', { type: 'select', options: camps.map((c) => [c.id, c.name]), empty: 'None' }) : ''}
        ${field('owner_id', 'Assign to', { type: 'select', options: team.map((u) => [u.id, u.name]), empty: 'Unassigned' })}
        ${lists.length ? field('call_list_id', 'Also add to call list', { type: 'select', options: lists.map((l) => [l.id, l.name]), empty: 'No' }) : ''}
        ${field('consent_source', 'Where consent was given', { placeholder: 'e.g. Event sign-up sheet, Nov 2026' })}
      </div>
      ${field('consent', 'Everyone in this file agreed to be contacted', { type: 'checkbox' })}`,
    submit: 'Import',
    onOpen: (form) => { $('input[type=file]', form).accept = '.csv,text/csv'; },
    onSubmit: async (d) => {
      const file = d.file?.[0];
      if (!file) throw new Error('Choose a CSV file.');
      if (/\.xlsx?$/i.test(file.name)) throw new Error('This is an Excel file. In Excel use File → Save As → CSV, then import that.');
      const csv = await fileToText(file);
      delete d.file;
      return POST('/api/leads/import', { ...d, csv });
    },
  });
  if (!r) return;
  await modal({
    title: 'Import finished', submit: 'Done', cancel: '',
    body: html`<p><b>${r.created}</b> leads added. <b>${r.duplicates.length}</b> duplicates skipped. <b>${r.invalid_numbers}</b> flagged with invalid numbers. <b>${r.errors.length}</b> rows had problems.</p>
      ${r.duplicates.length ? html`<details><summary>Duplicates</summary><ul>${r.duplicates.slice(0, 200).map((x) => html`<li>Row ${x.row}: ${x.name} (already ${x.existing})</li>`)}</ul></details>` : ''}
      ${r.errors.length ? html`<details open><summary>Problems</summary><ul>${r.errors.slice(0, 200).map((x) => html`<li>Row ${x.row}: ${x.name || ''} — ${x.message}</li>`)}</ul></details>` : ''}`,
  });
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

const actIcon = { call: '✆', meeting: '👥', demo: '▶', site_visit: '⌂', message: '✉', note: '✎', task: '☐' };

export function timeline(calls, activities) {
  const items = [
    ...calls.map((c) => ({ at: c.started_at, icon: c.direction === 'inbound' ? '↙' : '✆', title: `${c.direction === 'inbound' ? 'Inbound' : 'Call'}: ${c.disposition ? dispoName(c.disposition) : 'no outcome yet'}`, sub: [c.agent_name, c.duration_sec ? Math.round(c.duration_sec / 60) + ' min' : '', c.next_step].filter(Boolean).join(' · '), notes: c.notes, color: dispo(c.disposition)?.color })),
    ...activities.map((a) => ({ at: a.done_at || a.due_at || a.created_at, icon: actIcon[a.type] || '•', title: `${ACT_TYPES[a.type]}${a.subject ? ': ' + a.subject : ''}`, sub: [a.owner_name, a.done ? 'done' : a.due_at ? 'due ' + dateTime(a.due_at) : ''].filter(Boolean).join(' · '), notes: a.notes, open: !a.done && a.due_at, overdue: !a.done && isPast(a.due_at), id: a.id })),
  ].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  if (!items.length) return empty('No calls or activities yet.');
  return html`<ul class="list timeline">${items.map((i) => html`<li><span class="icon" style="${i.color ? `border-color:${i.color}` : ''}">${i.icon}</span>
    <div class="grow"><div class="${i.overdue ? 'overdue' : ''}">${i.title}</div><small>${i.sub}</small>${i.notes ? html`<p style="margin:4px 0 0;white-space:pre-wrap">${i.notes}</p>` : ''}</div>
    ${i.open ? html`<button class="btn sm" data-done-act="${i.id}">Done</button>` : ''}
    <span class="when">${dateTime(i.at)}</span></li>`)}</ul>`;
}

export async function logActivity({ lead_id, deal_id, company_id, schedule = false }) {
  const types = Object.entries(ACT_TYPES).filter(([k]) => (schedule ? true : k !== 'task'));
  const team = can('deals.assign') ? await users() : [];
  return modal({
    title: schedule ? 'Schedule a follow-up' : 'Log an activity',
    body: html`<div class="grid g2">
      ${field('type', 'Type', { type: 'select', options: types, value: schedule ? 'call' : 'note' })}
      ${schedule ? field('due_at', 'Due', { type: 'datetime-local', required: true, value: toLocalInput(new Date(Date.now() + 86400e3).toISOString()) }) : field('at', 'When', { type: 'datetime-local', value: toLocalInput(new Date().toISOString()) })}
      </div>
      ${field('subject', schedule ? 'What needs to be done' : 'Summary', { required: true })}
      ${field('notes', 'Notes', { type: 'textarea' })}
      ${schedule && team.length ? field('owner_id', 'Assign to', { type: 'select', options: team.map((u) => [u.id, u.name]), value: state.me.user.id }) : ''}`,
    submit: 'Save',
    onSubmit: (d) => POST('/api/activities', { ...d, lead_id, deal_id, company_id, done: !schedule, due_at: fromLocalInput(d.due_at), at: fromLocalInput(d.at) }),
  });
}

export async function detail(el, { id }) {
  const d = await GET('/api/leads/' + id);
  const l = d.lead;
  const owner = isOwner();
  const canWrite = can('leads.write');
  const team = can('leads.assign') ? await users() : [];
  mount(el, html`
    <div class="page-head">
      <div><h1>${l.name}</h1><span class="muted">${[l.position, l.company_name, l.city].filter(Boolean).join(' · ')}</span></div>
      ${statusBadge(l.status)} ${scoreBadge(l.score)} ${l.on_dnc ? html`<span class="badge bad">Do not call</span>` : ''} ${l.archived_at ? html`<span class="badge bad">Archived</span>` : ''}
      <div class="actions">
        ${can('dialer.use') && l.mobile && !l.on_dnc ? html`<a class="btn primary" href="#/dial/lead/${l.id}">✆ Call</a>` : ''}
        ${d.deal ? html`<a class="btn" href="#/deals/${d.deal.id}">Open deal</a>` : can('deals.write') && !['dnc'].includes(l.status) ? html`<button class="btn" id="convert">Convert to deal</button>` : ''}
        ${can('sales.create') && !d.deal ? html`<a class="btn" href="#/sales/new?lead=${l.id}">Record a sale</a>` : ''}
        ${canWrite ? html`<button class="btn" id="sched">Schedule follow-up</button>` : ''}
      </div></div>
    <div class="cols">
      <div class="stack">
        <section class="card"><div class="card-head"><h2>Activity</h2><div class="actions">${can('activities.write') ? html`<button class="btn sm" id="log">Log activity</button>` : ''}</div></div>${timeline(d.calls, d.activities)}</section>
      </div>
      <div class="stack">
        <section class="card"><div class="card-head"><h2>Details</h2>${canWrite ? html`<div class="actions"><button class="btn sm" id="edit">Edit</button></div>` : ''}</div>
          <dl class="kv">
            <dt>Mobile</dt><dd>${phone(l.mobile) || '—'} ${l.mobile_status === 'invalid' || l.mobile_status === 'wrong' ? html`<span class="badge bad">${l.mobile_status}</span>` : ''}</dd>
            <dt>Email</dt><dd>${l.email || '—'}</dd>
            <dt>Company</dt><dd>${l.company_id ? html`<a href="#/companies/${l.company_id}">${l.company_name || 'Company'}</a>` : l.company_name || '—'}</dd>
            <dt>Industry</dt><dd>${l.industry || '—'}</dd>
            <dt>Area</dt><dd>${[l.city, l.province].filter(Boolean).join(', ') || '—'}</dd>
            <dt>Interested in</dt><dd>${l.product_name || l.product_interest || '—'}</dd>
            <dt>Source</dt><dd>${l.source || '—'}${l.campaign_name ? ' · ' + l.campaign_name : ''}</dd>
            <dt>Owner</dt><dd>${l.owner_name || 'Unassigned'}</dd>
            <dt>Attempts</dt><dd>${l.attempts} ${l.next_call_at ? html`· next call ${dateTime(l.next_call_at)}` : ''}</dd>
            ${l.decision_maker_name ? html`<dt>Decision maker</dt><dd>${l.decision_maker_name}${l.best_time ? ' · best time: ' + l.best_time : ''}</dd>` : ''}
            ${l.close_reason ? html`<dt>Closed because</dt><dd>${l.close_reason}</dd>` : ''}
            <dt>Consent</dt><dd>${l.consent ? html`Yes · ${dateTime(l.consent_at)}<br><small>${l.consent_source || ''}</small>` : html`<span class="red">Not recorded</span>`}</dd>
            <dt>Added</dt><dd>${dateTime(l.created_at)}</dd>
          </dl>
          ${l.notes ? html`<p style="margin-top:10px;white-space:pre-wrap">${l.notes}</p>` : ''}
        </section>
        ${d.deal ? html`<section class="card"><h2>Deal</h2><a href="#/deals/${d.deal.id}">${d.deal.title}</a><p class="muted">${stageName(d.deal.stage)} · ${peso(d.deal.value)}</p></section>` : ''}
        ${d.lists.length ? html`<section class="card"><h2>Call lists</h2><ul class="list">${d.lists.map((x) => html`<li><a href="#/call-lists/${x.id}" class="grow">${x.name}</a><small>${x.status}</small></li>`)}</ul></section>` : ''}
        <section class="card"><h2>More</h2><div class="row">
          ${canWrite && !['closed', 'converted', 'dnc'].includes(l.status) ? html`<button class="btn sm" id="close">Close lead</button>` : ''}
          ${canWrite && ['closed', 'unreachable', 'bad_number'].includes(l.status) ? html`<button class="btn sm" id="reopen">Re-open</button>` : ''}
          ${(can('dialer.use') || canWrite) && l.mobile && !l.on_dnc ? html`<button class="btn sm" id="dnc">Add to Do-Not-Call</button>` : ''}
          ${owner && !l.archived_at ? html`<button class="btn sm" id="archive">Delete (archive)</button>` : ''}
          ${owner ? html`<button class="btn sm" id="pdExport">Export personal data</button><button class="btn sm" id="pdErase">Erase on request</button>` : ''}
        </div></section>
      </div>
    </div>`);

  const reload = () => detail(el, { id });
  $('#log', el)?.addEventListener('click', async () => { if (await logActivity({ lead_id: l.id })) reload(); });
  $('#sched', el)?.addEventListener('click', async () => { if (await logActivity({ lead_id: l.id, schedule: true })) reload(); });
  on(el, 'click', '[data-done-act]', async (e, t) => { await PATCH('/api/activities/' + t.dataset.doneAct, { done: true }).catch(showError); reload(); });
  $('#edit', el)?.addEventListener('click', async () => {
    const { base, more } = await leadFields(l);
    const r = await modal({
      title: 'Edit lead', wide: true,
      body: html`<div class="grid g2">${base}${more}
        ${team.length ? field('owner_id', 'Owner', { type: 'select', options: team.map((u) => [u.id, u.name]), value: l.owner_id, empty: 'Unassigned' }) : ''}
        ${field('decision_maker_name', 'Decision maker', { value: l.decision_maker_name })}${field('best_time', 'Best time to call', { value: l.best_time })}</div>
        ${field('consent', 'They agreed to be contacted (consent)', { type: 'checkbox', value: !!l.consent })}`,
      onSubmit: (dt) => { if (!team.length) delete dt.owner_id; return PATCH('/api/leads/' + l.id, dt); },
    });
    if (r) { toast('Saved.'); reload(); }
  });
  $('#convert', el)?.addEventListener('click', async () => {
    const r = await modal({
      title: 'Convert to deal',
      body: html`${field('title', 'Deal title', { value: l.company_name || l.name, required: true })}
        ${field('next_step', 'Next step', { required: true, placeholder: 'e.g. Schedule demo' })}
        <div class="grid g2">${field('next_step_due', 'Next step due', { type: 'datetime-local', required: true })}${field('expected_close', 'Expected close', { type: 'date' })}</div>`,
      submit: 'Create deal',
      onSubmit: (dt) => POST(`/api/leads/${l.id}/convert`, { ...dt, next_step_due: fromLocalInput(dt.next_step_due) }),
    });
    if (r) location.hash = '#/deals/' + r.deal_id;
  });
  $('#close', el)?.addEventListener('click', async () => {
    const r = await modal({ title: 'Close lead', body: field('close_reason', 'Reason', { type: 'select', options: S().not_interested_reasons, required: true }), submit: 'Close', onSubmit: (dt) => PATCH('/api/leads/' + l.id, { status: 'closed', close_reason: dt.close_reason }) });
    if (r) reload();
  });
  $('#reopen', el)?.addEventListener('click', async () => { await PATCH('/api/leads/' + l.id, { status: 'working' }).catch(showError); reload(); });
  $('#dnc', el)?.addEventListener('click', async () => {
    const r = await modal({ title: 'Add to Do-Not-Call', body: html`<p>The dialer and SMS will skip ${phone(l.mobile)} permanently. Only the Owner can undo this.</p>${field('reason', 'Reason', { value: 'Asked not to be contacted' })}`, submit: 'Add to Do-Not-Call', danger: true, onSubmit: (dt) => POST('/api/dnc', { number: l.mobile, reason: dt.reason }) });
    if (r) reload();
  });
  $('#archive', el)?.addEventListener('click', async () => {
    if (!(await confirmBox('Delete lead', 'Archive this lead? You can restore it in Settings → Archived.', 'Archive', true))) return;
    await POST(`/api/archive/lead/${l.id}`).catch(showError);
    location.hash = '#/leads';
  });
  $('#pdExport', el)?.addEventListener('click', async () => {
    const data = await GET(`/api/leads/${l.id}/personal-data`);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    a.download = `personal-data-lead-${l.id}.json`;
    a.click();
  });
  $('#pdErase', el)?.addEventListener('click', async () => {
    if (!(await confirmBox('Erase personal data', 'This removes the name, number, email, and notes from this lead and its calls, for a data subject request under the Data Privacy Act. It cannot be undone. A Do-Not-Call entry, if any, is kept so the person is never contacted again.', 'Erase', true))) return;
    await POST(`/api/leads/${l.id}/erase`).catch(showError);
    toast('Personal data erased.');
    location.hash = '#/leads';
  });
}

// --- Rebphil directory lead finder
export async function finder(el, params, q) {
  const data = await GET('/api/finder' + qs(q));
  const selected = new Set();
  mount(el, html`
    <div class="page-head"><h1>Lead finder</h1><span class="muted">Rebphil business directory · opted-in businesses only</span>
      <div class="actions"><button class="btn primary" id="make" disabled>Create call list</button><button class="btn" id="addOnly" disabled>Add as leads</button></div></div>
    ${data.sample ? html`<div class="alert"><span class="badge sample">SAMPLE DATA</span> The Rebphil directory API is not connected yet, so these are fictional businesses for testing. Set <code>REBPHIL_API_URL</code> once the API spec is agreed.</div>` : ''}
    <form class="filters" id="f">
      <input type="search" name="q" placeholder="Business or contact name" value="${q.q || ''}">
      <select name="industry"><option value="">Any industry</option>${S().industries.map((i) => html`<option ${q.industry === i ? raw('selected') : ''}>${i}</option>`)}</select>
      <input name="city" placeholder="City" value="${q.city || ''}">
      <input name="province" placeholder="Province" value="${q.province || ''}">
      <select name="size"><option value="">Any size</option>${data.sizes.map((s) => html`<option ${q.size === s ? raw('selected') : ''}>${s}</option>`)}</select>
      <button class="btn">Search</button>
    </form>
    <div class="card flush">${data.items.length ? html`<div class="table-wrap"><table><thead><tr><th><input type="checkbox" id="all" aria-label="Select all"></th><th>Business</th><th>Contact</th><th>Industry</th><th>Area</th><th>Size</th><th></th></tr></thead>
      <tbody>${data.items.map((b) => html`<tr><td>${b.lead_id || b.on_dnc ? '' : html`<input type="checkbox" data-sel="${b.id}" aria-label="Select ${b.business_name}">`}</td>
        <td><b>${b.business_name}</b></td><td>${b.contact_name}<span class="sub">${b.position || ''}</span></td><td>${b.industry}</td><td>${b.city}<span class="sub">${b.province}</span></td><td>${b.size}</td>
        <td>${b.lead_id ? html`<a class="badge ok" href="#/leads/${b.lead_id}">Already a lead</a>` : b.on_dnc ? html`<span class="badge bad">Do not call</span>` : ''}</td></tr>`)}</tbody></table></div>` : empty('No businesses match these filters.')}</div>`);
  const f = $('#f', el);
  f.addEventListener('submit', (e) => { e.preventDefault(); setQuery(Object.fromEntries(new FormData(f))); });
  const sync = () => { $('#make', el).disabled = $('#addOnly', el).disabled = !selected.size; $('#make', el).textContent = selected.size ? `Create call list (${selected.size})` : 'Create call list'; };
  on(el, 'change', '[data-sel]', (e, t) => { t.checked ? selected.add(t.dataset.sel) : selected.delete(t.dataset.sel); sync(); });
  $('#all', el)?.addEventListener('change', (e) => { $$('[data-sel]', el).forEach((c) => { c.checked = e.target.checked; c.checked ? selected.add(c.dataset.sel) : selected.delete(c.dataset.sel); }); sync(); });
  if (!can('calllists.manage')) $('#make', el).hidden = true;
  $('#addOnly', el).onclick = async () => {
    try { const r = await POST('/api/finder/import', { ids: [...selected] }); toast(`${r.created} leads added, ${r.existing} already in Sellora.`); finder(el, params, q); } catch (e) { showError(e); }
  };
  $('#make', el).onclick = async () => {
    const [team, prods, scripts] = await Promise.all([users(), products(), GET('/api/scripts')]);
    const r = await modal({
      title: `Create call list from ${selected.size} businesses`,
      body: html`${field('call_list_name', 'Call list name', { required: true, value: [q.industry, q.city].filter(Boolean).join(' — ') || 'Rebphil leads' })}
        ${field('product_id', 'Product to offer', { type: 'select', options: prods.map((p) => [p.id, p.name]), empty: 'Any' })}
        ${field('script_id', 'Call script', { type: 'select', options: scripts.map((s) => [s.id, s.name]), empty: 'Default' })}
        <div class="field"><label>Assign agents</label>${team.filter((u) => ['agent', 'manager', 'owner'].includes(u.role)).map((u) => html`<label class="check"><input type="checkbox" name="agent_ids" value="${u.id}" data-multi="1"> ${u.name}</label>`)}</div>`,
      submit: 'Create',
      onSubmit: (d) => POST('/api/finder/import', { ...d, ids: [...selected] }),
    });
    if (r?.list_id) { toast(`${r.created} new leads, ${r.existing} already known.`); location.hash = '#/call-lists/' + r.list_id; }
  };
}

void date; void rel;
