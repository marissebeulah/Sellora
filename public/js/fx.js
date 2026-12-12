// Visual effects and icons: entrance animations, count-up numbers, the top loading bar,
// skeleton placeholders, and the gold-and-purple confetti for wins. Everything respects
// the "reduce motion" setting of the device.

export const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// --- Icons (24×24 line icons drawn with currentColor)
const P = {
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  grid: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  list: '<path d="M9 6h12M9 12h12M9 18h12"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  columns: '<rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="10" rx="1.5"/><rect x="17" y="4" width="4" height="13" rx="1.5"/>',
  building: '<rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M10 21v-4h4v4"/>',
  cash: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/>',
  box: '<path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
  megaphone: '<path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1z"/><path d="M15 9a3 3 0 0 1 0 6M18 6a7 7 0 0 1 0 12"/>',
  file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M2 14h4M10 8h4M18 16h4"/>',
  mobile: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M12 18h.01"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  collapse: '<path d="M11 17l-5-5 5-5M18 17l-5-5 5-5"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  x: '<path d="M18 6L6 18M6 6l12 12"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
  star: '<path d="M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8-6.2-3.2-6.2 3.2L7 14.2 2 9.3l6.9-1z"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M17.9 17.9A10 10 0 0 1 12 20c-7 0-11-8-11-8a18.5 18.5 0 0 1 5.1-5.9M9.9 4.2A9 9 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.2 3.2M1 1l22 22"/>',
  trend: '<path d="M23 6l-9.5 9.5-5-5L1 18"/><path d="M17 6h6v6"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  zap: '<path d="M13 2L3 14h9l-1 8 10-12h-9z"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5h13L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z"/>',
  trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>',
};
export const icon = (name, cls = '') => `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || P.info}</svg>`;

// --- Motion (motion.dev) drives the spring physics when /vendor/motion.js has loaded.
// Without it, or with "reduce motion" on, every effect below falls back to plain CSS (or none).
const M = () => (!reducedMotion() && globalThis.Motion?.animate ? globalThis.Motion : null);
const SPRING = { type: 'spring', stiffness: 260, damping: 26, mass: 0.9 };
const SNAPPY = { type: 'spring', stiffness: 520, damping: 32 };
const unstyle = (els) => { for (const el of [].concat(els)) { el.style.opacity = ''; el.style.transform = ''; } };

// --- Entrance animation: cards, tiles, and rows rise in one after another. With Motion they
// spring in as they scroll into view, so long pages keep animating below the fold.
const REVEAL = '.hero, .page-head, .kpis > *, .cols > .stack > *, .cols > .stack > * > .list > li, .board > .col, .page > .card, .page > section, .page > .tabs, .page > .filters, .page > .table-wrap, .dialer > *, .grid.g2 > .card, .grid.g3 > .card';
export function reveal(root) {
  if (reducedMotion()) return;
  const els = [...root.querySelectorAll(REVEAL)].filter((el) => !el.closest('.modal'));
  const m = M();
  if (!m) {
    els.forEach((el, i) => { el.style.setProperty('--i', Math.min(i, 14)); el.classList.add('rise'); });
    return;
  }
  // Elements that enter the screen in the same frame form one staggered wave.
  let wave = [], raf = 0;
  const flush = () => {
    raf = 0;
    const group = wave; wave = [];
    m.animate(group, { opacity: [0, 1], y: [18, 0], scale: [0.985, 1] }, { ...SPRING, delay: m.stagger(0.045), opacity: { duration: 0.35, ease: 'easeOut', delay: m.stagger(0.045) } })
      .then(() => unstyle(group));
  };
  for (const el of els) { el.style.opacity = '0'; el.dataset.rv = ''; }
  m.inView(els, (el) => { wave.push(el); raf ||= requestAnimationFrame(flush); }, { amount: 0.05 });
  // Target rings sweep round with a little overshoot.
  m.inView(root.querySelectorAll('.ring-fill'), (c) => {
    c.classList.add('m');
    const full = parseFloat(c.style.getPropertyValue('--c')), off = parseFloat(c.style.getPropertyValue('--off'));
    m.animate(c, { strokeDashoffset: [full, off] }, { type: 'spring', bounce: 0.28, duration: 1.6, delay: 0.25 });
  });
}

// --- Count-up numbers: animates the single number inside text such as "₱300,000" or "42%".
export function countUp(root, sel = '.kpi .value, [data-countup]') {
  for (const el of root.querySelectorAll(sel)) {
    const text = el.textContent.trim();
    const m = /^([^\d-]*)(-?[\d,]+(?:\.\d+)?)([^\d]*)$/.exec(text);
    if (!m) continue;
    const target = parseFloat(m[2].replace(/,/g, ''));
    if (!Number.isFinite(target) || target === 0) continue;
    const decimals = (m[2].split('.')[1] || '').length;
    const fmt = new Intl.NumberFormat('en-PH', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    if (reducedMotion()) continue;
    const mo = M();
    if (mo) {
      // Counts once the number is on screen; screen readers get the real value straight away.
      el.setAttribute('aria-label', text);
      el.textContent = m[1] + fmt.format(0) + m[3];
      mo.inView(el, () => {
        mo.animate(0, target, { duration: 1.1 + Math.min(0.7, Math.log10(Math.abs(target) + 1) * 0.12), ease: [0.16, 1, 0.3, 1],
          onUpdate: (v) => { el.textContent = m[1] + fmt.format(v) + m[3]; },
          onComplete: () => { el.textContent = text; el.removeAttribute('aria-label'); } });
      });
      continue;
    }
    const t0 = performance.now(), dur = 900 + Math.min(600, Math.log10(Math.abs(target) + 1) * 120);
    const step = (t) => {
      const p = Math.min(1, (t - t0) / dur);
      const e = 1 - Math.pow(1 - p, 4);
      el.textContent = m[1] + fmt.format(target * e) + m[3];
      if (p < 1) requestAnimationFrame(step);
      else el.textContent = text;
    };
    requestAnimationFrame(step);
  }
}

// --- Thin progress bar at the top while the app talks to the server.
let active = 0, showTimer = null;
function bar() {
  let b = document.getElementById('topbar');
  if (!b) { b = document.createElement('div'); b.id = 'topbar'; b.innerHTML = '<i></i>'; document.body.append(b); }
  return b;
}
export function loadStart() {
  active++;
  if (active === 1) {
    clearTimeout(showTimer);
    showTimer = setTimeout(() => { const b = bar(); b.className = 'run'; }, 150);
  }
}
export function loadEnd() {
  active = Math.max(0, active - 1);
  if (active) return;
  clearTimeout(showTimer);
  const b = document.getElementById('topbar');
  if (b && b.className === 'run') { b.className = 'done'; setTimeout(() => { if (!active) b.className = ''; }, 450); }
}

// --- Skeleton placeholders shown while a page loads.
export function skeleton() {
  const line = (w) => `<span class="sk" style="width:${w}"></span>`;
  return `<div class="skeleton" aria-label="Loading" role="status">
    <div class="sk-head">${line('220px')}${line('120px')}</div>
    <div class="kpis">${('<div class="kpi">' + line('55%') + line('75%') + line('45%') + '</div>').repeat(4)}</div>
    <div class="card">${[90, 70, 82, 64, 76].map((w) => `<div class="sk-row">${line('28px')}${line(w + '%')}</div>`).join('')}</div></div>`;
}

// --- Confetti in the Sellora colours, for won deals and recorded sales.
const COLORS = ['#0b1758', '#3c0f90', '#e9ae16', '#f5c84c', '#6a3fd0', '#ffffff'];
export function confetti({ count = 170, duration = 2600 } = {}) {
  if (reducedMotion()) return;
  const c = document.createElement('canvas');
  c.className = 'confetti';
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  c.width = innerWidth * dpr; c.height = innerHeight * dpr;
  document.body.append(c);
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  const parts = Array.from({ length: count }, (_, i) => {
    const fromLeft = i % 2 === 0;
    return {
      x: fromLeft ? -10 : innerWidth + 10, y: innerHeight * (0.55 + Math.random() * 0.35),
      vx: (fromLeft ? 1 : -1) * (6 + Math.random() * 9), vy: -(10 + Math.random() * 12),
      w: 6 + Math.random() * 7, h: 8 + Math.random() * 10, r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.35,
      color: COLORS[i % COLORS.length], shape: i % 5 === 0 ? 'circle' : 'rect',
    };
  });
  const t0 = performance.now();
  const frame = (t) => {
    const k = (t - t0) / duration;
    g.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of parts) {
      p.vy += 0.38; p.vx *= 0.985; p.vy *= 0.99;
      p.x += p.vx; p.y += p.vy; p.r += p.vr;
      g.save();
      g.globalAlpha = Math.max(0, 1 - Math.max(0, k - 0.7) / 0.3);
      g.translate(p.x, p.y); g.rotate(p.r);
      g.fillStyle = p.color;
      if (p.color === '#ffffff') { g.strokeStyle = '#e9ae16'; g.lineWidth = 1; }
      if (p.shape === 'circle') { g.beginPath(); g.arc(0, 0, p.w / 2, 0, Math.PI * 2); g.fill(); }
      else { g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)) + 2); if (p.color === '#ffffff') g.strokeRect(-p.w / 2, -p.h / 2, p.w, p.h); }
      g.restore();
    }
    if (k < 1) requestAnimationFrame(frame); else c.remove();
  };
  requestAnimationFrame(frame);
}

// Ring meter (0–100%), drawn with SVG; the arc sweeps in on load.
export function ring(pct, { size = 112, stroke = 10, label = '', sub = '' } = {}) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, pct || 0));
  return `<div class="ring" style="width:${size}px;height:${size}px" role="img" aria-label="${Math.round(p)}% ${label}">
    <svg viewBox="0 0 ${size} ${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}" class="ring-track"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}" class="ring-fill" stroke-dasharray="${c}" style="--c:${c};--off:${c * (1 - p / 100)}"/></svg>
    <div class="ring-text"><b data-countup>${Math.round(p)}%</b><small>${sub}</small></div></div>`;
}

// --- Dialogs (modals, the search palette): the backdrop fades by CSS; the panel springs in.
export function layerIn(wrap, panel, { y = 26, scale = 0.94 } = {}) {
  requestAnimationFrame(() => wrap.classList.add('show'));
  const m = M();
  if (!m || !panel) return;
  panel.classList.add('m');
  m.animate(panel, { opacity: [0, 1], y: [y, 0], scale: [scale, 1] }, { type: 'spring', bounce: 0.3, duration: 0.5, opacity: { duration: 0.18 } });
}
export function layerOut(wrap, panel, done) {
  wrap.classList.remove('show'); wrap.classList.add('hide');
  const m = M();
  if (!m || !panel) return void setTimeout(done, 180);
  m.animate(panel, { opacity: 0, y: 10, scale: 0.97 }, { duration: 0.16, ease: 'easeIn' }).then(done);
}

// --- Toasts bounce in from the side, then fold away so the others glide down into place.
export function toastIn(t) {
  const m = M();
  if (!m) return;
  t.classList.add('m');
  t.dataset.layout = '';
  m.animate(t, { opacity: [0, 1], x: [70, 0], scale: [0.9, 1] }, { type: 'spring', bounce: 0.38, duration: 0.6, opacity: { duration: 0.2 } });
}
export function toastOut(t, done) {
  const m = M();
  if (!m) { t.classList.add('out'); return void setTimeout(done, 260); }
  // Slide out on transform and opacity, then let the remaining toasts close the gap with a layout animation.
  const box = t.parentElement;
  m.animate(t, { opacity: 0, x: 48, scale: 0.96 }, { duration: 0.2, ease: 'easeIn' })
    .then(() => (box?.isConnected ? m.animateLayout(box, done, { type: 'spring', visualDuration: 0.3, bounce: 0.15 }) : done()));
}

// --- A deal card that just landed in a new column pops in with a gold glow.
export function landed(el) {
  const m = M();
  if (!el || !m) return;
  el.classList.add('landed');
  m.animate(el, { scale: [0.82, 1], opacity: [0, 1] }, { scale: { type: 'spring', bounce: 0.4, visualDuration: 0.35 }, opacity: { duration: 0.2 } })
    .then(() => unstyle(el));
  setTimeout(() => el.classList.remove('landed'), 1600);
}

// --- Tactile press: buttons, nav links, cards and tiles dip under the pointer and spring back.
const PRESS = '.btn, .icon-btn, .search-trigger, .side nav a, .deal-card, .kpi, .tabs a, .tabs button, .pal-item, .avatar-btn';
let pressBound = false;
export function pressFx() {
  if (pressBound) return;
  pressBound = true;
  document.addEventListener('pointerdown', (e) => {
    const m = M();
    const el = m && e.button === 0 && e.target.closest(PRESS);
    if (!el || el.disabled) return;
    const big = el.offsetWidth > 160;
    m.animate(el, { scale: big ? 0.985 : 0.95 }, SNAPPY);
    const up = () => {
      removeEventListener('pointerup', up); removeEventListener('pointercancel', up); removeEventListener('dragstart', up);
      m.animate(el, { scale: 1 }, { type: 'spring', stiffness: 520, damping: 14 }).then(() => { el.style.transform = ''; });
    };
    addEventListener('pointerup', up); addEventListener('pointercancel', up); addEventListener('dragstart', up);
  }, { passive: true });
}

// --- Sidebar: one highlight glides between pages on a spring instead of jumping.
export function glide(nav, instant = false) {
  const g = nav?.querySelector('.nav-glider');
  if (!g) return;
  const m = M(), a = nav.querySelector('a.active');
  nav.classList.toggle('glide', !!m);
  if (!m) return;
  if (!a) { g.style.opacity = '0'; return; }
  // Links share one height, so only the position animates; size is set directly.
  g.style.left = g.style.right = a.offsetLeft + 'px';
  g.style.height = a.offsetHeight + 'px';
  const to = { y: a.offsetTop, opacity: 1 };
  if (instant || !g.dataset.ready) { g.dataset.ready = '1'; m.animate(g, to, { duration: 0 }); return; }
  m.animate(g, to, { type: 'spring', stiffness: 380, damping: 30 });
}

// --- Banner spotlight: a soft gold light follows the pointer and the art leans gently toward it.
export function heroFx(root) {
  const m = M();
  if (!m || matchMedia('(hover: none)').matches) return;
  for (const hero of root.querySelectorAll('.hero')) {
    const spot = document.createElement('i');
    spot.className = 'hero-spot';
    spot.setAttribute('aria-hidden', 'true');
    hero.prepend(spot);
    const art = hero.querySelector('.hero-ring, .banner-art');
    // Spring motion values: pointer events only set targets; Motion renders once per frame.
    const follow = { stiffness: 120, damping: 20, mass: 0.6 };
    const sx = m.springValue(0, follow), sy = m.springValue(0, follow);
    m.styleEffect(spot, { x: sx, y: sy });
    const ax = m.springValue(0, follow), ay = m.springValue(0, follow), ar = m.springValue(0, follow);
    if (art) m.styleEffect(art, { x: ax, y: ay, rotate: ar });
    let r = null;
    const forget = () => { r = null; };
    hero.addEventListener('pointerenter', () => {
      r = hero.getBoundingClientRect();
      addEventListener('scroll', forget, { passive: true });
      m.animate(spot, { opacity: 1 }, { duration: 0.4 });
    });
    hero.addEventListener('pointermove', (e) => {
      r ||= hero.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      sx.set(x - 210); sy.set(y - 210);
      if (!art) return;
      const px = x / r.width - 0.5, py = y / r.height - 0.5;
      ax.set(px * -14); ay.set(py * -10); ar.set(px * 3);
    });
    hero.addEventListener('pointerleave', () => {
      removeEventListener('scroll', forget);
      m.animate(spot, { opacity: 0 }, { duration: 0.5 });
      ax.set(0); ay.set(0); ar.set(0);
    });
  }
}

// --- Login background: the glow orbs wander to random spots. Each new target is set before the
// spring settles, so the orbs keep drifting in smooth curves instead of stopping and starting.
export function wander(box) {
  const m = M();
  if (!box || !m) return;
  box.classList.add('m');
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  // Soft, critically damped springs: an unhurried drift with no bounce.
  const drift = { stiffness: 1, damping: 2 };
  for (const el of box.children) {
    const x = m.springValue(0, drift), y = m.springValue(0, drift), scale = m.springValue(1, { stiffness: 1.2, damping: 2.2 });
    m.styleEffect(el, { x, y, scale });
    // A random walk across the screen: each step goes a short way in a random direction from
    // the last target, kept inside the window, so the orb stays visible and never races.
    const homeX = el.offsetLeft + el.offsetWidth / 2, homeY = el.offsetTop + el.offsetHeight / 2;
    let tx = clamp(homeX, innerWidth * 0.08, innerWidth * 0.92), ty = clamp(homeY, innerHeight * 0.08, innerHeight * 0.92);
    const next = () => {
      if (!box.isConnected) return;
      const step = rand(0.12, 0.3) * Math.min(innerWidth, innerHeight), angle = rand(0, Math.PI * 2);
      tx = clamp(tx + Math.cos(angle) * step, innerWidth * 0.08, innerWidth * 0.92);
      ty = clamp(ty + Math.sin(angle) * step, innerHeight * 0.08, innerHeight * 0.92);
      x.set(tx - homeX); y.set(ty - homeY);
      scale.set(rand(0.8, 1.3));
      setTimeout(next, rand(3500, 6500));
    };
    setTimeout(next, rand(0, 1200));
  }
}

export const greeting = () => {
  const h = new Date(Date.now() + 8 * 3600e3).getUTCHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
};
export const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
