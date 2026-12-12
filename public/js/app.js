import { state, html, mount, $, $$, GET, POST, onAuthProblem, can, isOwner, toast, field, rel, isMobile, resetCache } from './lib.js';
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

function nav() {
  const r = state.me.user.role;
  const items = [
    ['Work', null],
    ['my-day', 'My day', '☀', r !== 'viewer' && r !== 'partner'],
    ['dashboard', 'Dashboard', '▦', can('dashboard.view')],
    ['leads', r === 'partner' ? 'My referrals' : 'Leads', '◎', can('leads.view')],
    ['finder', 'Lead finder', '⌕', can('finder.use')],
    ['call-lists', 'Call lists', '☰', can('dialer.use') || can('calllists.manage')],
    ['dial/queue', 'Dialer', '✆', can('dialer.use')],
    ['calls', 'Call logs', '≣', can('dialer.use')],
    ['Sell', null],
    ['pipeline', 'Pipeline', '⫴', can('deals.view')],
    ['companies', 'Companies', '▣', can('companies.view')],
    ['sales', 'Sales', '₱', can('sales.create') || can('sales.viewAll')],
    ['products', 'Products', '◆', can('products.view') && r !== 'partner'],
    ['campaigns', 'Ad campaigns', '◔', can('campaigns.view')],
    ['scripts', 'Call scripts', '✎', can('dialer.use')],
    ['Admin', null],
    ['settings', 'Settings', '⚙', isOwner()],
    ['phone', 'Phone link', '📱', can('dialer.use')],
  ];
  const out = [];
  let pendingSep = null;
  for (const [k, label, icon, show] of items) {
    if (label === null) { pendingSep = k; continue; }
    if (!show) continue;
    if (pendingSep) { out.push(html`<div class="sep">${pendingSep}</div>`); pendingSep = null; }
    out.push(html`<a href="#/${k}" data-nav="${k}"><span aria-hidden="true">${icon}</span>${label}</a>`);
  }
  return out;
}

function shell() {
  const me = state.me;
  mount(app, html`
    ${me.env !== 'live' ? html`<div class="env-banner">${me.env.toUpperCase()} environment — not live data</div>` : ''}
    <div class="shell">
      <aside class="side" id="side">
        <div class="brand"><img src="/img/icon.svg" alt=""><div>Sellora<small>${me.tenant.name}</small></div></div>
        <nav aria-label="Main">${nav()}</nav>
        <div class="foot">${me.user.name}<br>${me.user.role_name}</div>
      </aside>
      <div class="main">
        <header class="top">
          <button class="icon-btn menu-btn" id="menuBtn" aria-label="Menu">☰</button>
          <form class="search" id="topSearch" role="search">${can('leads.view') ? html`<input type="search" name="q" placeholder="Search leads by name, company, or number" aria-label="Search leads">` : ''}</form>
          <div class="grow"></div>
          ${can('leads.write') || can('leads.referral') ? html`<button class="btn primary" id="quickAdd" title="Quick-add a lead (N)">+ Quick add</button>` : ''}
          <button class="icon-btn" id="bell" aria-label="Notifications">🔔<span class="dot" id="bellDot" hidden></span></button>
          <button class="icon-btn" id="userBtn" aria-label="Account">👤</button>
        </header>
        <main class="page" id="view" tabindex="-1"></main>
      </div>
    </div>`);
  $('#menuBtn').onclick = () => $('#side').classList.toggle('open');
  $('#side').addEventListener('click', (e) => { if (e.target.closest('a')) $('#side').classList.remove('open'); });
  $('#topSearch').onsubmit = (e) => { e.preventDefault(); location.hash = '#/leads?q=' + encodeURIComponent(e.target.q.value); };
  $('#quickAdd')?.addEventListener('click', () => leads.quickAdd());
  $('#bell').onclick = toggleNotifications;
  $('#userBtn').onclick = userMenu;
  document.addEventListener('keydown', (e) => {
    if (e.key === 'n' && !e.ctrlKey && !e.metaKey && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !$('.modal-wrap') && $('#quickAdd')) { e.preventDefault(); leads.quickAdd(); }
  });
  refreshBell();
  connectEvents();
}

let cleanup = null;
async function route() {
  if (!state.me) return;
  const [path, q] = location.hash.replace(/^#\/?/, '').split('?');
  const query = Object.fromEntries(new URLSearchParams(q || ''));
  const target = path || (can('dashboard.view') && ['owner', 'manager', 'viewer'].includes(state.me.user.role) ? 'dashboard' : state.me.user.role === 'partner' ? 'leads' : 'my-day');
  if (!path) { history.replaceState(null, '', '#/' + target); }
  $$('.side nav a').forEach((a) => a.classList.toggle('active', target === a.dataset.nav || target.startsWith(a.dataset.nav + '/') || (a.dataset.nav === 'dial/queue' && target.startsWith('dial/'))));
  const view = $('#view');
  if (typeof cleanup === 'function') { try { cleanup(); } catch {} }
  cleanup = null;
  for (const r of ROUTES) {
    const m = r.re.exec(target);
    if (!m) continue;
    const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    mount(view, html`<div class="muted">Loading…</div>`);
    try {
      cleanup = await r.fn(view, params, query);
    } catch (e) {
      if (e.status === 401) return;
      mount(view, html`<div class="alert err">${e.message}</div>`);
    }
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
  mount(pop, html`<div class="item"><b>${state.me.user.name}</b><small>${state.me.user.email} · ${state.me.user.role_name}</small></div>
    <a class="item" href="#/profile">Password and two-factor login</a>
    ${can('dialer.use') ? html`<a class="item" href="#/phone">Phone link (dial from your phone)</a>` : ''}
    <a class="item" href="#" id="logout">Sign out</a>`);
  $('.top').append(pop);
  $('#logout').onclick = async (e) => { e.preventDefault(); await POST('/api/auth/logout').catch(() => {}); location.hash = ''; location.reload(); };
  pop.addEventListener('click', (e) => { if (e.target.closest('a')) pop.remove(); });
  setTimeout(() => document.addEventListener('click', function off(e) { if (!pop.contains(e.target) && e.target.id !== 'userBtn') { pop.remove(); document.removeEventListener('click', off); } }), 0);
}
let es;
function connectEvents() {
  es?.close();
  es = new EventSource('/api/events');
  es.addEventListener('notification', (e) => { const d = JSON.parse(e.data); toast(d.text); refreshBell(); });
  es.addEventListener('dial', (e) => { if (isMobile()) dialer.showDialCard(JSON.parse(e.data)); });
}

// --- Auth screens
function authFrame(inner) {
  mount(app, html`<div class="auth"><div class="card"><div class="logo"><img src="/img/icon.svg" alt="">Sellora</div>${inner}</div></div>`);
}
function loginScreen(msg) {
  es?.close();
  state.me = null;
  authFrame(html`${msg ? html`<div class="alert">${msg}</div>` : ''}<form id="login">
    ${field('email', 'Email', { type: 'email', required: true, autocomplete: 'username' })}
    ${field('password', 'Password', { type: 'password', required: true, autocomplete: 'current-password' })}
    <p class="form-error" hidden></p><button class="btn primary lg">Sign in</button></form>`);
  $('#login').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      const r = await POST('/api/auth/login', { email: f.email.value, password: f.password.value });
      if (r.mfa_required) mfaScreen(); else start();
    } catch (ex) { const el = $('.form-error', f); el.textContent = ex.message; el.hidden = false; }
  };
}
function mfaScreen() {
  authFrame(html`<p>Enter the 6-digit code from your authenticator app.</p><form id="mfa">
    ${field('code', 'Code', { required: true, inputmode: 'numeric', autocomplete: 'one-time-code' })}
    <p class="form-error" hidden></p><button class="btn primary lg">Verify</button><a href="#" id="back">Use a different account</a></form>`);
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
    <p class="form-error" hidden></p><button class="btn primary lg">Save password</button></form>`);
  $('#cp').onsubmit = async (e) => {
    e.preventDefault();
    try { await POST('/api/auth/password', { current: e.target.current.value, password: e.target.password.value }); start(); }
    catch (ex) { const el = $('.form-error', e.target); el.textContent = ex.message; el.hidden = false; }
  };
}
function setup2faScreen() {
  authFrame(html`<div class="alert info">Your role must use two-factor login. Set it up once, then you are in.</div><div id="tfa"></div>`);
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
    if (e.status !== 401) authFrame(html`<div class="alert err">${e.message}</div>`);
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

