// Small UI toolkit: safe HTML templating, API calls, formatting, modals, toasts, form helpers.
import { icon, loadStart, loadEnd, confetti, layerIn, layerOut, toastIn, toastOut } from './fx.js';
export const state = { me: null, products: null, users: null, campaigns: null };

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s ?? ''));
const val = (v) => (v == null || v === false ? '' : v instanceof Raw ? v.s : Array.isArray(v) ? v.map(val).join('') : esc(v));
// Tagged template: every interpolated value is escaped unless wrapped in raw() or produced by html``.
export function html(strings, ...vals) {
  let out = '';
  strings.forEach((s, i) => { out += s; if (i < vals.length) out += val(vals[i]); });
  return new Raw(out);
}
export function mount(el, content) { el.innerHTML = val(content); return el; }
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export function on(root, event, selector, fn) {
  root.addEventListener(event, (e) => {
    const t = e.target.closest(selector);
    if (t && root.contains(t)) fn(e, t);
  });
}

// --- API
export class ApiError extends Error { constructor(msg, status, data) { super(msg); this.status = status; this.data = data; } }
let authHandler = () => {};
export const onAuthProblem = (fn) => (authHandler = fn);

export async function api(method, url, body) {
  const opts = { method, headers: { 'X-Sellora': '1' }, credentials: 'same-origin' };
  if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  let res, data;
  loadStart();
  try {
    try { res = await fetch(url, opts); } catch { throw new ApiError('Cannot reach Sellora. Check your internet connection.', 0, {}); }
    data = res.headers.get('content-type')?.includes('json') ? await res.json() : {};
  } finally { loadEnd(); }
  if (!res.ok) {
    const err = new ApiError(data.error || `Error ${res.status}`, res.status, data);
    if (res.status === 401 || (res.status === 403 && (data.setup_2fa || data.change_password))) authHandler(err);
    throw err;
  }
  return data;
}
export const GET = (u) => api('GET', u);
export const POST = (u, b = {}) => api('POST', u, b);
export const PATCH = (u, b = {}) => api('PATCH', u, b);
export const PUT = (u, b = {}) => api('PUT', u, b);
export const DEL = (u) => api('DELETE', u);
export const qs = (o) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o || {})) if (v !== '' && v != null) p.set(k, v); const s = p.toString(); return s ? '?' + s : ''; };

// --- Permissions
export const can = (p) => { const ps = state.me?.permissions || []; return ps.includes('*') || ps.includes(p); };
export const isOwner = () => state.me?.user.role === 'owner';

// --- Formatting (Asia/Manila, PHP)
const TZ = 'Asia/Manila';
const pesoF = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', maximumFractionDigits: 0 });
const peso2F = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', minimumFractionDigits: 2 });
export const peso = (n) => pesoF.format(n || 0);
export const peso2 = (n) => peso2F.format(n || 0);
export const pesoShort = (n) => { n = n || 0; if (Math.abs(n) >= 1e6) return '₱' + (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M'; if (Math.abs(n) >= 1e3) return '₱' + Math.round(n / 1e3) + 'k'; return peso(n); };
export const num = (n) => new Intl.NumberFormat('en-PH').format(n || 0);
export const date = (s) => (s ? new Date(s.length === 10 ? s + 'T00:00:00+08:00' : s).toLocaleDateString('en-PH', { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric' }) : '');
export const dateTime = (s) => (s ? new Date(s).toLocaleString('en-PH', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
export const time = (s) => (s ? new Date(s).toLocaleTimeString('en-PH', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }) : '');
export function rel(s) {
  if (!s) return '';
  const d = (new Date(s) - Date.now()) / 1000, a = Math.abs(d);
  const f = a < 60 ? 'just now' : a < 3600 ? `${Math.round(a / 60)} min` : a < 86400 ? `${Math.round(a / 3600)} h` : `${Math.round(a / 86400)} d`;
  return a < 60 ? f : d < 0 ? f + ' ago' : 'in ' + f;
}
export const dur = (sec) => { sec = Math.round(sec || 0); const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60; return h ? `${h}h ${m}m` : m ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`; };
export const phone = (e) => { const m = /^\+63(9\d{2})(\d{3})(\d{4})$/.exec(e || ''); return m ? `0${m[1]} ${m[2]} ${m[3]}` : e || ''; };
// <input type="datetime-local"> values are Manila wall time.
export const toLocalInput = (iso) => { if (!iso) return ''; const d = new Date(+new Date(iso) + 8 * 3600e3); return d.toISOString().slice(0, 16); };
export const fromLocalInput = (v) => (v ? new Date(v + ':00+08:00').toISOString() : null);
export const todayStr = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
export const isPast = (s) => s && new Date(s.length === 10 ? s + 'T23:59:59+08:00' : s) < new Date();

// --- Labels
export const stageName = (k) => state.me?.settings.stages.find((s) => s.key === k)?.name || k;
export const dispo = (c) => state.me?.dispositions.find((d) => d.code === c);
export const dispoName = (c) => dispo(c)?.name || (c ? c.replace(/_/g, ' ') : '');
export const LEAD_STATUS = { new: 'New', working: 'Working', retry: 'Retry queued', callback: 'Callback', converted: 'Converted', closed: 'Closed', unreachable: 'Unreachable', bad_number: 'Bad number', dnc: 'Do not call' };
export const ACT_TYPES = { call: 'Call', meeting: 'Meeting', demo: 'Demo', site_visit: 'Site visit', message: 'Message', note: 'Note', task: 'Task' };
export const PRICING = { one_time: 'One-time license', monthly: 'Monthly', yearly: 'Yearly', per_learner_year: 'Per learner per year', per_unit: 'Per unit', per_booking: 'Per booking', per_user_month: 'Per user per month' };
export const scoreBadge = (n) => html`<span class="badge ${n >= 50 ? 'hot' : n >= 25 ? 'warm' : 'cold'}" title="Lead score ${n}">${n >= 50 ? 'Hot' : n >= 25 ? 'Warm' : 'Cold'} · ${n}</span>`;
export const statusBadge = (s) => html`<span class="badge st-${s}">${LEAD_STATUS[s] || s}</span>`;

// --- Toasts
// Calm by design: at most three on screen (the oldest makes room), a message already showing is
// not repeated (its timer restarts), success messages are brief, and hovering pauses the countdown.
const TOAST_ICON = { ok: 'check', err: 'alert', info: 'info', win: 'trophy' };
const TOAST_MS = { ok: 2800, info: 5000, err: 6000, win: 5500 };
const TOAST_MAX = 3;
export function toast(msg, kind = 'ok', ms, { href } = {}) {
  ms ??= TOAST_MS[kind] || 4200;
  let box = $('#toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.setAttribute('role', 'status'); document.body.append(box); }
  const live = [...box.children].filter((x) => !x.dataset.gone);
  const same = live.find((x) => x.dataset.msg === msg);
  if (same) return same.restart(ms);
  if (live.length >= TOAST_MAX) live[0].close();
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.dataset.msg = msg;
  t.style.setProperty('--ms', ms + 'ms');
  mount(t, html`<span class="ti">${raw(icon(TOAST_ICON[kind] || 'info'))}</span>${href ? html`<a class="tm" href="${href}"></a>` : html`<div class="tm"></div>`}<button type="button" class="tx" aria-label="Dismiss">${raw(icon('x'))}</button><i class="tp"></i>`);
  $('.tm', t).textContent = msg;
  box.append(t);
  toastIn(t);
  let timer, deadline, left;
  const close = () => { if (t.dataset.gone) return; t.dataset.gone = '1'; clearTimeout(timer); toastOut(t, () => t.remove()); };
  const start = (d) => { clearTimeout(timer); deadline = Date.now() + d; timer = setTimeout(close, d); };
  t.close = close;
  t.restart = (d) => {
    t.style.setProperty('--ms', d + 'ms');
    const bar = $('.tp', t);
    bar.style.animation = 'none'; void bar.offsetWidth; bar.style.animation = '';
    start(d);
  };
  t.addEventListener('pointerenter', () => { left = Math.max(800, deadline - Date.now()); clearTimeout(timer); t.classList.add('paused'); });
  t.addEventListener('pointerleave', () => { t.classList.remove('paused'); start(left ?? ms); });
  $('.tx', t).onclick = close;
  if (href) $('.tm', t).addEventListener('click', close);
  start(ms);
}
export const showError = (e) => toast(e.message || String(e), 'err', 6000);
// A won deal or a recorded sale: confetti in the brand colours and a gold message.
export function celebrate(msg) { confetti(); toast(msg, 'win', 5500); }

// --- Modals
export function modal({ title, body, submit = 'Save', cancel = 'Cancel', wide = false, onOpen, onSubmit, danger = false }) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-wrap';
    mount(wrap, html`<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${title}">
      <form class="modal-form" novalidate>
        <header><h2>${title}</h2><button type="button" class="icon-btn" data-close aria-label="Close">${raw(icon('x'))}</button></header>
        <div class="modal-body">${body}</div>
        <p class="form-error" hidden></p>
        <footer>${cancel ? html`<button type="button" class="btn" data-close>${cancel}</button>` : ''}${submit ? html`<button type="submit" class="btn ${danger ? 'danger' : 'primary'}">${submit}</button>` : ''}</footer>
      </form></div>`);
    document.body.append(wrap);
    layerIn(wrap, $('.modal', wrap));
    const form = $('form', wrap), err = $('.form-error', wrap);
    const close = (v) => { layerOut(wrap, $('.modal', wrap), () => wrap.remove()); document.removeEventListener('keydown', esc); resolve(v); };
    const esc = (e) => { if (e.key === 'Escape') close(null); };
    document.addEventListener('keydown', esc);
    on(wrap, 'click', '[data-close]', () => close(null));
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(null); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.hidden = true;
      const btn = $('button[type=submit]', form);
      if (btn) { btn.disabled = true; btn.classList.add('busy'); }
      try {
        const r = onSubmit ? await onSubmit(formData(form), form) : formData(form);
        if (r !== false) close(r ?? true);
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
        err.classList.remove('shake'); void err.offsetWidth; err.classList.add('shake');
        if (ex.data?.duplicate && ex.data.duplicate.id) mount(err, html`${ex.message} <a href="#/leads/${ex.data.duplicate.id}" data-close>Open it</a>`);
      } finally { if (btn) { btn.disabled = false; btn.classList.remove('busy'); } }
    });
    onOpen?.(form, close);
    setTimeout(() => $('input:not([type=hidden]):not([type=checkbox]),select,textarea', form)?.focus(), 30);
  });
}
export const confirmBox = (title, text, submit = 'Yes', danger = false) => modal({ title, body: html`<p>${text}</p>`, submit, danger });

// --- Forms
export function formData(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === 'checkbox') {
      if (el.dataset.multi) { (out[el.name] ||= []); if (el.checked) out[el.name].push(el.value); }
      else out[el.name] = el.checked;
    } else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; }
    else if (el.type === 'file') out[el.name] = el.files;
    else if (el.multiple) out[el.name] = [...el.selectedOptions].map((o) => o.value);
    else out[el.name] = el.value;
  }
  return out;
}

const opt = (o, v) => {
  const [value, label] = Array.isArray(o) ? o : typeof o === 'object' ? [o.value, o.label] : [o, o];
  return html`<option value="${value}" ${String(value) === String(v ?? '') ? raw('selected') : ''}>${label}</option>`;
};
export function field(name, label, o = {}) {
  const id = 'f_' + name + '_' + Math.random().toString(36).slice(2, 7);
  const req = o.required ? raw('required') : '';
  let input;
  if (o.type === 'select') input = html`<select id="${id}" name="${name}" ${req} ${o.multiple ? raw('multiple') : ''}>${o.empty !== undefined ? html`<option value="">${o.empty}</option>` : ''}${(o.options || []).map((x) => opt(x, o.value))}</select>`;
  else if (o.type === 'textarea') input = html`<textarea id="${id}" name="${name}" rows="${o.rows || 3}" ${req} placeholder="${o.placeholder || ''}" maxlength="${o.max || 4000}">${o.value ?? ''}</textarea>`;
  else if (o.type === 'checkbox') return html`<label class="check ${o.cls || ''}"><input type="checkbox" name="${name}" ${o.value ? raw('checked') : ''}> <span>${label}</span></label>`;
  else input = html`<input id="${id}" name="${name}" type="${o.type || 'text'}" value="${o.value ?? ''}" ${req} placeholder="${o.placeholder || ''}" ${o.step ? raw(`step="${o.step}"`) : ''} ${o.min != null ? raw(`min="${o.min}"`) : ''} ${o.max != null && o.type === 'number' ? raw(`max="${o.max}"`) : ''} ${o.inputmode ? raw(`inputmode="${o.inputmode}"`) : ''} ${o.readonly ? raw('readonly') : ''} ${o.list ? raw(`list="${o.list}"`) : ''} autocomplete="${o.autocomplete || 'off'}">`;
  return html`<div class="field ${o.cls || ''}"><label for="${id}">${label}${o.required ? html`<span class="req" aria-hidden="true"> *</span>` : ''}</label>${input}${o.help ? html`<small>${o.help}</small>` : ''}</div>`;
}

export const fileToBase64 = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(file); });
export const fileToText = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsText(file); });

// --- Cached lookups
export async function products(force) { if (!state.products || force) state.products = await GET('/api/products?active=1'); return state.products; }
export async function users() { if (!state.users) state.users = await GET('/api/users').catch(() => []); return state.users.filter((u) => u.active !== 0); }
export async function campaigns() { if (!state.campaigns) state.campaigns = await GET('/api/campaigns').catch(() => []); return state.campaigns; }
export const resetCache = () => { state.products = state.users = state.campaigns = null; };

export function empty(text, action = '', ic = 'inbox') { return html`<div class="empty"><span class="empty-ic">${raw(icon(ic))}</span><p>${text}</p>${action}</div>`; }
export function pager(total, page, limit) {
  const pages = Math.ceil(total / limit);
  if (pages <= 1) return '';
  return html`<nav class="pager" aria-label="Pages"><button class="btn sm" data-page="${page - 1}" ${page <= 1 ? raw('disabled') : ''}>‹ Prev</button><span>Page ${page} of ${pages} · ${num(total)} total</span><button class="btn sm" data-page="${page + 1}" ${page >= pages ? raw('disabled') : ''}>Next ›</button></nav>`;
}
export const isMobile = () => /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
export function setQuery(params) {
  const [path] = location.hash.slice(1).split('?');
  const cur = Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || ''));
  const next = { ...cur, ...params };
  for (const k of Object.keys(next)) if (next[k] === '' || next[k] == null) delete next[k];
  location.hash = path + qs(next);
}
export function download(url) { const a = document.createElement('a'); a.href = url; a.download = ''; document.body.append(a); a.click(); a.remove(); }
