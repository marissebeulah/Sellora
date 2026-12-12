import { state, html, raw, mount, $, $$, on, GET, POST, PATCH, PUT, DEL, qs, can, isOwner, modal, confirmBox, field, toast, showError, dateTime, rel, phone, empty, pager, setQuery, download, resetCache, stageName } from '../lib.js';

const TABS = [['general', 'General'], ['pipeline', 'Pipeline'], ['dispositions', 'Dispositions'], ['lists', 'Lists'], ['users', 'Users'], ['dnc', 'Do-Not-Call'], ['security', 'Login history'], ['audit', 'Audit log'], ['archived', 'Archived'], ['integrations', 'Integrations'], ['export', 'Export']];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ACTIONS = { create_deal: 'Create deal', create_deal_task: 'Create deal + task', schedule_callback: 'Schedule callback', retry_later: 'Retry later', send_sms: 'Send SMS', close_lead: 'Close lead', add_dnc: 'Add to Do-Not-Call', log_only: 'Log only', gatekeeper: 'Gatekeeper (built-in)', flag_wrong: 'Flag wrong number (built-in)', flag_invalid: 'Flag invalid (built-in)', missed_call: 'Missed call task (built-in)' };
const GROUPS = { connected: 'Connected', not_connected: 'Not connected', inbound: 'Inbound', compliance: 'Compliance' };

async function refreshMe() { state.me = await GET('/api/auth/me'); }

export async function settings(el, { tab = 'general' }) {
  if (!isOwner()) return mount(el, html`<div class="alert err">Only the Owner can open Settings.</div>`);
  mount(el, html`<div class="page-head"><h1>Settings</h1></div><nav class="tabs">${TABS.map(([k, v]) => html`<a href="#/settings/${k}" class="${k === tab ? 'active' : ''}">${v}</a>`)}</nav><div id="tab"></div>`);
  const t = $('#tab', el);
  const fn = { general, pipeline, dispositions, lists, usersTab, dnc, security, audit, archived, integrations, exportTab }[tab === 'users' ? 'usersTab' : tab === 'export' ? 'exportTab' : tab];
  if (fn) await fn(t);
}

async function general(el) {
  const { tenant, settings: s } = await GET('/api/settings');
  mount(el, html`<form id="g" class="stack">
    <section class="card"><h2>Company</h2><div class="grid g3">${field('tenant_name', 'Company name', { value: tenant.name })}${field('privacy_url', 'Privacy notice link (shown on web forms)', { value: s.privacy_url, placeholder: 'https://…' })}${field('brochure_link', 'Brochure link for SMS', { value: s.brochure_link })}</div></section>
    <section class="card"><h2>Calling</h2><div class="grid g4">${field('ch_start', 'Calling hours start', { type: 'time', value: s.calling_hours.start })}${field('ch_end', 'Calling hours end', { type: 'time', value: s.calling_hours.end })}${field('max_attempts', 'Max call attempts per lead', { type: 'number', min: 1, max: 10, value: s.max_attempts })}${field('recheck_days', '"Not interested" recheck after (days)', { type: 'number', min: 0, value: s.recheck_days })}</div>
      <div class="field" style="margin-top:10px"><label>Calling days</label><div class="row">${DAYS.map((d, i) => html`<label class="check"><input type="checkbox" name="day" value="${i}" data-multi="1" ${s.calling_hours.days.includes(i) ? raw('checked') : ''}> ${d}</label>`)}</div></div>
      <p class="muted">The dialer will not dial outside these hours (Asia/Manila). Retries that fall outside are moved to the next opening.</p></section>
    <section class="card"><h2>Targets, money, and alerts</h2><div class="grid g4">
      ${field('t_monthly', 'Monthly sales target (₱)', { type: 'number', min: 0, value: s.targets.monthly })}${field('t_yearly', 'Yearly sales target (₱)', { type: 'number', min: 0, value: s.targets.yearly })}
      ${field('vat_pct', 'VAT %', { type: 'number', step: 'any', value: s.vat_pct })}${field('high_value', 'High-value deal alert at (₱)', { type: 'number', min: 0, value: s.high_value })}
      ${field('stuck_days', 'Flag deals stuck in a stage after (days)', { type: 'number', min: 1, value: s.stuck_days })}${field('no_activity_remind_days', 'Remind agent after no activity (days)', { type: 'number', min: 1, value: s.no_activity_remind_days })}
      ${field('no_activity_alert_days', 'Alert Owner after no activity (days)', { type: 'number', min: 1, value: s.no_activity_alert_days })}${field('session_timeout_min', 'Sign out after inactivity (minutes)', { type: 'number', min: 5, value: s.session_timeout_min })}
      ${field('dl_agent', 'Agent discount limit %', { type: 'number', step: 'any', value: s.discount_limits.agent })}${field('dl_manager', 'Manager discount limit %', { type: 'number', step: 'any', value: s.discount_limits.manager })}
      ${field('auto_assign', 'Assign new leads', { type: 'select', options: [['off', 'Manually'], ['round_robin', 'Round-robin to agents']], value: s.auto_assign })}
      </div>${field('prices_include_vat', 'Prices in the price list already include VAT', { type: 'checkbox', value: s.prices_include_vat })}</section>
    <section class="card"><h2>SMS templates</h2><p class="muted">Placeholders: {name} {product} {agent} {company} {link}. In Phase 1 SMS opens on the agent’s phone; automatic sending needs the SMS gateway (Phase 2).</p>
      <div class="grid g2">${field('sms_after_call', 'Thank-you after a call', { type: 'textarea', value: s.sms_after_call })}${field('sms_unreachable', 'After the last "No answer" try', { type: 'textarea', value: s.sms_unreachable })}</div></section>
    <div><button class="btn primary lg">Save settings</button></div></form>`);
  $('#g', el).onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const v = (n) => f[n].value;
    try {
      await PUT('/api/settings', {
        tenant_name: v('tenant_name'), privacy_url: v('privacy_url'), brochure_link: v('brochure_link'),
        calling_hours: { start: v('ch_start'), end: v('ch_end'), days: $$('input[name=day]', f).filter((c) => c.checked).map((c) => +c.value) },
        max_attempts: v('max_attempts'), recheck_days: v('recheck_days'), targets: { monthly: v('t_monthly'), yearly: v('t_yearly') },
        vat_pct: v('vat_pct'), high_value: v('high_value'), stuck_days: v('stuck_days'), no_activity_remind_days: v('no_activity_remind_days'),
        no_activity_alert_days: v('no_activity_alert_days'), session_timeout_min: v('session_timeout_min'), auto_assign: v('auto_assign'),
        discount_limits: { agent: v('dl_agent'), manager: v('dl_manager') }, prices_include_vat: f.prices_include_vat.checked,
        sms_after_call: v('sms_after_call'), sms_unreachable: v('sms_unreachable'),
      });
      await refreshMe();
      toast('Settings saved.');
    } catch (ex) { showError(ex); }
  };
}

async function pipeline(el) {
  const { settings: s } = await GET('/api/settings');
  mount(el, html`<form id="p" class="card"><h2>Pipeline stages</h2><p class="muted">Stages are fixed so reports stay comparable. You can rename them and change default probabilities (forecast = value × probability). Won is always 100% and Lost 0%.</p>
    <div class="table-wrap"><table><thead><tr><th>Stage</th><th>Name</th><th>Default probability %</th><th>Required to move here</th></tr></thead><tbody>
    ${s.stages.map((st) => html`<tr><td><code>${st.key}</code></td><td><input name="n_${st.key}" value="${st.name}" aria-label="Name for ${st.key}"></td><td><input name="p_${st.key}" type="number" min="0" max="100" value="${st.probability}" ${['won', 'lost'].includes(st.key) ? raw('disabled') : ''} aria-label="Probability for ${st.key}"></td><td><small>${st.requires}</small></td></tr>`)}
    </tbody></table></div><button class="btn primary" style="margin-top:12px">Save stages</button></form>`);
  $('#p', el).onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await PUT('/api/settings', { stages: s.stages.map((st) => ({ key: st.key, name: f['n_' + st.key].value, probability: f['p_' + st.key].value })) });
      await refreshMe(); toast('Stages saved.');
    } catch (ex) { showError(ex); }
  };
}

async function dispositions(el) {
  const [rows, { custom_actions }] = await Promise.all([GET('/api/dispositions?all=1'), GET('/api/settings')]);
  mount(el, html`<div class="card flush"><div class="card-head" style="padding:14px 16px 0"><h2>Call dispositions</h2><div class="actions"><button class="btn primary sm" id="add">+ Add disposition</button></div></div>
    <p class="muted" style="padding:0 16px">Every call ends with one of these. Built-in ones cannot be deleted, only turned off, so old call records keep their meaning. Retry times and limits are defaults you can change.</p>
    <div class="table-wrap"><table><thead><tr><th>Order</th><th>Name</th><th>Group</th><th>What happens next</th><th>Retry</th><th>Attempt?</th><th>On dialer</th><th>Status</th><th></th></tr></thead>
    <tbody>${rows.map((d, i) => html`<tr style="${d.active ? '' : 'opacity:.55'}"><td><button class="icon-btn" data-up="${i}" aria-label="Move up" ${i ? '' : raw('disabled')}>↑</button><button class="icon-btn" data-down="${i}" aria-label="Move down" ${i < rows.length - 1 ? '' : raw('disabled')}>↓</button></td>
      <td><span class="badge" style="border-left:4px solid ${d.color}">${d.name}</span>${d.builtin ? html`<span class="sub">built-in</span>` : ''}</td><td>${GROUPS[d.grp]}</td><td>${ACTIONS[d.action] || d.action}${d.deal_stage ? ' → ' + stageName(d.deal_stage) : ''}</td>
      <td>${d.action === 'retry_later' ? html`${d.next_day_at ? 'next working day ' + d.next_day_at : (d.retry_minutes || 0) + ' min'}, max ${d.max_tries || state.me.settings.max_attempts}` : ''}</td><td>${d.counts_attempt ? 'Yes' : 'No'}</td><td>${d.show_on_dialer ? 'Yes' : 'No'}</td><td>${d.active ? 'On' : 'Off'}</td>
      <td><button class="btn sm" data-edit="${d.id}">Edit</button></td></tr>`)}</tbody></table></div></div>`);
  const form = (d = {}) => html`<div class="grid g2">
    ${field('name', 'Name', { required: true, value: d.name })}${field('color', 'Color', { type: 'color', value: d.color || '#475569' })}
    ${d.builtin ? '' : html`${field('grp', 'Group', { type: 'select', options: Object.entries(GROUPS), value: d.grp || 'connected' })}${field('action', 'What happens next', { type: 'select', options: custom_actions.map((a) => [a, ACTIONS[a]]), value: d.action || 'log_only' })}
      ${field('deal_stage', 'Deal stage (for "create deal")', { type: 'select', options: ['new', 'contacted', 'qualified', 'demo', 'proposal', 'negotiation'].map((k) => [k, stageName(k)]), value: d.deal_stage, empty: '—' })}`}
    ${!d.builtin || d.action === 'retry_later' ? html`${field('retry_minutes', 'Retry after (minutes)', { type: 'number', min: 1, value: d.retry_minutes })}${field('max_tries', 'Maximum tries', { type: 'number', min: 1, value: d.max_tries })}` : ''}
    ${d.code === 'answering_machine' ? field('next_day_at', 'Retry next working day at', { type: 'time', value: d.next_day_at }) : ''}
    </div>
    ${d.builtin ? '' : field('counts_attempt', 'Counts as an attempt', { type: 'checkbox', value: d.counts_attempt })}
    ${field('notes_required', 'Notes required', { type: 'checkbox', value: d.notes_required })}${field('show_on_dialer', 'Show on the dialer', { type: 'checkbox', value: d.id ? d.show_on_dialer : true })}
    ${d.id ? field('active', 'Turned on', { type: 'checkbox', value: d.active }) : ''}`;
  const reload = async () => { await refreshMe(); dispositions(el); };
  $('#add', el).onclick = async () => { if (await modal({ title: 'Add disposition', body: form(), onSubmit: (x) => POST('/api/dispositions', x) })) reload(); };
  on(el, 'click', '[data-edit]', async (e, b) => { const d = rows.find((x) => String(x.id) === b.dataset.edit); if (await modal({ title: 'Edit ' + d.name, body: form(d), onSubmit: (x) => PATCH('/api/dispositions/' + d.id, x) })) reload(); });
  const move = async (i, j) => { const ids = rows.map((r) => r.id); [ids[i], ids[j]] = [ids[j], ids[i]]; await POST('/api/dispositions/order', { ids }); reload(); };
  on(el, 'click', '[data-up]', (e, b) => move(+b.dataset.up, +b.dataset.up - 1));
  on(el, 'click', '[data-down]', (e, b) => move(+b.dataset.down, +b.dataset.down + 1));
}

async function lists(el) {
  const { settings: s } = await GET('/api/settings');
  const box = (k, label) => field(k, label, { type: 'textarea', rows: 8, value: s[k].join('\n'), help: 'One per line.' });
  mount(el, html`<form id="l" class="card"><div class="grid g3">${box('lead_sources', 'Lead sources')}${box('lost_reasons', 'Lost reasons')}${box('not_interested_reasons', '"Not interested" reasons')}${box('industries', 'Industries / company types')}${box('target_industries', 'Target industries (boost lead score)')}</div><button class="btn primary" style="margin-top:12px">Save lists</button></form>`);
  $('#l', el).onsubmit = async (e) => {
    e.preventDefault();
    const b = {};
    for (const k of ['lead_sources', 'lost_reasons', 'not_interested_reasons', 'industries', 'target_industries']) b[k] = e.target[k].value.split('\n').map((x) => x.trim()).filter(Boolean);
    try { await PUT('/api/settings', b); await refreshMe(); toast('Lists saved.'); } catch (ex) { showError(ex); }
  };
}

const ROLES = [['owner', 'Owner'], ['manager', 'Sales Manager'], ['agent', 'Sales Agent'], ['admin', 'Admin'], ['viewer', 'Viewer'], ['partner', 'Partner / Reseller']];

async function usersTab(el) {
  const rows = await GET('/api/users');
  mount(el, html`<div class="card flush"><div class="card-head" style="padding:14px 16px 0"><h2>Users</h2><div class="actions"><button class="btn primary sm" id="add">+ Add user</button></div></div>
    <div class="table-wrap"><table><thead><tr><th>Name</th><th>Role</th><th class="num">Leads</th><th class="num">Open deals</th><th>Discount limit</th><th>2FA</th><th>Last sign-in</th><th></th></tr></thead>
    <tbody>${rows.map((u) => html`<tr style="${u.active ? '' : 'opacity:.55'}"><td><b>${u.name}</b><span class="sub">${u.email}${u.mobile ? ' · ' + phone(u.mobile) : ''}</span></td><td>${u.role_name}${u.active ? '' : html` <span class="badge bad">Disabled</span>`}</td>
      <td class="num">${u.leads}</td><td class="num">${u.open_deals}</td><td>${u.discount_limit != null ? u.discount_limit + '%' : html`<small>role default</small>`}</td><td>${u.totp_enabled ? html`<span class="badge ok">On</span>` : html`<span class="badge">Off</span>`}</td><td>${u.last_login_at ? rel(u.last_login_at) : 'never'}</td>
      <td><div class="row"><button class="btn sm" data-edit="${u.id}">Edit</button>${u.id === state.me.user.id ? '' : u.active ? html`<button class="btn sm" data-disable="${u.id}">Disable</button>` : html`<button class="btn sm" data-enable="${u.id}">Enable</button>`}<button class="btn sm" data-reset="${u.id}">Reset password</button>${u.totp_enabled ? html`<button class="btn sm" data-reset2fa="${u.id}">Reset 2FA</button>` : ''}</div></td></tr>`)}</tbody></table></div></div>`);
  const reload = () => { resetCache(); usersTab(el); };
  const showPw = (pw, who) => modal({ title: 'Temporary password', cancel: '', submit: 'Done', body: html`<p>Give this to ${who} privately. They must change it at first sign-in.</p><p class="big-number mono">${pw}</p>` });
  $('#add', el).onclick = async () => {
    const r = await modal({ title: 'Add user', body: html`<div class="grid g2">${field('name', 'Name', { required: true })}${field('email', 'Email', { type: 'email', required: true })}${field('role', 'Role', { type: 'select', options: ROLES, value: 'agent' })}${field('mobile', 'Mobile', { type: 'tel' })}${field('discount_limit', 'Discount limit % (blank = role default)', { type: 'number', step: 'any' })}</div>`, onSubmit: (d) => POST('/api/users', d) });
    if (r) { await showPw(r.temporary_password, 'the new user'); reload(); }
  };
  on(el, 'click', '[data-edit]', async (e, b) => {
    const u = rows.find((x) => String(x.id) === b.dataset.edit);
    if (await modal({ title: 'Edit ' + u.name, body: html`<div class="grid g2">${field('name', 'Name', { value: u.name })}${field('role', 'Role', { type: 'select', options: ROLES, value: u.role })}${field('mobile', 'Mobile', { type: 'tel', value: u.mobile })}${field('discount_limit', 'Discount limit % (blank = role default)', { type: 'number', step: 'any', value: u.discount_limit })}</div>`, onSubmit: (d) => PATCH('/api/users/' + u.id, d) })) reload();
  });
  on(el, 'click', '[data-disable]', async (e, b) => {
    const u = rows.find((x) => String(x.id) === b.dataset.disable);
    const others = rows.filter((x) => x.active && x.id !== u.id && ['owner', 'manager', 'agent'].includes(x.role));
    const r = await modal({ title: 'Disable ' + u.name, danger: true, submit: 'Disable and reassign', body: html`<p>${u.name} will be signed out and cannot sign in again. Their ${u.leads} leads, ${u.open_deals} open deals, open tasks, and call lists move to:</p>${field('reassign_to', 'Give everything to', { type: 'select', options: others.map((x) => [x.id, x.name]), required: true, value: state.me.user.id })}`, onSubmit: (d) => POST(`/api/users/${u.id}/disable`, d) });
    if (r) { toast(`Disabled. ${r.leads} leads, ${r.deals} deals, ${r.tasks} tasks reassigned.`); reload(); }
  });
  on(el, 'click', '[data-enable]', async (e, b) => { await POST(`/api/users/${b.dataset.enable}/enable`).catch(showError); reload(); });
  on(el, 'click', '[data-reset]', async (e, b) => { if (!(await confirmBox('Reset password', 'Create a new temporary password? The user is signed out everywhere.'))) return; const r = await POST(`/api/users/${b.dataset.reset}/reset-password`).catch(showError); if (r) showPw(r.temporary_password, 'the user'); });
  on(el, 'click', '[data-reset2fa]', async (e, b) => { if (await confirmBox('Reset two-factor login', 'The user will set up their authenticator again at next sign-in.')) { await POST(`/api/users/${b.dataset.reset2fa}/reset-2fa`).catch(showError); reload(); } });
}

async function dnc(el) {
  const rows = await GET('/api/dnc');
  mount(el, html`<div class="card flush"><div class="card-head" style="padding:14px 16px 0"><h2>Do-Not-Call list</h2><span class="muted">${rows.length} numbers</span><div class="actions"><button class="btn sm primary" id="add">Add number</button></div></div>
    <p class="muted" style="padding:0 16px">The dialer and SMS skip these numbers permanently. Only the Owner can remove one, and removals are logged.</p>
    ${rows.length ? html`<div class="table-wrap"><table><thead><tr><th>Number</th><th>Reason</th><th>Added by</th><th>When</th><th></th></tr></thead><tbody>${rows.map((d) => html`<tr><td>${phone(d.number)}</td><td>${d.reason || ''}</td><td>${d.added_by || ''}</td><td>${dateTime(d.created_at)}</td><td><button class="btn sm" data-del="${d.id}">Remove</button></td></tr>`)}</tbody></table></div>` : empty('No numbers yet.')}</div>`);
  $('#add', el).onclick = async () => { if (await modal({ title: 'Add to Do-Not-Call', body: html`${field('number', 'Number', { type: 'tel', required: true })}${field('reason', 'Reason')}`, onSubmit: (d) => POST('/api/dnc', d) })) dnc(el); };
  on(el, 'click', '[data-del]', async (e, b) => { if (await confirmBox('Remove from Do-Not-Call', 'Only do this if the person asked to be contacted again. This is logged.', 'Remove', true)) { await DEL('/api/dnc/' + b.dataset.del).catch(showError); dnc(el); } });
}

async function security(el) {
  const rows = await GET('/api/login-history');
  mount(el, html`<div class="card flush"><div class="card-head" style="padding:14px 16px 0"><h2>Login history</h2></div><div class="table-wrap"><table><thead><tr><th>When</th><th>User</th><th>Result</th><th>IP</th><th>Device</th></tr></thead>
    <tbody>${rows.map((r) => html`<tr><td>${dateTime(r.at)}</td><td>${r.user_name || r.email}</td><td>${r.success ? html`<span class="badge ok">${r.reason === '2fa_ok' ? '2FA passed' : 'Signed in'}</span>` : html`<span class="badge bad">${r.reason}</span>`}</td><td><small>${r.ip}</small></td><td><small>${(r.user_agent || '').slice(0, 80)}</small></td></tr>`)}</tbody></table></div></div>`);
}

async function audit(el) {
  const q = Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || ''));
  const data = await GET('/api/audit' + qs({ limit: 100, ...q }));
  mount(el, html`<form class="filters" id="f"><select name="entity"><option value="">Everything</option>${['deal', 'lead', 'product', 'user', 'settings', 'disposition', 'export', 'dnc', 'sale', 'campaign', 'company'].map((x) => html`<option ${q.entity === x ? raw('selected') : ''}>${x}</option>`)}</select></form>
    <div class="card flush"><div class="table-wrap"><table><thead><tr><th>When</th><th>User</th><th>Record</th><th>Action</th><th>Field</th><th>Old</th><th>New</th></tr></thead>
    <tbody>${data.items.map((a) => html`<tr><td>${dateTime(a.at)}</td><td>${a.user_name || 'System'}</td><td>${a.entity === 'deal' && a.entity_id ? html`<a href="#/deals/${a.entity_id}">deal #${a.entity_id}</a>` : a.entity === 'lead' && a.entity_id ? html`<a href="#/leads/${a.entity_id}">lead #${a.entity_id}</a>` : `${a.entity}${a.entity_id ? ' #' + a.entity_id : ''}`}</td><td>${a.action}</td><td>${a.field || ''}</td><td><small>${(a.old_value || '').slice(0, 120)}</small></td><td><small>${(a.new_value || '').slice(0, 120)}</small></td></tr>`)}</tbody></table></div>${pager(data.total, data.page, data.limit)}</div>`);
  $('#f', el).onchange = (e) => setQuery({ entity: e.target.value, page: '' });
  on(el, 'click', '[data-page]', (e, b) => setQuery({ page: b.dataset.page }));
}

async function archived(el) {
  const data = await GET('/api/archived');
  const names = { lead: 'Leads', deal: 'Deals', company: 'Companies', contact: 'Contacts', product: 'Products', campaign: 'Campaigns', script: 'Scripts', call_list: 'Call lists', sale: 'Sales', activity: 'Activities' };
  const any = Object.values(data).some((r) => r.length);
  mount(el, html`<p class="muted">"Delete" only archives. Restore a record, or purge it for good (only archived records can be purged; purges are logged).</p>
    ${any ? Object.entries(data).filter(([, r]) => r.length).map(([k, r]) => html`<section class="card flush" style="margin-bottom:12px"><div class="card-head" style="padding:14px 16px 0"><h2>${names[k]}</h2></div><div class="table-wrap"><table><tbody>${r.map((x) => html`<tr><td>${x.label}</td><td><small>archived ${dateTime(x.archived_at)} by ${x.archived_by || ''}</small></td><td><div class="row"><button class="btn sm" data-restore="${k}/${x.id}">Restore</button><button class="btn sm" data-purge="${k}/${x.id}">Purge</button></div></td></tr>`)}</tbody></table></div></section>`) : empty('Nothing archived.')}`);
  on(el, 'click', '[data-restore]', async (e, b) => { await POST('/api/restore/' + b.dataset.restore).catch(showError); toast('Restored.'); archived(el); });
  on(el, 'click', '[data-purge]', async (e, b) => { if (await confirmBox('Purge permanently', 'This removes the record for good. It cannot be undone.', 'Purge', true)) { await DEL('/api/purge/' + b.dataset.purge).catch(showError); archived(el); } });
}

async function integrations(el) {
  const [rows, { tenant }] = await Promise.all([GET('/api/outbox'), GET('/api/settings')]);
  const formUrl = `${location.origin}/f/${tenant.slug}`;
  mount(el, html`
    <section class="card"><h2>Web form and QR codes</h2><p>Public lead form (with consent checkbox and privacy notice link):</p><p><a href="${formUrl}" target="_blank" rel="noopener"><code>${formUrl}</code></a></p>
      <p class="muted">Add <code>?product=ID&source=Event&campaign=ID</code> to tag leads. Turn any of these links into a QR code for events and school visits.</p>
      <p>Embed on a website:</p><p><code>&lt;iframe src="${formUrl}" style="width:100%;height:760px;border:0"&gt;&lt;/iframe&gt;</code></p></section>
    <section class="card flush"><div class="card-head" style="padding:14px 16px 0"><h2>Integration queue</h2></div>
      <p class="muted" style="padding:0 16px">Won deals queue onboarding for TaskIQ and invoices for Accruvia/Finara; SMS waits for the gateway. If a system is down or not connected yet, Sellora keeps the message and retries — the sale is never blocked.</p>
      ${rows.length ? html`<div class="table-wrap"><table><thead><tr><th>When</th><th>To</th><th>Event</th><th>Status</th><th>Tries</th><th>Note</th><th></th></tr></thead><tbody>${rows.map((r) => html`<tr><td>${dateTime(r.created_at)}</td><td>${r.target}</td><td>${r.event}</td><td><span class="badge ${r.status === 'sent' ? 'ok' : r.status === 'failed' ? 'bad' : 'warn'}">${r.status}</span></td><td>${r.attempts}</td><td><small>${r.last_error || ''}</small></td><td>${r.status !== 'sent' ? html`<button class="btn sm" data-retry="${r.id}">Retry</button>` : ''}</td></tr>`)}</tbody></table></div>` : empty('Nothing queued yet.')}</section>`);
  on(el, 'click', '[data-retry]', async (e, b) => { await POST(`/api/outbox/${b.dataset.retry}/retry`).catch(showError); toast('Queued for retry.'); });
}

async function exportTab(el) {
  mount(el, html`<section class="card"><h2>Export data</h2><p class="muted">Owner only. Every export is written to the audit log with the number of rows.</p>
    <div class="row">${['leads', 'deals', 'calls', 'sales', 'companies', 'contacts', 'products'].map((k) => html`<button class="btn" data-exp="${k}">${k[0].toUpperCase() + k.slice(1)} (CSV)</button>`)}</div></section>`);
  on(el, 'click', '[data-exp]', (e, b) => download('/api/export/' + b.dataset.exp));
}

// ---------------- Profile & two-factor login ----------------
export async function twoFactorSetup(el, done) {
  const r = await POST('/api/auth/2fa/setup');
  mount(el, html`<ol style="padding-left:18px"><li>Open Google Authenticator, Microsoft Authenticator, or Authy on your phone.</li><li>Add an account using <b>"Enter a setup key"</b> and type this key (time-based):<p class="mono" style="font-size:16px;margin:8px 0">${r.secret.match(/.{1,4}/g).join(' ')}</p><small>Or open this link on the phone: <a href="${r.uri}">${'otpauth link'}</a></small></li><li>Enter the 6-digit code it shows.</li></ol>
    <form id="tfaForm" class="grid">${field('code', 'Code', { required: true, inputmode: 'numeric', autocomplete: 'one-time-code' })}<p class="form-error" hidden></p><button class="btn primary">Turn on two-factor login</button></form>`);
  $('#tfaForm', el).onsubmit = async (e) => {
    e.preventDefault();
    try { await POST('/api/auth/2fa/enable', { code: e.target.code.value }); toast('Two-factor login is on.'); done?.(); }
    catch (ex) { const er = $('.form-error', e.target); er.textContent = ex.message; er.hidden = false; }
  };
}

export async function profile(el) {
  const u = state.me.user;
  mount(el, html`<div class="page-head"><h1>Your account</h1></div>
    <div class="grid g2">
      <section class="card"><h2>Change password</h2><form id="pw" class="grid">${field('current', 'Current password', { type: 'password', required: true })}${field('password', 'New password', { type: 'password', required: true, help: 'At least 10 characters with letters and numbers. Other devices are signed out.' })}<button class="btn primary">Change password</button></form></section>
      <section class="card"><h2>Two-factor login</h2><div id="tfa">${u.totp_enabled ? html`<p><span class="badge ok">On</span> You sign in with a code from your authenticator app.</p>${['owner', 'admin'].includes(u.role) && state.me.env === 'live' ? html`<p class="muted">Required for your role.</p>` : html`<button class="btn" id="off">Turn off</button>`}` : html`<p>Add a 6-digit code from your phone to every sign-in.${['owner', 'admin'].includes(u.role) ? ' Required for Owner and Admin on the live system.' : ''}</p><button class="btn primary" id="on">Set up</button>`}</div></section>
    </div>`);
  $('#pw', el).onsubmit = async (e) => { e.preventDefault(); try { await POST('/api/auth/password', { current: e.target.current.value, password: e.target.password.value }); toast('Password changed.'); e.target.reset(); } catch (ex) { showError(ex); } };
  $('#on', el)?.addEventListener('click', () => twoFactorSetup($('#tfa', el), async () => { await refreshMe(); profile(el); }));
  $('#off', el)?.addEventListener('click', async () => {
    if (await modal({ title: 'Turn off two-factor login', body: field('password', 'Your password', { type: 'password', required: true }), submit: 'Turn off', danger: true, onSubmit: (d) => POST('/api/auth/2fa/disable', d) })) { await refreshMe(); profile(el); }
  });
}

void can;
