import { html, raw, mount, on, GET, PATCH, peso, pesoShort, num, dateTime, time, date, dur, rel, can, isPast, stageName, empty, showError, ACT_TYPES, phone, state } from '../lib.js';
import { icon, ring, greeting } from '../fx.js';

const kpi = (ic, label, value, note = '', cls = '') => html`<div class="kpi ${cls}"><span class="kpi-ic">${raw(icon(ic))}</span><div class="label">${label}</div><div class="value">${value}</div>${note}</div>`;
const firstName = () => String(state.me?.user.name || '').split(' ')[0];
const today = () => new Date().toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', weekday: 'long', month: 'long', day: 'numeric' });
// Decorative rising bars for the banners (echo of the logo).
const bannerArt = () => raw(`<svg class="banner-art" viewBox="0 0 160 90" aria-hidden="true">${[[8, 60], [40, 44], [72, 50], [104, 28], [136, 14]].map(([x, y], i) => `<rect class="hb" style="--d:${i}" x="${x}" y="${y}" width="18" height="${86 - y}" rx="4"/>`).join('')}</svg>`);

const actIcon = { call: 'phone', meeting: 'user', demo: 'zap', site_visit: 'building', message: 'inbox', note: 'file', task: 'check' };

function taskItem(a, overdue = false) {
  const link = a.deal_id ? `#/deals/${a.deal_id}` : a.lead_id ? `#/leads/${a.lead_id}` : null;
  return html`<li>
    <input type="checkbox" aria-label="Mark done" data-done="${a.id}">
    <span class="icon" aria-hidden="true">${raw(icon(actIcon[a.type] || 'info'))}</span>
    <div class="grow"><div>${link ? html`<a href="${link}">${a.subject || ACT_TYPES[a.type]}</a>` : a.subject || ACT_TYPES[a.type]}</div>
      <small>${a.deal_title || a.lead_name || ''}${a.lead_mobile ? ' · ' + phone(a.lead_mobile) : ''}</small></div>
    ${a.type === 'call' && a.lead_id && can('dialer.use') ? html`<a class="btn sm" href="#/dial/lead/${a.lead_id}">Call</a>` : ''}
    <span class="when ${overdue ? 'overdue' : ''}">${overdue ? dateTime(a.due_at) : time(a.due_at)}</span></li>`;
}

export async function myDay(el) {
  const d = await GET('/api/my-day');
  const s = d.stats || {};
  mount(el, html`
    <section class="hero">
      <div class="hero-text">
        <span class="hero-date">${raw(icon('calendar'))} ${today()}</span>
        <h1>${greeting()}, ${firstName()}!</h1>
        <p>${d.overdue.length ? html`You have <b>${d.overdue.length} overdue</b> and <b>${d.today.length}</b> due today. Let's clear them.` : d.today.length ? html`You have <b>${d.today.length}</b> follow-ups today. You've got this.` : 'Your list is clear. A great day to find new leads.'}</p>
        <div class="hero-actions">
          ${can('dialer.use') ? html`<a class="btn gold" href="#/dial/queue">${raw(icon('phone'))} Start calling my queue</a>` : ''}
          ${can('leads.write') ? html`<a class="btn glass" href="#/leads">${raw(icon('target'))} My leads</a>` : ''}
          ${can('deals.view') ? html`<a class="btn glass" href="#/pipeline">${raw(icon('columns'))} Pipeline</a>` : ''}
        </div>
      </div>
      ${bannerArt()}
    </section>
    <div class="kpis">
      ${kpi('phone', 'Calls today', num(s.calls), html`<div class="note">${num(s.connected || 0)} connected</div>`)}
      ${kpi('clock', 'Talk time', dur(s.talk_sec))}
      ${kpi('star', 'Interested today', num(s.interested || 0))}
      ${kpi('alert', 'Overdue', d.overdue.length, html`<div class="note">follow-ups past due</div>`, d.overdue.length ? 'warn-tile' : '')}
    </div>
    <div class="cols">
      <div class="stack">
        ${d.overdue.length ? html`<section class="card overdue-card"><h2 class="red">${raw(icon('alert'))} Overdue</h2><ul class="list timeline">${d.overdue.map((a) => taskItem(a, true))}</ul></section>` : ''}
        <section class="card"><h2>Due today</h2>${d.today.length ? html`<ul class="list timeline">${d.today.map((a) => taskItem(a))}</ul>` : empty('Nothing else due today. Nice work!', '', 'check')}</section>
        <section class="card"><h2>Deals needing a next step</h2>
          ${d.deals.length ? html`<ul class="list">${d.deals.map((x) => html`<li><div class="grow"><a href="#/deals/${x.id}">${x.title}</a><small> · ${stageName(x.stage)}</small><div><small>Next: ${x.next_step}</small></div></div><span class="when ${isPast(x.next_step_due) ? 'overdue' : ''}">${dateTime(x.next_step_due)}</span></li>`)}</ul>` : empty('All your deals have a future next step.')}
        </section>
      </div>
      <div class="stack">
        ${d.lists.length ? html`<section class="card"><h2>My call lists</h2><ul class="list">${d.lists.map((l) => html`<li><div class="grow"><a href="#/call-lists/${l.id}">${l.name}</a><small> · ${l.remaining} to call</small></div><a class="btn sm primary" href="#/dial/list/${l.id}?mode=power">Dial</a></li>`)}</ul></section>` : ''}
        <section class="card"><h2>Coming up (7 days)</h2>${d.upcoming.length ? html`<ul class="list timeline">${d.upcoming.map((a) => html`<li><span class="icon">${raw(icon(actIcon[a.type] || 'info'))}</span><div class="grow">${a.subject || ACT_TYPES[a.type]}<small> ${a.deal_title || a.lead_name || ''}</small></div><span class="when">${dateTime(a.due_at)}</span></li>`)}</ul>` : empty('Nothing scheduled.')}</section>
      </div>
    </div>`);
  on(el, 'change', '[data-done]', async (e, t) => {
    try { await PATCH(`/api/activities/${t.dataset.done}`, { done: t.checked }); t.closest('li').classList.toggle('done-row', t.checked); } catch (ex) { showError(ex); }
  });
}

// Single-series horizontal bars in one hue; values are always printed in text ink.
function bars(rows, { label, value, light, fmt = peso, tip }) {
  // Scale to the larger series so neither bar runs past the end of its track.
  const max = Math.max(...rows.map((r) => Math.max(value(r), light ? light(r) : 0)), 1);
  return html`<div class="bars">${rows.map((r) => html`<div class="bar-row" data-tip="${tip ? tip(r) : ''}">
    <span>${label(r)}</span>
    <span class="track">${light ? html`<span class="fill light" style="width:${(100 * light(r)) / max}%"></span>` : ''}<span class="fill" style="width:${(100 * value(r)) / max}%;${light ? 'height:6px;top:4px' : ''}"></span></span>
    <span class="v">${fmt(value(r))}</span></div>`)}</div>`;
}

function target(v, t) {
  if (!t) return html`<div class="note">No target set${can('*') ? html` · <a href="#/settings/general">Set one</a>` : ''}</div>`;
  const p = Math.round((100 * v) / t);
  return html`<div class="note">${p}% of ${pesoShort(t)} target</div><div class="meter" role="img" aria-label="${p}% of target"><span style="width:${Math.min(p, 100)}%"></span></div>`;
}

export async function dashboard(el) {
  const d = await GET('/api/dashboard');
  const red = [
    ...d.overdue_deals.map((x) => ({ link: `#/deals/${x.id}`, text: x.title, sub: `Next step overdue: ${x.next_step}`, who: x.owner_name, when: x.next_step_due })),
    ...d.stuck.map((x) => ({ link: `#/deals/${x.id}`, text: x.title, sub: `Stuck ${x.days} days in ${stageName(x.stage)}`, who: x.owner_name })),
    ...d.overdue_tasks.map((x) => ({ link: x.deal_id ? `#/deals/${x.deal_id}` : x.lead_id ? `#/leads/${x.lead_id}` : '#/calls', text: x.subject || x.type, sub: x.late_callback ? 'Callback more than 1 hour late' : 'Follow-up overdue', who: x.owner_name, when: x.due_at })),
  ];
  mount(el, html`
    <section class="hero">
      <div class="hero-text">
        <span class="hero-date">${raw(icon('calendar'))} ${today()}</span>
        <h1>${greeting()}, ${firstName()}!</h1>
        <div class="hero-figure"><span class="hero-label">Sold this month</span><b data-countup>${peso(d.month.sales)}</b></div>
        <p><b>${d.month.deals}</b> deal${d.month.deals === 1 ? '' : 's'} won so far · Forecast <b>${peso(d.forecast_total)}</b> in the open pipeline · <b>${red.length}</b> item${red.length === 1 ? '' : 's'} need attention.</p>
        <div class="hero-actions"><a class="btn gold" href="#/pipeline">${raw(icon('columns'))} Open pipeline</a><a class="btn glass" href="#/calls">${raw(icon('clock'))} Call logs</a>${can('sales.create') ? html`<a class="btn glass" href="#/sales/new">${raw(icon('cash'))} Record a sale</a>` : ''}</div>
      </div>
      <div class="hero-ring">${d.month.target ? raw(ring((100 * d.month.sales) / d.month.target, { size: 150, stroke: 12, label: 'of monthly target', sub: 'of ' + pesoShort(d.month.target) + ' target' })) : html`<div class="ring-empty">${raw(icon('target'))}<span>No monthly target yet</span>${can('*') ? html`<a href="#/settings/general">Set a target</a>` : ''}</div>`}</div>
    </section>
    <div class="kpis">
      ${kpi('trend', 'Sales this year', peso(d.year.sales), target(d.year.sales, d.year.target))}
      ${kpi('calendar', 'Closing this month', peso(d.closing_this_month.w), html`<div class="note">weighted · ${d.closing_this_month.n} deals worth ${pesoShort(d.closing_this_month.v)}</div>`)}
      ${kpi('arrow', 'Closing next month', peso(d.closing_next_month.w), html`<div class="note">weighted · ${d.closing_next_month.n} deals worth ${pesoShort(d.closing_next_month.v)}</div>`)}
      ${kpi('alert', 'Needs attention', red.length, html`<div class="note">overdue or stuck</div>`, red.length ? 'warn-tile' : '')}
    </div>
    <div class="cols">
      <div class="stack">
        <section class="card"><div class="card-head"><h2>What is stuck or overdue</h2></div>
          ${red.length ? html`<ul class="list">${red.slice(0, 25).map((r) => html`<li><div class="grow"><a href="${r.link}" class="red">${r.text}</a><small> · ${r.sub}</small></div><small>${r.who || ''}</small>${r.when ? html`<span class="when overdue">${rel(r.when)}</span>` : ''}</li>`)}</ul>` : empty('Nothing is stuck or overdue. 🎉', '', 'check')}
        </section>
        <section class="card"><div class="card-head"><h2>Pipeline by stage</h2><div class="actions"><small>Total ${peso(d.pipeline_total)} · Forecast ${peso(d.forecast_total)}</small></div></div>
          <div class="legend"><span><i style="background:var(--bar-2)"></i>Value</span><span><i style="background:var(--bar)"></i>Weighted (value × probability)</span></div>
          ${bars(d.pipeline, { label: (r) => html`${r.name} <small>(${r.count})</small>`, value: (r) => r.weighted, light: (r) => r.value, fmt: pesoShort, tip: (r) => `${r.name}: ${r.count} deals · value ${peso(r.value)} · weighted ${peso(r.weighted)}` })}
        </section>
        <section class="card flush"><div class="card-head" style="padding:14px 16px 0"><h2>Agent leaderboard (this month)</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Agent</th><th class="num">Activities</th><th class="num">Deals won</th><th class="num">Revenue</th><th class="num">Win rate</th></tr></thead>
          <tbody>${d.leaderboard.map((r) => html`<tr><td>${r.name}</td><td class="num">${num(r.activities)}</td><td class="num">${r.won}</td><td class="num">${peso(r.revenue)}</td><td class="num">${r.win_rate == null ? '—' : r.win_rate + '%'}</td></tr>`)}</tbody></table></div>
        </section>
        <section class="card flush"><div class="card-head" style="padding:14px 16px 0"><h2>Calls today</h2></div>
          ${d.calls_today.length ? html`<div class="table-wrap"><table><thead><tr><th>Agent</th><th class="num">Calls</th><th class="num">Calls/hour</th><th class="num">Connect rate</th><th class="num">Talk time</th><th class="num">Interested</th><th class="num">Deals created</th></tr></thead>
          <tbody>${d.calls_today.map((r) => html`<tr><td>${r.agent_name}</td><td class="num">${r.calls}</td><td class="num">${r.calls_per_hour}</td><td class="num">${r.connect_rate}%</td><td class="num">${dur(r.talk_sec)}</td><td class="num">${r.interested}</td><td class="num">${r.deals_created}</td></tr>`)}</tbody></table></div>` : empty('No calls yet today.')}
        </section>
      </div>
      <div class="stack">
        <section class="card"><h2>Waiting for your approval</h2>
          ${d.approvals.length || d.payment_checks.length ? html`<ul class="list">
            ${d.approvals.map((a) => html`<li><div class="grow"><a href="#/deals/${a.id}">${a.title}</a><small> · ${a.max_discount}% discount · ${a.owner_name}</small></div><span class="badge warn">Discount</span></li>`)}
            ${d.payment_checks.map((s) => html`<li><div class="grow"><a href="#/sales?verified=0">${s.company_name}</a><small> · ${peso(s.total)} · ${s.salesperson_name}</small></div><span class="badge warn">Payment check</span></li>`)}
          </ul>` : empty('Nothing waiting.')}
        </section>
        <section class="card flush"><div class="card-head" style="padding:14px 16px 0"><h2>Leads by source (this month)</h2></div>
          ${d.sources.length ? html`<div class="table-wrap"><table><thead><tr><th>Source</th><th class="num">Leads</th><th class="num">Converted</th><th class="num">Rate</th></tr></thead>
          <tbody>${d.sources.map((s) => html`<tr><td>${s.source}</td><td class="num">${s.leads}</td><td class="num">${s.converted}</td><td class="num">${s.rate}%</td></tr>`)}</tbody></table></div>` : empty('No new leads this month yet.')}
        </section>
        <section class="card"><h2>Sold per developer team (this year)</h2>
          ${d.teams.length ? bars(d.teams, { label: (r) => r.team, value: (r) => r.revenue, fmt: pesoShort, tip: (r) => `${r.team}: ${num(r.units)} units · ${peso(r.revenue)}` }) : empty('No won deals this year yet.')}
          ${d.teams.length ? html`<table style="margin-top:10px"><thead><tr><th>Team</th><th class="num">Units</th></tr></thead><tbody>${d.teams.map((t) => html`<tr><td>${t.team}</td><td class="num">${num(t.units)}</td></tr>`)}</tbody></table>` : ''}
          <small>Yearly tier targets with "On pace / Behind" arrive with Targets (Phase 2).</small>
        </section>
      </div>
    </div>`);
}

