import { state, html, raw, mount, $, $$, on, GET, POST, PATCH, qs, can, isOwner, modal, field, toast, showError, products, users, campaigns, phone, dateTime, time, date, rel, dur, num, statusBadge, scoreBadge, dispoName, empty, pager, setQuery, fromLocalInput, toLocalInput, isMobile, download, LEAD_STATUS, todayStr, isPast, celebrate } from '../lib.js';
import { icon } from '../fx.js';

const S = () => state.me.settings;

function progressBar(p) {
  const t = p.total || 1;
  return html`<div class="progress" role="img" aria-label="${p.total - p.remaining} of ${p.total} done"><span style="width:${(100 * (p.total - p.remaining)) / t}%"></span></div>
    <small>${num(p.called)} called · ${num(p.remaining)} remaining · ${num(p.connected)} connected · ${num(p.interested)} interested</small>`;
}

async function listForm(v = {}) {
  const [team, prods, scripts, camps] = await Promise.all([users(), products(), GET('/api/scripts'), campaigns()]);
  const agents = team.filter((u) => ['agent', 'manager', 'owner'].includes(u.role));
  const chosen = new Set((v.agents || []).map((a) => a.id));
  return html`${field('name', 'Name', { required: true, value: v.name })}
    <div class="grid g2">
      ${field('product_id', 'Product to offer', { type: 'select', options: prods.map((p) => [p.id, p.name]), value: v.product_id, empty: 'Any' })}
      ${field('script_id', 'Call script', { type: 'select', options: scripts.map((s) => [s.id, s.name]), value: v.script_id, empty: 'Default' })}
    </div>
    <div class="field"><label>Agents who will call this list</label><div class="row">${agents.map((u) => html`<label class="check"><input type="checkbox" name="agent_ids" value="${u.id}" data-multi="1" ${chosen.has(u.id) ? raw('checked') : ''}> ${u.name}</label>`)}</div></div>
    ${v.id ? '' : html`<fieldset style="border:1px solid var(--line);border-radius:8px;padding:10px"><legend>Which leads? (only callable leads are added)</legend><div class="grid g3">
      ${field('f_source', 'Source', { type: 'select', options: S().lead_sources, empty: 'Any' })}
      ${field('f_industry', 'Industry', { type: 'select', options: S().industries, empty: 'Any' })}
      ${field('f_city', 'City / province contains')}
      ${field('f_product_id', 'Interested in', { type: 'select', options: prods.map((p) => [p.id, p.name]), empty: 'Any' })}
      ${field('f_status', 'Status', { type: 'select', options: [['new', 'New'], ['working', 'Working'], ['new,working,retry', 'New, working, or retry']], empty: 'Any open' })}
      ${field('f_temp', 'Score', { type: 'select', options: [['hot', 'Hot'], ['warm', 'Warm'], ['cold', 'Cold']], empty: 'Any' })}
      ${camps.length ? field('f_campaign_id', 'Ad campaign', { type: 'select', options: camps.map((c) => [c.id, c.name]), empty: 'Any' }) : ''}
      ${field('f_owner', 'Owner', { type: 'select', options: [['none', 'Unassigned only'], ...team.map((u) => [u.id, u.name])], empty: 'Anyone' })}
    </div></fieldset>`}`;
}

export async function lists(el) {
  const data = await GET('/api/call-lists');
  mount(el, html`
    <div class="page-head"><h1>Call lists</h1>
      <div class="actions"><a class="btn" href="#/dial/queue">Dial my queue</a>${can('calllists.manage') ? html`<button class="btn primary" id="new">New call list</button>` : ''}${can('finder.use') ? html`<a class="btn" href="#/finder">From lead finder</a>` : ''}</div></div>
    ${data.length ? html`<div class="grid g2">${data.map((l) => html`<section class="card">
      <div class="card-head"><h2><a href="#/call-lists/${l.id}">${l.name}</a></h2><span class="badge ${l.status === 'active' ? 'ok' : ''}">${l.status}</span></div>
      ${progressBar(l.progress)}
      <p class="muted" style="margin-top:8px">${l.product_name ? l.product_name + ' · ' : ''}${l.agents.map((a) => a.name).join(', ') || 'No agents assigned'}</p>
      ${can('dialer.use') && l.status === 'active' ? html`<div class="row"><a class="btn primary" href="#/dial/list/${l.id}?mode=power">Power dial</a><a class="btn" href="#/dial/list/${l.id}?mode=preview">Preview dial</a></div>` : ''}
    </section>`)}</div>` : empty('No call lists yet.', can('calllists.manage') ? html`<p>Build one from your leads or from the Rebphil lead finder.</p>` : '')}`);
  $('#new', el)?.addEventListener('click', async () => {
    const r = await modal({
      title: 'New call list', wide: true, body: await listForm(), submit: 'Create',
      onSubmit: (d) => {
        const filters = {};
        for (const [k, v] of Object.entries(d)) if (k.startsWith('f_') && v) filters[k.slice(2)] = v;
        return POST('/api/call-lists', { name: d.name, product_id: d.product_id, script_id: d.script_id, agent_ids: d.agent_ids, filters });
      },
    });
    if (r) { toast(`Call list created with ${r.added} leads.`); location.hash = '#/call-lists/' + r.id; }
  });
}

export async function listDetail(el, { id }) {
  const d = await GET('/api/call-lists/' + id);
  const manage = can('calllists.manage');
  mount(el, html`
    <div class="page-head"><h1>${d.list.name}</h1><span class="badge ${d.list.status === 'active' ? 'ok' : ''}">${d.list.status}</span>
      <div class="actions">
        ${can('dialer.use') && d.list.status === 'active' ? html`<a class="btn primary" href="#/dial/list/${id}?mode=power">Power dial</a><a class="btn" href="#/dial/list/${id}?mode=preview">Preview dial</a>` : ''}
        ${manage ? html`<button class="btn" id="edit">Edit</button><button class="btn" id="status">${d.list.status === 'active' ? 'Pause' : 'Activate'}</button>` : ''}
      </div></div>
    <section class="card">${progressBar(d.progress)}<p class="muted" style="margin-top:8px">Agents: ${d.agents.map((a) => a.name).join(', ') || 'none'}</p></section>
    <section class="card flush" style="margin-top:14px"><div class="table-wrap"><table><thead><tr><th>Lead</th><th>Mobile</th><th>Status</th><th>Score</th><th>Tries</th><th>Last outcome</th><th>Next call</th><th>Owner</th>${manage ? html`<th></th>` : ''}</tr></thead>
      <tbody>${d.items.map((i) => html`<tr style="${i.item_status !== 'pending' ? 'opacity:.6' : ''}"><td><a href="#/leads/${i.id}">${i.name}</a><span class="sub">${i.company_name || ''}</span></td><td>${phone(i.mobile)}</td><td>${statusBadge(i.status)}</td><td>${scoreBadge(i.score)}</td><td>${i.attempts}</td><td>${dispoName(i.last_disposition)}</td><td>${i.next_call_at ? dateTime(i.next_call_at) : ''}</td><td>${i.owner_name || ''}</td>
        ${manage ? html`<td>${i.item_status === 'pending' ? html`<button class="btn sm" data-remove="${i.id}">Remove</button>` : html`<small>${i.item_status}</small>`}</td>` : ''}</tr>`)}</tbody></table></div>
      ${d.items.length ? '' : empty('This list is empty.')}</section>`);
  const reload = () => listDetail(el, { id });
  $('#edit', el)?.addEventListener('click', async () => {
    const r = await modal({ title: 'Edit call list', wide: true, body: await listForm({ ...d.list, agents: d.agents }), onSubmit: (x) => PATCH('/api/call-lists/' + id, { name: x.name, script_id: x.script_id || null, agent_ids: x.agent_ids }) });
    if (r) reload();
  });
  $('#status', el)?.addEventListener('click', async () => { await PATCH('/api/call-lists/' + id, { status: d.list.status === 'active' ? 'paused' : 'active' }).catch(showError); reload(); });
  on(el, 'click', '[data-remove]', async (e, t) => { await PATCH('/api/call-lists/' + id, { remove_lead_ids: [t.dataset.remove] }).catch(showError); reload(); });
}

// ---------------- Dialer ----------------
function quickTimes() {
  const now = Date.now();
  const next9 = () => { const d = new Date(now + 8 * 3600e3); d.setUTCDate(d.getUTCDate() + 1); d.setUTCHours(9, 0, 0, 0); return new Date(+d - 8 * 3600e3); };
  return [['In 1 hour', new Date(now + 3600e3)], ['In 3 hours', new Date(now + 3 * 3600e3)], ['Tomorrow 9 AM', next9()], ['Next week', new Date(now + 7 * 86400e3)]];
}

function extraFields(d) {
  const a = d.action;
  const parts = [];
  if (a === 'schedule_callback' || a === 'gatekeeper') {
    if (a === 'gatekeeper') parts.push(html`<div class="grid g2">${field('decision_maker_name', 'Decision maker’s name')}${field('best_time', 'Best time to call')}</div>`);
    parts.push(html`${field('callback_at', 'Call back on', { type: 'datetime-local', required: a === 'schedule_callback', help: a === 'gatekeeper' ? 'Leave blank for next working day 9:00 AM.' : '' })}<div class="chips">${quickTimes().map(([l, t]) => html`<button type="button" class="chip" data-when="${toLocalInput(t.toISOString())}">${l}</button>`)}</div>`);
  }
  if (a === 'close_lead') parts.push(html`${field('reason', 'Reason', { type: 'select', options: S().not_interested_reasons })}${d.code === 'not_interested' ? field('recheck', `Remind me to recheck in ${S().recheck_days} days`, { type: 'checkbox', value: true }) : ''}`);
  if (a === 'flag_wrong') parts.push(field('correct_number', 'Correct number (if known)', { type: 'tel', inputmode: 'tel', placeholder: '09XX XXX XXXX' }));
  if (a === 'create_deal' || a === 'create_deal_task') parts.push(html`<div class="grid g2">${field('next_step', 'Next step', { value: 'Schedule demo / follow-up' })}${field('next_step_due', 'Due', { type: 'datetime-local' })}</div>
    <div class="grid g3">${field('budget', 'Budget')}${field('decision_maker', 'Decision maker')}${field('timeline', 'Timeline')}</div>`);
  if (a === 'add_dnc') parts.push(html`<p class="red">This number will never be called or texted again.</p>`);
  return parts;
}

function smsLink(to, text) {
  const sep = /iPhone|iPad/.test(navigator.userAgent) ? '&' : '?';
  return `sms:${to}${sep}body=${encodeURIComponent(text)}`;
}

export async function dial(el, params, q) {
  const listId = params.id || null;
  const leadId = params.lead || null;
  let mode = q.mode || (leadId ? 'preview' : 'power');
  const s = { lead: null, call: null, startedAt: 0, hiddenAt: 0, backAt: 0, timer: null, phoneLinked: false, listName: '', usb: {}, usbPoll: null, hours: {} };
  let alive = true;
  if (listId) s.listName = (await GET('/api/call-lists/' + listId).catch(() => null))?.list.name || '';
  if (!isMobile()) {
    [s.phoneLinked, s.usb] = await Promise.all([
      GET('/api/phone-linked').then((r) => r.linked).catch(() => false),
      GET('/api/usb-phone').catch(() => ({})),
    ]);
  }
  const useUsb = () => localStorage.getItem('sellora.usbDial') !== '0';

  const onVis = () => {
    if (!s.call || s.call.usb) return;
    if (document.hidden) s.hiddenAt = Date.now();
    else if (s.hiddenAt) { s.backAt = Date.now(); $('#durMin', el) && ($('#durMin', el).value = Math.max(0, Math.round((s.backAt - s.hiddenAt) / 6000) / 10)); }
  };
  document.addEventListener('visibilitychange', onVis);

  async function load() {
    clearInterval(s.timer);
    clearTimeout(s.usbPoll);
    s.call = null; s.hiddenAt = s.backAt = 0;
    mount(el, html`<div class="muted">Finding the next lead…</div>`);
    try {
      const d = leadId ? await GET('/api/dialer/lead/' + leadId) : await GET('/api/dialer/next' + qs({ list: listId }));
      if (!alive) return;
      if (d.pending_call) {
        s.call = { call_id: d.pending_call.id, number: d.pending_call.number, usb: d.pending_call.channel === 'usb' };
        s.startedAt = Date.parse(d.pending_call.started_at);
        s.lead = d.lead && d.lead.id === d.pending_call.lead_id ? d.lead : { id: d.pending_call.lead_id, name: d.pending_call.lead_name || d.pending_call.number, mobile: d.pending_call.number };
        return render(d, true);
      }
      s.lead = d.lead;
      render(d);
    } catch (e) { mount(el, html`<div class="alert err">${e.message}</div>`); }
  }

  function header() {
    return html`<div class="page-head"><h1>${leadId ? 'Call' : s.listName || 'My queue'}</h1>
      <div class="actions">
        ${leadId ? '' : html`<select id="mode" aria-label="Dialing mode" style="width:auto"><option value="power" ${mode === 'power' ? raw('selected') : ''}>Power dialer</option><option value="preview" ${mode === 'preview' ? raw('selected') : ''}>Preview dialer</option></select>`}
        ${!isMobile() && s.usb.ready ? html`<button type="button" class="btn" id="showPhone" title="Open your USB phone's screen in a window on this PC">Show my phone</button>` : ''}
        ${listId ? html`<a class="btn" href="#/call-lists/${listId}">List</a>` : ''}<a class="btn" href="#/calls">My call log</a></div></div>`;
  }

  const onShowPhone = async (e) => {
    const b = e.target.closest('#showPhone');
    if (!b) return;
    b.disabled = true;
    try {
      const r = await POST('/api/usb-phone/screen');
      toast(r.already ? 'Your phone is already open in its own window.' : 'Opening your phone in a new window…');
    } catch (err) { showError(err); }
    b.disabled = false;
  };
  el.addEventListener('click', onShowPhone);

  function render(d, pending = false) {
    const h = d.hours || {};
    if (!s.lead) {
      mount(el, html`${header()}<div class="card"><div class="empty">
        <div class="empty-ic">${raw(icon(h.open === false ? 'clock' : 'check'))}</div>
        ${h.open === false ? html`<h2>Outside calling hours</h2><p>Calling hours are ${h.hours.start}–${h.hours.end}. The dialer opens again ${dateTime(h.opens_at)}.</p>`
          : html`<h2>No one to call right now</h2><p>Every lead in this queue is done, scheduled for later, or waiting for a retry.</p>${d.progress ? html`<div style="max-width:400px;margin:10px auto">${progressBar(d.progress)}</div>` : ''}`}
        <div class="row" style="justify-content:center;margin-top:10px"><a class="btn" href="#/call-lists">Call lists</a><a class="btn" href="#/my-day">My day</a><button class="btn" id="again">Check again</button></div></div></div>`);
      $('#again', el).onclick = load;
      $('#mode', el)?.addEventListener('change', (e) => { mode = e.target.value; });
      return;
    }
    const l = s.lead;
    const disp = state.me.dispositions.filter((x) => x.show_on_dialer && x.grp !== 'inbound');
    const groups = [['connected', 'Connected'], ['not_connected', 'Not connected'], ['compliance', 'Compliance']];
    const sc = d.script;
    const fill = (t) => String(t || '').replace(/\{agent\}/g, state.me.user.name.split(' ')[0]).replace(/\{name\}/g, (l.name || '').split(' ')[0]);
    mount(el, html`${header()}
      ${h.open === false && !pending ? html`<div class="alert">Outside calling hours (${h.hours.start}–${h.hours.end}). Dialing is blocked until ${dateTime(h.opens_at)}.</div>` : ''}
      <div class="dialer">
        <div class="stack">
          <section class="card lead-card">
            <div class="row"><h2><a href="#/leads/${l.id}" target="_blank">${l.name}</a></h2>${l.score != null ? scoreBadge(l.score) : ''}${l.status ? statusBadge(l.status) : ''}</div>
            <div class="muted">${[l.position, l.company_name, l.city].filter(Boolean).join(' · ')}</div>
            <div class="big-number">${phone(l.mobile)}</div>
            <dl class="kv">
              ${d.product ? html`<dt>Interested in</dt><dd>${d.product.name}</dd>` : l.product_interest ? html`<dt>Interested in</dt><dd>${l.product_interest}</dd>` : ''}
              <dt>Source</dt><dd>${l.source || '—'}</dd>
              <dt>Tries so far</dt><dd>${l.attempts ?? 0} of ${S().max_attempts}</dd>
              ${l.decision_maker_name ? html`<dt>Decision maker</dt><dd>${l.decision_maker_name}${l.best_time ? ' · ' + l.best_time : ''}</dd>` : ''}
              ${l.notes ? html`<dt>Notes</dt><dd style="white-space:pre-wrap">${l.notes}</dd>` : ''}
            </dl>
            ${d.history?.length ? html`<h3 style="margin-top:12px">Previous calls</h3><ul class="list">${d.history.map((c) => html`<li><div class="grow">${dispoName(c.disposition) || 'No outcome'}<small> · ${c.agent_name || ''}</small>${c.notes ? html`<div><small>${c.notes}</small></div>` : ''}</div><span class="when">${dateTime(c.started_at)}</span></li>`)}</ul>` : ''}
          </section>
          ${sc ? html`<section class="card"><h2>Script: ${sc.name}</h2><div class="script">${fill(sc.body)}</div>
            ${sc.objections?.length ? html`<h3 style="margin-top:14px">If they say…</h3>${sc.objections.map((o) => html`<details class="obj"><summary>${o.q}</summary><p style="margin-top:6px">${fill(o.a)}</p></details>`)}` : ''}</section>` : ''}
        </div>
        <div class="stack">
          <section class="card" id="callPanel">
            ${pending ? html`<div class="alert info">Save the outcome of this call before moving on.</div>` : ''}
            <div id="dialArea"></div>
            <form id="dispForm" ${s.call ? '' : raw('hidden')}>
              <div class="row"><h2 style="margin:0">How did the call go?</h2><span class="call-timer" id="timer"></span></div>
              ${groups.map(([g, label]) => {
                const items = disp.filter((x) => x.grp === g);
                return items.length ? html`<div class="dispo-group">${label}</div><div class="dispos">${items.map((x) => html`<button type="button" class="dispo-btn" style="--c:${x.color || '#475569'}" data-code="${x.code}">${x.name}</button>`)}</div>` : '';
              })}
              <div id="extra" style="margin-top:12px;display:grid;gap:10px"></div>
              ${field('notes', 'Notes', { type: 'textarea', rows: 3 })}
              <div class="grid g2">${field('durMin', 'Talk time (minutes)', { type: 'number', step: '0.1', min: 0, help: 'Filled in automatically when you come back from the phone app. Adjust if needed.' })}</div>
              <p class="form-error" hidden></p>
              <button class="btn primary lg" style="width:100%;margin-top:10px" id="save" disabled>Save outcome${mode === 'power' && !leadId ? ' and dial next' : ''}</button>
              ${leadId ? '' : html`<button type="button" class="btn ghost" id="saveStop" style="width:100%;margin-top:6px" disabled>Save and stop</button>`}
            </form>
            <div id="after"></div>
          </section>
        </div>
      </div>`);
    $('#mode', el)?.addEventListener('change', (e) => { mode = e.target.value; setQuery({ mode }); });
    renderDialArea(h);
    if (s.call) startTimer();
    wireDisposition();
  }

  function renderDialArea(h) {
    const area = $('#dialArea', el);
    if (h) s.hours = h;
    if (s.call?.usb) {
      mount(area, html`<p class="muted">Calling ${phone(s.call.number)} on your USB phone. Talk on the phone (speaker, earphones, or headset).</p>
        <p id="usbState"><b>Dialing…</b></p>
        <div id="usbRec"></div>
        <button type="button" class="btn danger" id="hangup" style="width:100%">Hang up</button>`);
      $('#hangup', area).onclick = async (e) => {
        e.target.disabled = true;
        try { await POST('/api/usb-phone/hangup'); } catch (err) { showError(err); e.target.disabled = false; }
      };
      watchUsb();
      return;
    }
    if (s.call) {
      mount(area, html`<p class="muted">Calling ${phone(s.call.number)}${s.call.pushed ? ' — sent to your phone' : ''}.</p>
        ${isMobile() ? html`<a class="btn" href="tel:${s.call.number}">Open phone app again</a>` : html`<p><a href="tel:${s.call.number}">tel:${s.call.number}</a></p>`}`);
      return;
    }
    mount(area, html`
      <div class="dial-ring"><button class="btn primary lg" style="width:100%" id="dialBtn" ${s.hours.open === false ? raw('disabled') : ''}>✆ Dial ${phone(s.lead.mobile)}</button></div>
      ${!isMobile() ? usbChoice() : ''}
      ${!isMobile() ? html`<div id="pushWrap" ${s.usb.ready && useUsb() ? raw('hidden') : ''}><label class="check" style="margin-top:10px"><input type="checkbox" id="push" ${s.phoneLinked ? raw('checked') : ''}> <span>Ring it on my phone (open <a href="#/phone">Phone link</a> on your phone)</span></label>
        ${s.phoneLinked ? '' : html`<small>No phone is linked right now. Without it, your computer’s phone app (if any) will open, or dial the number by hand.</small>`}</div>` : html`<small>Your phone app will open. Come back here after the call to save the outcome.</small>`}
      ${leadId ? '' : html`<button class="btn ghost" id="skip" style="width:100%;margin-top:8px">Skip this lead for now</button>`}`);
    $('#dialBtn', el).onclick = startCall;
    $('#viaUsb', el)?.addEventListener('change', (e) => {
      localStorage.setItem('sellora.usbDial', e.target.checked ? '1' : '0');
      $('#pushWrap', el).hidden = e.target.checked;
    });
    $('#usbCheck', el)?.addEventListener('click', async (e) => {
      e.preventDefault();
      s.usb = await GET('/api/usb-phone').catch(() => ({}));
      if (!s.call) renderDialArea();
    });
    $('#skip', el)?.addEventListener('click', async () => { await POST('/api/dialer/skip', { lead_id: s.lead.id }).catch(() => {}); load(); });
  }

  // The "Call with my USB phone" choice, or a short note on why the phone is not ready.
  function usbChoice() {
    const u = s.usb || {};
    if (!u.enabled || !u.adb) return '';
    if (u.ready) return html`<label class="check" style="margin-top:10px"><input type="checkbox" id="viaUsb" ${useUsb() ? raw('checked') : ''}> <span>Call with my USB phone${u.ready.model ? ` (${u.ready.model})` : ''}</span></label>`;
    return html`<p style="margin-top:10px"><small class="muted">USB phone: ${u.message} <a href="#" id="usbCheck">Check again</a></small></p>`;
  }

  // Follow the call on the USB phone. When it ends, read the real talk time from the phone's call log.
  function watchUsb() {
    clearTimeout(s.usbPoll);
    const callId = s.call.call_id;
    let seen = false, tries = 0;
    const show = (t) => { const e = $('#usbState', el); if (e) mount(e, t); };
    const tick = async () => {
      if (!alive || s.call?.call_id !== callId) return;
      tries++;
      let st;
      try { st = (await GET('/api/usb-phone/state')).state; } catch (e) { show(html`<span class="red">${e.message}</span>`); s.usbPoll = setTimeout(tick, 3000); return; }
      if (!alive || s.call?.call_id !== callId) return;
      if (st === 'offhook') { seen = true; show(html`<b>On the call</b> <small class="muted">(ringing or talking)</small>`); }
      // The phone can take a few seconds to start dialing; until then "idle" means nothing yet.
      if (st === 'offhook' || (!seen && tries < 8)) { s.usbPoll = setTimeout(tick, 1500); return; }
      ended(callId);
    };
    s.usbPoll = setTimeout(tick, 1000);
  }

  async function ended(callId) {
    clearInterval(s.timer);
    const hang = $('#hangup', el);
    if (hang) hang.hidden = true;
    const show = (t) => { const e = $('#usbState', el); if (e) mount(e, t); };
    show(html`<b>Call ended.</b> Getting the talk time from your phone…`);
    // Keeps going even if the agent saves and moves on, so the recording is still copied to this call.
    let sec = null;
    for (let i = 0; i < 3 && sec == null; i++) {
      await new Promise((r) => setTimeout(r, 1500)); // the phone writes its call log a moment after hanging up
      sec = (await GET('/api/usb-phone/talk-time' + qs({ call: callId })).catch(() => ({}))).duration_sec ?? null;
    }
    if (sec !== 0) fetchRecording(callId); // an unanswered call has nothing to record
    if (!alive || s.call?.call_id !== callId) return;
    const box = $('#durMin', el);
    if (sec != null && box) box.value = Math.round(sec / 6) / 10;
    show(sec == null ? html`<b>Call ended.</b> Enter the talk time below.`
      : sec === 0 ? html`<b>Call ended. Not answered</b> (no talk time).`
      : html`<b>Call ended.</b> Talk time ${dur(sec)}.`);
  }

  // Copy the phone dialer's recording into Sellora. This keeps going if the agent saves the outcome
  // and moves on; the result is only shown while this call is still on screen.
  async function fetchRecording(callId) {
    const show = (t) => { const e = $('#usbRec', el); if (e && s.call?.call_id === callId) mount(e, t); };
    show(html`<small class="muted">Looking for the recording on your phone…</small>`);
    for (let i = 0; i < 6; i++) {
      if (i) await new Promise((r) => setTimeout(r, 2500)); // the phone finishes the file a few seconds after hang-up
      let r;
      try { r = await POST('/api/usb-phone/recording', { call: callId }); } catch (e) { show(html`<small class="red">${e.message}</small>`); return; }
      if (r.found) { show(html`<p style="margin:8px 0 4px"><small><b>Recording saved</b> to this call.</small></p><audio controls preload="none" src="${r.url}" style="width:100%"></audio>`); return; }
    }
    show(html`<small class="muted">No recording found on your phone. To record calls, turn on automatic call recording in your phone's Phone app settings.</small>`);
  }

  async function startCall() {
    const viaUsb = !isMobile() && !!$('#viaUsb', el)?.checked;
    try {
      const push = !viaUsb && !isMobile() && !!$('#push', el)?.checked;
      const r = await POST('/api/calls', { lead_id: s.lead.id, call_list_id: listId, push_to_phone: push, via_usb: viaUsb });
      s.call = r;
      s.startedAt = Date.now();
      if (isMobile() && !document.querySelector('meta[name="sellora-demo"]')) location.href = r.tel;
      else if (!push && !viaUsb) { const a = document.createElement('a'); a.href = r.tel; a.click(); }
      renderDialArea();
      $('#dispForm', el).hidden = false;
      startTimer();
    } catch (e) {
      showError(e);
      if (viaUsb) { s.usb = await GET('/api/usb-phone').catch(() => ({})); if (!s.call) renderDialArea(); }
    }
  }

  function startTimer() {
    clearInterval(s.timer);
    const t = $('#timer', el);
    const tick = () => { if (t) t.textContent = dur((Date.now() - s.startedAt) / 1000); };
    tick();
    s.timer = setInterval(tick, 1000);
  }

  function wireDisposition() {
    const form = $('#dispForm', el);
    let chosen = null;
    on(form, 'click', '.dispo-btn', (e, b) => {
      $$('.dispo-btn', form).forEach((x) => x.classList.toggle('sel', x === b));
      chosen = state.me.dispositions.find((x) => x.code === b.dataset.code);
      mount($('#extra', form), html`${extraFields(chosen)}`);
      $('#save', form).disabled = false;
      if ($('#saveStop', form)) $('#saveStop', form).disabled = false;
      $('textarea[name=notes]', form).required = !!chosen.notes_required;
      $('label[for]', $('textarea[name=notes]', form).parentElement).textContent = chosen.notes_required ? 'Notes (required)' : 'Notes';
    });
    on(form, 'click', '[data-when]', (e, b) => { $('input[name=callback_at]', form).value = b.dataset.when; });
    const save = async (stop) => {
      if (!chosen) return;
      const err = $('.form-error', form);
      err.hidden = true;
      const fd = Object.fromEntries([...new FormData(form)].filter(([k]) => k !== 'durMin'));
      if (form.recheck) fd.recheck = form.recheck.checked;
      const min = parseFloat(form.durMin?.value);
      const body = { ...fd, code: chosen.code, callback_at: fromLocalInput(fd.callback_at), next_step_due: fromLocalInput(fd.next_step_due), duration_sec: Number.isFinite(min) ? Math.round(min * 60) : undefined };
      try {
        $('#save', form).disabled = true;
        const r = await POST(`/api/calls/${s.call.call_id}/disposition`, body);
        clearInterval(s.timer);
        s.call = null;
        afterSave(r, stop);
      } catch (e) { err.textContent = e.message; err.hidden = false; $('#save', form).disabled = false; }
    };
    form.addEventListener('submit', (e) => { e.preventDefault(); save(false); });
    $('#saveStop', form)?.addEventListener('click', () => save(true));
  }

  function afterSave(r, stop) {
    const sms = r.sms || r.sms_suggestion;
    const smsBtn = sms ? html`<a class="btn" href="${smsLink(sms.to, sms.text)}" title="${sms.text}">✉ ${r.sms ? 'Send the SMS from my phone now' : 'Send thank-you SMS'}</a>` : '';
    if (r.deal_id) celebrate('New deal created! ' + r.next_step + '.');
    else toast('Saved: ' + r.next_step);
    if (leadId || stop) {
      mount(el, html`${header()}<div class="card"><h2>Saved</h2><p>${r.next_step}</p><div class="row">${r.deal_id ? html`<a class="btn primary" href="#/deals/${r.deal_id}">Open the new deal</a>` : ''}${smsBtn}<a class="btn" href="#/leads/${s.lead.id}">Back to lead</a>${leadId ? '' : html`<button class="btn" id="resume">Keep dialing</button>`}</div></div>`);
      $('#resume', el)?.addEventListener('click', load);
      return;
    }
    if (mode === 'power' && !sms && !r.deal_id) return loadAndDial();
    mount($('#after', el), html`<div class="alert info" style="margin-top:12px">${r.next_step}</div><div class="row">${r.deal_id ? html`<a class="btn" href="#/deals/${r.deal_id}" target="_blank">Open deal</a>` : ''}${smsBtn}<button class="btn primary" id="next">${mode === 'power' ? 'Dial next' : 'Next lead'}</button></div>`);
    $('#dispForm', el).hidden = true;
    $('#next', el).onclick = () => (mode === 'power' ? loadAndDial() : load());
  }

  async function loadAndDial() {
    await load();
    if (s.lead && !s.call && $('#dialBtn', el) && !$('#dialBtn', el).disabled) startCall();
  }

  await load();
  return () => { alive = false; clearInterval(s.timer); clearTimeout(s.usbPoll); el.removeEventListener('click', onShowPhone); document.removeEventListener('visibilitychange', onVis); };
}

// ---------------- Call logs ----------------
export async function logs(el, params, q) {
  const f = { from: q.from || new Date(Date.now() - 6 * 86400e3 + 8 * 3600e3).toISOString().slice(0, 10), to: q.to || todayStr(), ...q };
  const [sum, data, team, listsAll] = await Promise.all([GET('/api/calls/summary' + qs(f)), GET('/api/calls' + qs({ ...f, limit: 50 })), can('calls.viewAll') ? users() : [], GET('/api/call-lists').catch(() => [])]);
  const t = sum.totals || {};
  const conn = sum.counts.filter((c) => c.grp === 'connected'), notc = sum.counts.filter((c) => c.grp !== 'connected');
  const maxN = Math.max(1, ...sum.counts.map((c) => c.n));
  const countRows = (rows) => rows.length ? html`<div class="bars">${rows.map((c) => html`<div class="bar-row" data-tip="${c.name}: ${c.n} calls"><span>${c.name || c.code}</span><span class="track"><span class="fill" style="width:${(100 * c.n) / maxN}%"></span></span><span class="v">${c.n}</span></div>`)}</div>` : html`<p class="muted">None</p>`;
  const overdueCb = sum.callbacks.filter((c) => c.overdue);
  mount(el, html`
    <div class="page-head"><h1>${can('calls.viewAll') ? 'Call logs' : 'My call log'}</h1>
      <div class="actions"><button class="btn" id="missed">Log missed call</button>${isOwner() ? html`<button class="btn" id="export">Export</button>` : ''}</div></div>
    <form class="filters" id="f">
      <input type="date" name="from" value="${f.from}" aria-label="From"><input type="date" name="to" value="${f.to}" aria-label="To">
      ${team.length ? html`<select name="agent"><option value="">All agents</option>${team.map((u) => html`<option value="${u.id}" ${String(q.agent) === String(u.id) ? raw('selected') : ''}>${u.name}</option>`)}</select>` : ''}
      <select name="list"><option value="">All call lists</option>${listsAll.map((l) => html`<option value="${l.id}" ${String(q.list) === String(l.id) ? raw('selected') : ''}>${l.name}</option>`)}</select>
      <select name="disposition"><option value="">All outcomes</option>${state.me.dispositions.map((d) => html`<option value="${d.code}" ${q.disposition === d.code ? raw('selected') : ''}>${d.name}</option>`)}</select>
      <input type="search" name="q" placeholder="Lead, number, or notes" value="${q.q || ''}">
    </form>
    <div class="kpis">
      <div class="kpi"><div class="label">Calls</div><div class="value">${num(t.calls)}</div></div>
      <div class="kpi"><div class="label">Connected</div><div class="value">${num(t.connected)}</div><div class="note">${t.calls ? Math.round((100 * (t.connected || 0)) / t.calls) : 0}% connect rate</div></div>
      <div class="kpi"><div class="label">Talk time</div><div class="value">${dur(t.talk_sec)}</div></div>
      <div class="kpi"><div class="label">Retry queue</div><div class="value">${num(sum.retry?.waiting)}</div><div class="note">${num(sum.retry?.no_answer)} no answer · ${num(sum.retry?.busy)} busy · ${num(sum.retry?.answering_machine)} machine</div></div>
      <div class="kpi"><div class="label">Unreachable</div><div class="value">${num(sum.retry?.unreachable)}</div><div class="note">after max tries</div></div>
    </div>
    <div class="cols">
      <div class="stack">
        <section class="card"><div class="grid g2"><div><h2>Connected</h2>${countRows(conn)}</div><div><h2>Not connected</h2>${countRows(notc)}</div></div></section>
        <section class="card flush"><div class="table-wrap"><table class="wide"><thead><tr><th>Time</th>${can('calls.viewAll') ? html`<th>Agent</th>` : ''}<th>Lead</th><th>Number</th><th></th><th class="num">Length</th><th>Outcome</th><th class="hide-sm">Next step</th><th class="hide-sm">Recording</th></tr></thead>
          <tbody>${data.items.map((c) => html`<tr><td class="nowrap">${dateTime(c.started_at)}</td>${can('calls.viewAll') ? html`<td class="nowrap">${c.agent_name}</td>` : ''}<td class="minw">${c.lead_id ? html`<a href="#/leads/${c.lead_id}">${c.lead_name}</a>` : '—'}<span class="sub">${c.list_name || ''}</span></td><td class="nowrap">${phone(c.number)}</td><td class="nowrap">${c.direction === 'inbound' ? '↙ in' : '↗ out'}</td><td class="num">${dur(c.duration_sec)}</td>
            <td>${c.disposition ? html`<span class="badge" style="border-left:3px solid ${c.color || '#999'}">${c.disposition_name || c.disposition}</span>` : html`<span class="badge warn">No outcome</span>`}${c.notes ? html`<span class="sub">${c.notes}</span>` : ''}</td>
            <td class="hide-sm"><small>${c.next_step || ''}</small></td><td class="hide-sm">${c.recording_url ? html`<audio controls preload="none" src="${c.recording_url}"></audio>` : html`<small class="muted">${c.channel === 'sim' ? 'SIM call' : c.channel === 'usb' ? 'SIM call (USB phone)' : '—'}</small>`}</td></tr>`)}</tbody></table></div>
          ${data.items.length ? pager(data.total, data.page, data.limit) : empty('No calls in this period.')}</section>
      </div>
      <div class="stack">
        <section class="card"><h2>Callbacks due today ${overdueCb.length ? html`<span class="badge bad">${overdueCb.length} overdue</span>` : ''}</h2>
          ${sum.callbacks.length ? html`<ul class="list">${sum.callbacks.map((c) => html`<li><div class="grow">${c.lead_id ? html`<a href="#/leads/${c.lead_id}" class="${c.overdue ? 'red' : ''}">${c.subject}</a>` : c.subject}<small> · ${c.agent_name || ''}</small>${c.late_1h ? html` <span class="badge bad">1h+ late · Owner alerted</span>` : ''}</div>${c.lead_id && can('dialer.use') ? html`<a class="btn sm" href="#/dial/lead/${c.lead_id}">Call</a>` : ''}<span class="when ${c.overdue ? 'overdue' : ''}">${time(c.due_at)}</span></li>`)}</ul>` : empty('No callbacks due today.')}</section>
        <section class="card flush"><div class="card-head" style="padding:14px 16px 0"><h2>Agent stats</h2></div>${sum.agents.length ? html`<div class="table-wrap"><table><thead><tr><th>Agent</th><th class="num">Calls</th><th class="num">Per hour</th><th class="num">Connect</th><th class="num">Talk</th><th class="num">Interested</th><th class="num">Deals/day</th></tr></thead>
          <tbody>${sum.agents.map((a) => html`<tr><td>${a.agent_name}</td><td class="num">${a.calls}</td><td class="num">${a.calls_per_hour}</td><td class="num">${a.connect_rate}%</td><td class="num">${dur(a.talk_sec)}</td><td class="num">${a.interested}</td><td class="num">${a.deals_per_day}</td></tr>`)}</tbody></table></div>` : empty('No calls yet.')}</section>
      </div>
    </div>`);
  const form = $('#f', el);
  form.addEventListener('change', () => setQuery({ ...Object.fromEntries(new FormData(form)), page: '' }));
  form.addEventListener('submit', (e) => { e.preventDefault(); setQuery({ ...Object.fromEntries(new FormData(form)), page: '' }); });
  on(el, 'click', '[data-page]', (e, b) => setQuery({ page: b.dataset.page }));
  $('#export', el)?.addEventListener('click', () => download('/api/export/calls'));
  $('#missed', el).onclick = async () => {
    const r = await modal({ title: 'Log a missed call', body: html`<p class="muted">Sellora finds the lead by number and creates a callback task due in 15 minutes for the lead’s owner.</p>${field('number', 'Number that called', { required: true, type: 'tel', inputmode: 'tel' })}`, submit: 'Log', onSubmit: (d) => POST('/api/calls/missed', d) });
    if (r) { toast('Callback task created.'); logs(el, params, q); }
  };
}

// ---------------- Phone link (Phase 1 desktop → phone hand-off) ----------------
export function showDialCard(d) {
  $('.dial-card')?.remove();
  const card = document.createElement('div');
  card.className = 'dial-card';
  mount(card, html`<div class="row"><b style="flex:1">Call ${d.name || ''}</b><button class="icon-btn" style="color:#fff" aria-label="Dismiss">✕</button></div>
    <div class="big-number" style="color:#fff">${phone(d.number)}</div>
    <a class="btn primary lg" href="tel:${d.number}">✆ Tap to call</a>`);
  document.body.append(card);
  $('button', card).onclick = () => card.remove();
  $('a', card).addEventListener('click', () => { POST(`/api/dial-requests/${d.id}/done`).catch(() => {}); setTimeout(() => card.remove(), 500); });
  navigator.vibrate?.(300);
}

export async function phoneLink(el) {
  const render = async () => {
    const reqs = await GET('/api/dial-requests').catch(() => []);
    mount(el, html`<div class="page-head"><h1>Phone link</h1></div>
      <section class="card">
        ${isMobile() ? html`<p><b>This phone is linked.</b> Keep this page open while you work. When you click Dial on your computer, the call appears here — tap it and your Globe, Smart, or DITO SIM makes the call.</p>`
          : html`<p>Open Sellora on your phone, sign in, and open <b>Phone link</b>. Then each Dial on this computer rings through on your phone.</p>`}
        <p class="muted">Phase 1 uses your own SIM. Company numbers with browser calling and recording come in Phase 2.</p>
      </section>
      <section class="card"><h2>Waiting calls</h2>${reqs.length ? html`<ul class="list">${reqs.map((r) => html`<li><div class="grow"><b>${r.name || ''}</b> ${phone(r.number)}<small> · ${rel(r.created_at)}</small></div><a class="btn primary" href="tel:${r.number}" data-req="${r.id}">✆ Call</a></li>`)}</ul>` : empty('Nothing waiting.')}</section>`);
  };
  await render();
  on(el, 'click', '[data-req]', (e, a) => POST(`/api/dial-requests/${a.dataset.req}/done`).catch(() => {}));
  const poll = setInterval(render, 5000);
  const beat = setInterval(() => { if (!document.hidden) GET('/api/auth/me').catch(() => {}); }, 60000);
  return () => { clearInterval(poll); clearInterval(beat); };
}

void date; void LEAD_STATUS; void isPast;
