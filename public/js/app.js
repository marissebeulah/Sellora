import { state, html, raw, mount, $, $$, GET, POST, onAuthProblem, can, isOwner, toast, field, rel, isMobile, resetCache, peso, stageName, phone, modal } from './lib.js';
import { icon, reveal, countUp, skeleton, initials, layerIn, layerOut, pressFx, glide, heroFx, wander } from './fx.js';
import * as home from './views/home.js';
import * as leads from './views/leads.js';
import * as dialer from './views/dialer.js';
import * as deals from './views/deals.js';
import * as sales from './views/sales.js';
import * as admin from './views/admin.js';

const app = $('#app');

const ROUTES = [
  ['my-day', home.myDay], ['dashboard', home.dashboard],
  ['leads', leads.list], ['leads/:id', leads.detail], ['finder', leads.finder],
  ['call-lists', dialer.lists], ['call-lists/:id', dialer.listDetail],
  ['dial/list/:id', dialer.dial], ['dial/queue', dialer.dial], ['dial/lead/:lead', dialer.dial],
  ['calls', dialer.logs], ['phone', dialer.phoneLink],
  ['pipeline', deals.pipeline], ['deals/:id', deals.detail], ['companies', deals.companies], ['companies/:id', deals.company],
  ['sales', sales.list], ['sales/new', sales.record], ['products', sales.productsPage], ['campaigns', sales.campaignsPage], ['scripts', sales.scripts],
  ['settings', admin.settings], ['settings/:tab', admin.settings], ['profile', admin.profile],
].map(([p, fn]) => {
  const keys = [];
  const re = new RegExp('^' + p.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '$');
  return { re, keys, fn, p };
});

function navItems() {
  const r = state.me.user.role;
  return [
    ['Work', null],
    ['my-day', 'My day', 'sun', r !== 'viewer' && r !== 'partner'],
    ['dashboard', 'Dashboard', 'grid', can('dashboard.view')],
    ['leads', r === 'partner' ? 'My referrals' : 'Leads', 'target', can('leads.view')],
    ['finder', 'Lead finder', 'search', can('finder.use')],
    ['call-lists', 'Call lists', 'list', can('dialer.use') || can('calllists.manage')],
    ['dial/queue', 'Dialer', 'phone', can('dialer.use')],
    ['calls', 'Call logs', 'clock', can('dialer.use')],
    ['Sell', null],
    ['pipeline', 'Pipeline', 'columns', can('deals.view')],
    ['companies', 'Companies', 'building', can('companies.view')],
    ['sales', 'Sales', 'cash', can('sales.create') || can('sales.viewAll')],
    ['products', 'Products', 'box', can('products.view') && r !== 'partner'],
    ['campaigns', 'Ad campaigns', 'megaphone', can('campaigns.view')],
    ['scripts', 'Call scripts', 'file', can('dialer.use')],
    ['Admin', null],
    ['settings', 'Settings', 'sliders', isOwner()],
    ['phone', 'Phone link', 'mobile', can('dialer.use')],
  ];
}

function nav() {
  const out = [];
  let pendingSep = null;
  for (const [k, label, ic, show] of navItems()) {
    if (label === null) { pendingSep = k; continue; }
    if (!show) continue;
    if (pendingSep) { out.push(html`<div class="sep">${pendingSep}</div>`); pendingSep = null; }
    out.push(html`<a href="#/${k}" data-nav="${k}" title="${label}">${raw(icon(ic))}<span class="lbl">${label}</span></a>`);
  }
  return out;
}

function shell() {
  const me = state.me;
  mount(app, html`
    ${me.env !== 'live' ? html`<div class="env-banner">${me.env === 'demo' ? 'Online demo: sample data, and this copy is private to you' : `${me.env.toUpperCase()} environment — not live data`}</div>` : ''}
    <div class="shell">
      <aside class="side" id="side">
        <div class="brand"><img src="/img/mark.png" alt=""><div class="lbl">Sellora<small>${me.tenant.name}</small></div></div>
        <nav aria-label="Main"><span class="nav-glider" aria-hidden="true"></span>${nav()}</nav>
        <div class="foot">
          <div class="me"><span class="avatar sm">${initials(me.user.name)}</span><div class="lbl">${me.user.name}<small>${me.user.role_name}</small></div></div>
          <button class="collapse-btn" id="collapseBtn" aria-label="Collapse menu" title="Collapse menu">${raw(icon('collapse'))}</button>
        </div>
      </aside>
      <div class="scrim" id="scrim"></div>
      <div class="main">
        <header class="top" id="top">
          <button class="icon-btn menu-btn" id="menuBtn" aria-label="Menu">${raw(icon('menu'))}</button>
          <button class="search-trigger" id="paletteBtn" aria-label="Search and jump (Ctrl+K)">${raw(icon('search'))}<span>Search or jump to…</span><kbd>Ctrl K</kbd></button>
          <div class="grow"></div>
          ${can('leads.write') || can('leads.referral') ? html`<button class="btn primary" id="quickAdd" title="Quick-add a lead (N)">${raw(icon('plus'))}<span class="hide-sm">Quick add</span></button>` : ''}
          <button class="icon-btn" id="bell" aria-label="Notifications">${raw(icon('bell'))}<span class="dot" id="bellDot" hidden></span></button>
          <button class="avatar-btn" id="userBtn" aria-label="Account"><span class="avatar">${initials(me.user.name)}</span></button>
        </header>
        <main class="page" id="view" tabindex="-1"></main>
      </div>
    </div>`);
  const side = $('#side');
  const setOpen = (v) => { side.classList.toggle('open', v); $('#scrim').classList.toggle('on', v); };
  $('#menuBtn').onclick = () => setOpen(!side.classList.contains('open'));
  $('#scrim').onclick = () => setOpen(false);
  side.addEventListener('click', (e) => { if (e.target.closest('nav a')) setOpen(false); });
  if (localStorage.getItem('sellora.collapsed') === '1') document.body.classList.add('collapsed');
  // The sidebar highlight follows layout changes (collapsing, resizing) without animating.
  const sideNav = $('.side nav');
  new ResizeObserver(() => glide(sideNav, true)).observe(sideNav);
  pressFx();
  $('#collapseBtn').onclick = () => { document.body.classList.toggle('collapsed'); localStorage.setItem('sellora.collapsed', document.body.classList.contains('collapsed') ? '1' : '0'); };
  $('#paletteBtn').onclick = palette;
  $('#quickAdd')?.addEventListener('click', () => leads.quickAdd());
  $('#bell').onclick = toggleNotifications;
  $('#userBtn').onclick = userMenu;
  window.addEventListener('scroll', () => $('#top')?.classList.toggle('scrolled', scrollY > 4), { passive: true });
  if (!shortcutsBound) {
    shortcutsBound = true;
    document.addEventListener('keydown', (e) => {
      if (!state.me || !$('#view')) return;
      const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); return palette(); }
      if (typing || $('.modal-wrap') || $('.palette-wrap') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'n' && $('#quickAdd')) { e.preventDefault(); leads.quickAdd(); }
      else if (e.key === '/') { e.preventDefault(); palette(); }
      else if (e.key === '?') { e.preventDefault(); shortcutsHelp(); }
    });
  }
  refreshBell();
  connectEvents();
}
let shortcutsBound = false;

// --- Command palette (Ctrl+K): jump to any page, run an action, or find a lead, deal, or company.
function palette() {
  if ($('.palette-wrap')) return;
  const pages = navItems().filter(([, label, , show]) => label && show).map(([k, label, ic]) => ({ group: 'Go to', label, ic, hint: 'Page', run: () => (location.hash = '#/' + k) }));
  const actions = [
    (can('leads.write') || can('leads.referral')) && { label: 'Quick-add a lead', ic: 'plus', hint: 'N', run: () => leads.quickAdd() },
    can('sales.create') && { label: 'Record a sale', ic: 'cash', run: () => (location.hash = '#/sales/new') },
    can('dialer.use') && { label: 'Start calling my queue', ic: 'phone', run: () => (location.hash = '#/dial/queue') },
    can('deals.view') && { label: 'Open the pipeline board', ic: 'columns', run: () => (location.hash = '#/pipeline') },
    { label: 'Keyboard shortcuts', ic: 'keyboard', hint: '?', run: shortcutsHelp },
    { label: 'Password and two-factor login', ic: 'shield', run: () => (location.hash = '#/profile') },
  ].filter(Boolean).map((a) => ({ group: 'Actions', ...a }));
  const wrap = document.createElement('div');
  wrap.className = 'palette-wrap';
  mount(wrap, html`<div class="palette" role="dialog" aria-modal="true" aria-label="Search and jump">
    <div class="palette-in">${raw(icon('search'))}<input id="palQ" placeholder="Type a page, an action, or a name / company / number…" autocomplete="off" aria-label="Search"><kbd>Esc</kbd></div>
    <div class="palette-list" id="palList" role="listbox"></div>
    <div class="palette-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></div></div>`);
  document.body.append(wrap);
  layerIn(wrap, $('.palette', wrap), { y: -14, scale: 0.97 });
  const q = $('#palQ'), list = $('#palList');
  let items = [], sel = 0, found = [], seq = 0, timer;
  const close = () => layerOut(wrap, $('.palette', wrap), () => wrap.remove());
  const draw = () => {
    const term = q.value.trim().toLowerCase();
    const match = (i) => !term || i.label.toLowerCase().includes(term);
    items = [...found, ...actions.filter(match), ...pages.filter(match)];
    sel = Math.min(sel, Math.max(items.length - 1, 0));
    let last = '';
    mount(list, items.length ? items.map((it, i) => {
      const head = it.group !== last ? html`<div class="pal-group">${(last = it.group)}</div>` : '';
      return html`${head}<button type="button" class="pal-item ${i === sel ? 'sel' : ''}" data-i="${i}" role="option" aria-selected="${i === sel}">${raw(icon(it.ic))}<span class="pl">${it.label}${it.sub ? html`<small>${it.sub}</small>` : ''}</span>${it.hint ? html`<kbd>${it.hint}</kbd>` : ''}</button>`;
    }) : html`<div class="empty">No match. Try a name, company, or mobile number.</div>`);
    list.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
  };
  const search = async () => {
    const term = q.value.trim();
    const my = ++seq;
    if (term.length < 2) { found = []; return draw(); }
    const enc = encodeURIComponent(term);
    const [l, d, c] = await Promise.all([
      can('leads.view') ? GET(`/api/leads?q=${enc}&all=1&limit=5`).catch(() => null) : null,
      can('deals.view') ? GET(`/api/deals?q=${enc}&limit=5`).catch(() => null) : null,
      can('companies.view') ? GET(`/api/companies?q=${enc}&limit=4`).catch(() => null) : null,
    ]);
    if (my !== seq) return;
    found = [
      ...(l?.items || []).map((x) => ({ group: 'Leads', label: x.name, sub: [x.company_name, phone(x.mobile)].filter(Boolean).join(' · '), ic: 'target', run: () => (location.hash = '#/leads/' + x.id) })),
      ...(d?.items || []).map((x) => ({ group: 'Deals', label: x.title, sub: `${stageName(x.stage)} · ${peso(x.value)}`, ic: 'columns', run: () => (location.hash = '#/deals/' + x.id) })),
      ...(c?.items || []).map((x) => ({ group: 'Companies', label: x.name, sub: x.city || '', ic: 'building', run: () => (location.hash = '#/companies/' + x.id) })),
    ];
    sel = 0;
    draw();
  };
  const go = (i) => { const it = items[i]; if (!it) return; close(); setTimeout(it.run, 10); };
  q.addEventListener('input', () => { sel = 0; draw(); clearTimeout(timer); timer = setTimeout(search, 220); });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, items.length - 1); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); go(sel); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
  list.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) go(+b.dataset.i); });
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
  draw();
  setTimeout(() => q.focus(), 20);
}

function shortcutsHelp() {
  const row = (k, t) => html`<div class="sc-row"><span>${t}</span><span>${k.split(' ').map((x) => html`<kbd>${x}</kbd>`)}</span></div>`;
  modal({
    title: 'Keyboard shortcuts', cancel: '', submit: 'Got it',
    body: html`<div class="sc">${row('Ctrl K', 'Search and jump anywhere')}${row('/', 'Search and jump anywhere')}${row('N', 'Quick-add a lead')}${row('?', 'Show this list')}${row('Esc', 'Close a window')}</div>`,
  });
}

let cleanup = null;
let routeSeq = 0;
async function route() {
  if (!state.me) return;
  const [path, q] = location.hash.replace(/^#\/?/, '').split('?');
  const query = Object.fromEntries(new URLSearchParams(q || ''));
  const target = path || (can('dashboard.view') && ['owner', 'manager', 'viewer'].includes(state.me.user.role) ? 'dashboard' : state.me.user.role === 'partner' ? 'leads' : 'my-day');
  if (!path) { history.replaceState(null, '', '#/' + target); }
  $$('.side nav a').forEach((a) => a.classList.toggle('active', target === a.dataset.nav || target.startsWith(a.dataset.nav + '/') || (a.dataset.nav === 'dial/queue' && target.startsWith('dial/'))));
  glide($('.side nav'));
  const view = $('#view');
  if (typeof cleanup === 'function') { try { cleanup(); } catch {} }
  cleanup = null;
  for (const r of ROUTES) {
    const m = r.re.exec(target);
    if (!m) continue;
    const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    const mySeq = ++routeSeq;
    const slow = setTimeout(() => { if (mySeq === routeSeq) mount(view, raw(skeleton())); }, 120);
    view.classList.remove('enter');
    try {
      cleanup = await r.fn(view, params, query);
    } catch (e) {
      if (e.status === 401) return;
      mount(view, html`<div class="alert err">${e.message}</div>`);
    } finally { clearTimeout(slow); }
    if (mySeq === routeSeq) { void view.offsetWidth; view.classList.add('enter'); reveal(view); countUp(view); heroFx(view); }
    view.focus({ preventScroll: true });
    window.scrollTo(0, 0);
    return;
  }
  mount(view, html`<div class="empty"><p>Page not found.</p><a href="#/">Go home</a></div>`);
}

// --- Notifications and live events
async function refreshBell() {
  try {
    const n = await GET('/api/notifications');
    const dot = $('#bellDot');
    if (dot) { dot.hidden = !n.unread; dot.textContent = n.unread > 99 ? '99+' : n.unread; }
    return n;
  } catch { return null; }
}
async function toggleNotifications() {
  const open = $('#notifPop');
  if (open) return open.remove();
  const n = await refreshBell();
  const pop = document.createElement('div');
  pop.className = 'popover';
  pop.id = 'notifPop';
  mount(pop, html`<div class="card-head" style="padding:10px 14px;margin:0"><h2>Notifications</h2><div class="actions"><button class="btn sm" id="markRead">Mark all read</button></div></div>
    ${n?.items.length ? n.items.map((i) => html`<a class="item ${i.read_at ? '' : 'unread'}" href="${i.link || '#/my-day'}">${i.text}<small>${rel(i.created_at)}</small></a>`) : html`<div class="empty">Nothing yet.</div>`}`);
  $('.top').append(pop);
  $('#markRead').onclick = async () => { await POST('/api/notifications/read'); pop.remove(); refreshBell(); };
  pop.addEventListener('click', (e) => { if (e.target.closest('a.item')) pop.remove(); });
  setTimeout(() => document.addEventListener('click', function off(e) { if (!pop.contains(e.target) && e.target.id !== 'bell') { pop.remove(); document.removeEventListener('click', off); } }), 0);
}
function userMenu() {
  const open = $('#userPop');
  if (open) return open.remove();
  const pop = document.createElement('div');
  pop.className = 'popover';
  pop.id = 'userPop';
  pop.style.width = '240px';
  mount(pop, html`<div class="item who"><span class="avatar">${initials(state.me.user.name)}</span><div><b>${state.me.user.name}</b><small>${state.me.user.email} · ${state.me.user.role_name}</small></div></div>
    <a class="item" href="#/profile">${raw(icon('shield'))}Password and two-factor login</a>
    ${can('dialer.use') ? html`<a class="item" href="#/phone">${raw(icon('mobile'))}Phone link (dial from your phone)</a>` : ''}
    <button type="button" class="item" id="kbdHelp">${raw(icon('keyboard'))}Keyboard shortcuts</button>
    <a class="item" href="#" id="logout">${raw(icon('logout'))}Sign out</a>`);
  $('.top').append(pop);
  $('#kbdHelp').onclick = () => { pop.remove(); shortcutsHelp(); };
  $('#logout').onclick = async (e) => { e.preventDefault(); await POST('/api/auth/logout').catch(() => {}); location.hash = ''; location.reload(); };
  pop.addEventListener('click', (e) => { if (e.target.closest('a')) pop.remove(); });
  setTimeout(() => document.addEventListener('click', function off(e) { if (!pop.contains(e.target) && e.target.id !== 'userBtn') { pop.remove(); document.removeEventListener('click', off); } }), 0);
}
// Live notifications all land in the bell. Only the ones that need action right now pop up,
// and several arriving together become one message instead of a stack.
const POP_UP = new Set(['callback', 'missed_call', 'approval', 'backup']);
let batch = [], batchTimer;
function flushNotifications() {
  const all = batch;
  batch = [];
  refreshBell();
  const b = $('#bell');
  if (b) { b.classList.remove('ringing'); void b.offsetWidth; b.classList.add('ringing'); }
  const urgent = all.filter((d) => POP_UP.has(d.kind));
  if (urgent.length === 1) toast(urgent[0].text, urgent[0].kind === 'backup' ? 'err' : 'info', undefined, { href: urgent[0].link || undefined });
  else if (urgent.length > 1) toast(`${urgent.length} new notifications need your attention. Open the bell to see them.`, 'info');
}
let es;
function connectEvents() {
  es?.close();
  es = new EventSource('/api/events');
  es.addEventListener('notification', (e) => {
    batch.push(JSON.parse(e.data));
    clearTimeout(batchTimer);
    batchTimer = setTimeout(flushNotifications, 800);
  });
  es.addEventListener('dial', (e) => { if (isMobile()) dialer.showDialCard(JSON.parse(e.data)); });
}

// --- Auth screens
// The animated brand panel: rising bars and a gold arrow, echoing the Sellora logo.
const heroArt = () => raw(`<svg class="hero-art" viewBox="0 0 320 200" aria-hidden="true">
  <defs><linearGradient id="ga" x1="0" x2="1"><stop offset="0" stop-color="#f5c84c"/><stop offset="1" stop-color="#e9ae16"/></linearGradient>
  <linearGradient id="gb" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#3c0f90"/><stop offset="1" stop-color="#7b52e0"/></linearGradient></defs>
  <g class="gridlines">${[40, 80, 120, 160].map((y) => `<line x1="10" x2="310" y1="${y}" y2="${y}"/>`).join('')}</g>
  ${[[30, 120], [80, 95], [130, 105], [180, 70], [230, 50]].map(([x, y], i) => `<rect class="hb" style="--d:${i}" x="${x}" y="${y}" width="34" height="${180 - y}" rx="6" fill="url(#gb)"/>`).join('')}
  <path class="harrow" d="M20 150 C 90 140, 140 110, 190 80 S 270 30, 300 22" fill="none" stroke="url(#ga)" stroke-width="6" stroke-linecap="round"/>
  <path class="harrow-head" d="M284 14 L304 20 L292 38" fill="none" stroke="#e9ae16" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`);

function authFrame(inner, { title = 'Welcome back', sub = 'Sign in to keep your pipeline moving.' } = {}) {
  mount(app, html`<div class="auth">
    <div class="orbs" aria-hidden="true"><i></i><i></i><i></i></div>
    <section class="auth-brand">
      <div class="auth-brand-in">
        <span class="pill">${raw(icon('zap'))} Lead generation · Dialer · CRM</span>
        <h1>Turn every call into <span class="gold">closed sales.</span></h1>
        <p>Find leads, dial from your own phone, and move every deal forward — built for Philippine sales teams.</p>
        ${heroArt()}
        <ul class="auth-points">
          <li>${raw(icon('phone'))}<span><b>Power dialer</b> with one-click call outcomes</span></li>
          <li>${raw(icon('columns'))}<span><b>Pipeline</b> that never forgets a next step</span></li>
          <li>${raw(icon('shield'))}<span><b>Secure</b> · two-step login · Data Privacy Act ready</span></li>
        </ul>
      </div>
    </section>
    <section class="auth-form">
      <div class="card">
        <div class="logo"><img src="/img/logo.png" alt="Sellora"></div>
        <h2 class="auth-title">${title}</h2><p class="auth-sub">${sub}</p>
        ${inner}
      </div>
      <p class="auth-foot">${raw(icon('shield'))} Protected connection · Asia/Manila</p>
    </section></div>`);
  wander($('.orbs', app));
}
// The online demo offers its sample accounts as buttons and never opens the visitor's phone app.
const DEMO = !!document.querySelector('meta[name="sellora-demo"]');
const DEMO_USERS = [['Owner', 'owner'], ['Manager', 'manager'], ['Agent', 'agent1'], ['Viewer', 'viewer']];
if (DEMO) {
  document.addEventListener('click', (e) => {
    if (!e.target.closest?.('a[href^="tel:"], a[href^="sms:"]')) return;
    e.preventDefault();
    toast('The online demo does not place real calls or texts.', 'info');
  }, true);
}

function loginScreen(msg) {
  es?.close();
  state.me = null;
  authFrame(html`${msg ? html`<div class="alert">${msg}</div>` : ''}<form id="login">
    ${field('email', 'Email', { type: 'email', required: true, autocomplete: 'username', placeholder: 'you@company.com' })}
    <div class="field"><label for="pw">Password<span class="req" aria-hidden="true"> *</span></label>
      <div class="pw"><input id="pw" name="password" type="password" required autocomplete="current-password" placeholder="Your password">
      <button type="button" class="pw-eye" id="pwEye" aria-label="Show password" title="Show password">${raw(icon('eye'))}</button></div>
      <small class="caps" id="caps" hidden>${raw(icon('alert'))} Caps Lock is on</small></div>
    <p class="form-error" hidden></p><button class="btn primary lg" id="signIn"><span>Sign in</span>${raw(icon('arrow'))}</button></form>${DEMO ? html`<div class="demo-users"><p>Try the demo as</p>${DEMO_USERS.map(([label, id]) => html`<button type="button" class="btn" data-demo="${id}">${label}</button>`)}</div>` : ''}`);
  const f = $('#login'), pw = $('#pw');
  $('#pwEye').onclick = () => {
    const show = pw.type === 'password';
    pw.type = show ? 'text' : 'password';
    mount($('#pwEye'), raw(icon(show ? 'eyeOff' : 'eye')));
    $('#pwEye').setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    pw.focus();
  };
  const caps = (e) => { if (e.getModifierState) $('#caps').hidden = !e.getModifierState('CapsLock'); };
  pw.addEventListener('keydown', caps);
  pw.addEventListener('keyup', caps);
  for (const b of document.querySelectorAll('[data-demo]')) b.onclick = () => {
    f.email.value = `${b.dataset.demo}@beulah.local`;
    pw.value = 'Sellora-demo-2026';
    f.requestSubmit();
  };
  setTimeout(() => f.email.focus(), 50);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('#signIn');
    btn.disabled = true; btn.classList.add('busy');
    try {
      const r = await POST('/api/auth/login', { email: f.email.value, password: pw.value });
      if (r.mfa_required) mfaScreen(); else start();
    } catch (ex) {
      const el = $('.form-error', f); el.textContent = ex.message; el.hidden = false;
      $('.card', app)?.classList.remove('shake'); void app.offsetWidth; $('.card', app)?.classList.add('shake');
      btn.disabled = false; btn.classList.remove('busy');
    }
  };
}
function mfaScreen() {
  authFrame(html`<p>Enter the 6-digit code from your authenticator app.</p><form id="mfa">
    ${field('code', 'Code', { required: true, inputmode: 'numeric', autocomplete: 'one-time-code' })}
    <p class="form-error" hidden></p><button class="btn primary lg">Verify</button><a href="#" id="back">Use a different account</a></form>`, { title: 'Two-step check', sub: 'One more step to keep your account safe.' });
  $('#mfa').onsubmit = async (e) => {
    e.preventDefault();
    try { await POST('/api/auth/mfa', { code: e.target.code.value }); start(); }
    catch (ex) { const el = $('.form-error', e.target); el.textContent = ex.message; el.hidden = false; }
  };
  $('#back').onclick = async (e) => { e.preventDefault(); await POST('/api/auth/logout').catch(() => {}); loginScreen(); };
}
function changePasswordScreen() {
  authFrame(html`<div class="alert info">Please set your own password before you continue.</div><form id="cp">
    ${field('current', 'Temporary password', { type: 'password', required: true })}
    ${field('password', 'New password', { type: 'password', required: true, help: 'At least 10 characters, with letters and numbers.', autocomplete: 'new-password' })}
    <p class="form-error" hidden></p><button class="btn primary lg">Save password</button></form>`, { title: 'Set your password', sub: 'Choose a password only you know.' });
  $('#cp').onsubmit = async (e) => {
    e.preventDefault();
    try { await POST('/api/auth/password', { current: e.target.current.value, password: e.target.password.value }); start(); }
    catch (ex) { const el = $('.form-error', e.target); el.textContent = ex.message; el.hidden = false; }
  };
}
function setup2faScreen() {
  authFrame(html`<div class="alert info">Your role must use two-factor login. Set it up once, then you are in.</div><div id="tfa"></div>`, { title: 'Turn on two-step login', sub: 'It takes about a minute.' });
  admin.twoFactorSetup($('#tfa'), start);
}

let handlingAuth = false;
onAuthProblem((err) => {
  if (handlingAuth) return;
  handlingAuth = true;
  setTimeout(() => (handlingAuth = false), 500);
  if (err.data?.mfa_required) return mfaScreen();
  if (err.data?.setup_2fa) return setup2faScreen();
  if (err.data?.change_password) return changePasswordScreen();
  loginScreen(err.data?.timeout ? err.message : '');
});

async function start() {
  try {
    state.me = await GET('/api/auth/me');
  } catch (e) {
    if (e.status !== 401) authFrame(html`<div class="alert err">${e.message}</div>`, { title: 'Something went wrong', sub: '' });
    return;
  }
  if (state.me.user.must_change_password) return changePasswordScreen();
  if (state.me.mfa_setup_required) return setup2faScreen();
  resetCache();
  shell();
  route();
}

window.addEventListener('hashchange', route);
start();

