// End-to-end API tests: tenant separation, role permissions, dialer rules, pipeline rules.
// Run with: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sellora-test-'));
process.env.DATA_DIR = dir;
process.env.SELLORA_ENV = 'test';

const { openDb, insert } = await import('../server/db.js');
const { createApp } = await import('../server/app.js');
const { createTenant } = await import('../server/settings.js');
const { hashPassword } = await import('../server/auth.js');
const { normalizePH } = await import('../server/phone.js');

let server, base;
const PW = 'Test-password-123';

function addUser(tenant, email, role, extra = {}) {
  const t = new Date().toISOString();
  return insert('users', { tenant_id: tenant, name: email.split('@')[0], email, role, password_hash: hashPassword(PW), active: 1, created_at: t, updated_at: t, ...extra });
}

class Client {
  constructor() { this.cookie = ''; }
  async req(method, url, body, headers = { 'X-Sellora': '1' }) {
    const res = await fetch(base + url, {
      method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}), Cookie: this.cookie }, body: body ? JSON.stringify(body) : undefined,
    });
    const sc = res.headers.get('set-cookie');
    if (sc) this.cookie = sc.split(';')[0];
    const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
    return { status: res.status, data };
  }
  get(u) { return this.req('GET', u); }
  post(u, b = {}) { return this.req('POST', u, b); }
  patch(u, b = {}) { return this.req('PATCH', u, b); }
  put(u, b = {}) { return this.req('PUT', u, b); }
  async login(email) { const r = await this.post('/api/auth/login', { email, password: PW }); assert.equal(r.status, 200, JSON.stringify(r.data)); return this; }
}

const U = {};
let A, B, productA, productB;

before(async () => {
  openDb(path.join(dir, 'test.db'));
  A = createTenant('Alpha Co', 'alpha');
  B = createTenant('Beta Co', 'beta');
  const t = new Date().toISOString();
  productA = insert('products', { tenant_id: A, name: 'Eduvia', developer_team: 'BHAGOH Dev', price: 100000, created_at: t, updated_at: t });
  productB = insert('products', { tenant_id: B, name: 'Other', price: 5000, created_at: t, updated_at: t });
  addUser(A, 'owner@a.test', 'owner');
  addUser(A, 'agent1@a.test', 'agent');
  addUser(A, 'agent2@a.test', 'agent');
  addUser(A, 'viewer@a.test', 'viewer');
  addUser(A, 'admin@a.test', 'admin');
  addUser(A, 'manager@a.test', 'manager');
  addUser(A, 'partner@a.test', 'partner');
  addUser(B, 'owner@b.test', 'owner');
  server = createApp();
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const e of ['owner@a.test', 'agent1@a.test', 'agent2@a.test', 'viewer@a.test', 'admin@a.test', 'manager@a.test', 'partner@a.test', 'owner@b.test']) U[e.split('.')[0]] = await new Client().login(e);
  // Calling hours open all day for predictable tests.
  for (const o of [U['owner@a'], U['owner@b']]) {
    const r = await o.put('/api/settings', { calling_hours: { start: '00:00', end: '23:59', days: [0, 1, 2, 3, 4, 5, 6] } });
    assert.equal(r.status, 200);
  }
});

after(() => { server?.close(); });

test('Philippine number normalisation', () => {
  assert.equal(normalizePH('0917 123 4567').number, '+639171234567');
  assert.equal(normalizePH('+63 917-123-4567').number, '+639171234567');
  assert.equal(normalizePH('639171234567').number, '+639171234567');
  assert.equal(normalizePH('9171234567').number, '+639171234567');
  assert.equal(normalizePH('(02) 8123 4567').type, 'landline');
  assert.equal(normalizePH('12345').valid, false);
});

test('requests without the CSRF header are refused', async () => {
  const r = await U['owner@a'].req('POST', '/api/leads', { name: 'x' }, {});
  assert.equal(r.status, 403);
});

test('tenant separation: a user from one company cannot see another company’s data', async () => {
  const b = await U['owner@b'].post('/api/leads', { name: 'Beta Lead', mobile: '09170000001', product_id: productB, source: 'Website', mode: 'quick' });
  assert.equal(b.status, 200);
  const a = U['owner@a'];
  assert.equal((await a.get('/api/leads/' + b.data.id)).status, 404);
  assert.equal((await a.patch('/api/leads/' + b.data.id, { name: 'hacked' })).status, 404);
  assert.equal((await a.get('/api/leads?all=1')).data.items.some((l) => l.id === b.data.id), false);
  // Same number is not a duplicate across tenants.
  const dupOther = await a.post('/api/leads', { name: 'Alpha Lead', mobile: '09170000001', product_id: productA, source: 'Website' });
  assert.equal(dupOther.status, 200);
  // Product of another tenant cannot be used.
  const bad = await a.post('/api/leads', { name: 'X', mobile: '09170000099', product_id: productB, source: 'Website' });
  assert.equal(bad.status, 400);
  const exp = await a.get('/api/export/leads');
  assert.ok(!String(exp.data).includes('Beta Lead'));
});

test('duplicate check by mobile in any format', async () => {
  const a = U['owner@a'];
  const r1 = await a.post('/api/leads', { name: 'Dup One', mobile: '0918 555 0001', product_id: productA, source: 'Referral' });
  assert.equal(r1.status, 200);
  const r2 = await a.post('/api/leads', { name: 'Dup Two', mobile: '+639185550001', product_id: productA, source: 'Referral' });
  assert.equal(r2.status, 409);
  assert.equal(r2.data.duplicate.id, r1.data.id);
});

test('role permissions are enforced on the server', async () => {
  // Only the Owner edits prices.
  for (const who of ['agent1@a', 'manager@a', 'admin@a', 'viewer@a']) {
    assert.equal((await U[who].patch('/api/products/' + productA, { price: 1 })).status, 403, who);
  }
  assert.equal((await U['owner@a'].patch('/api/products/' + productA, { price: 100000 })).status, 200);
  // Agents see only their own leads.
  const own = await U['agent1@a'].post('/api/leads', { name: 'Agent1 Lead', mobile: '09181110001', product_id: productA, source: 'Walk-in' });
  assert.equal(own.status, 200);
  assert.equal((await U['agent2@a'].get('/api/leads/' + own.data.id)).status, 404);
  assert.equal((await U['manager@a'].get('/api/leads/' + own.data.id)).status, 200);
  // Nobody but the Owner deletes or exports.
  assert.equal((await U['agent1@a'].post('/api/archive/lead/' + own.data.id)).status, 403);
  assert.equal((await U['manager@a'].post('/api/archive/lead/' + own.data.id)).status, 403);
  assert.equal((await U['manager@a'].get('/api/export/leads')).status, 403);
  assert.equal((await U['admin@a'].get('/api/settings')).status, 403);
  // Viewer is read-only.
  assert.equal((await U['viewer@a'].post('/api/leads', { name: 'V', mobile: '09181110002', product_id: productA, source: 'Walk-in' })).status, 403);
  assert.equal((await U['viewer@a'].get('/api/dashboard')).status, 200);
  assert.equal((await U['viewer@a'].get('/api/leads')).status, 403);
  // Partner sees only their own referrals.
  const ref = await U['partner@a'].post('/api/leads', { name: 'Referral', mobile: '09181110003', product_id: productA, source: 'x' });
  assert.equal(ref.status, 200);
  const pl = await U['partner@a'].get('/api/leads?all=1');
  assert.deepEqual(pl.data.items.map((l) => l.id), [ref.data.id]);
  assert.equal(pl.data.items[0].source, 'Legacy Builder agent');
  assert.equal((await U['partner@a'].get('/api/deals')).status, 403);
  // Archive is a soft delete the Owner can restore.
  assert.equal((await U['owner@a'].post('/api/archive/lead/' + own.data.id)).status, 200);
  assert.equal((await U['agent1@a'].get('/api/leads/' + own.data.id)).status, 404);
  assert.equal((await U['owner@a'].post('/api/restore/lead/' + own.data.id)).status, 200);
});

test('Do-Not-Call blocks the dialer', async () => {
  const a = U['agent1@a'];
  const l = await a.post('/api/leads', { name: 'No Calls', mobile: '09182220001', product_id: productA, source: 'Website' });
  assert.equal((await a.post('/api/dnc', { number: '0918 222 0001' })).status, 200);
  const r = await a.post('/api/calls', { lead_id: l.data.id });
  assert.equal(r.status, 403);
});

test('no answer retries up to 3 tries, then the lead is unreachable and an SMS is queued', async () => {
  const a = U['agent1@a'];
  const l = await a.post('/api/leads', { name: 'Never Answers', mobile: '09183330001', product_id: productA, source: 'Website' });
  for (let i = 1; i <= 3; i++) {
    const c = await a.post('/api/calls', { lead_id: l.data.id });
    assert.equal(c.status, 200, JSON.stringify(c.data));
    const d = await a.post(`/api/calls/${c.data.call_id}/disposition`, { code: 'no_answer' });
    assert.equal(d.status, 200, JSON.stringify(d.data));
    const lead = (await a.get('/api/leads/' + l.data.id)).data.lead;
    assert.equal(lead.attempts, i);
    assert.equal(lead.status, i < 3 ? 'retry' : 'unreachable');
    if (i === 3) assert.ok(d.data.sms);
  }
});

test('a call must get an outcome before the next one', async () => {
  const a = U['agent2@a'];
  const l1 = await a.post('/api/leads', { name: 'First', mobile: '09184440001', product_id: productA, source: 'Website' });
  const l2 = await a.post('/api/leads', { name: 'Second', mobile: '09184440002', product_id: productA, source: 'Website' });
  const c1 = await a.post('/api/calls', { lead_id: l1.data.id });
  assert.equal(c1.status, 200);
  assert.equal((await a.post('/api/calls', { lead_id: l2.data.id })).status, 409);
  assert.equal((await a.post(`/api/calls/${c1.data.call_id}/disposition`, { code: 'callback' })).status, 400); // needs a time
  const cb = new Date(Date.now() + 3600e3).toISOString();
  assert.equal((await a.post(`/api/calls/${c1.data.call_id}/disposition`, { code: 'callback', callback_at: cb })).status, 200);
  const lead = (await a.get('/api/leads/' + l1.data.id)).data.lead;
  assert.equal(lead.status, 'callback');
});

test('Interested creates a deal in Qualified with a follow-up task', async () => {
  const a = U['agent1@a'];
  const l = await a.post('/api/leads', { name: 'Keen Buyer', company_name: 'Keen School', mobile: '09185559999', product_id: productA, source: 'Referral' });
  const c = await a.post('/api/calls', { lead_id: l.data.id });
  const d = await a.post(`/api/calls/${c.data.call_id}/disposition`, { code: 'interested', budget: '200k' });
  assert.equal(d.status, 200, JSON.stringify(d.data));
  const deal = (await a.get('/api/deals/' + d.data.deal_id)).data;
  assert.equal(deal.deal.stage, 'qualified');
  assert.equal(deal.deal.value, 100000);
  assert.ok(deal.activities.some((x) => x.type === 'task'));
  assert.equal((await U['agent2@a'].get('/api/deals/' + d.data.deal_id)).status, 404);
});

test('deals need a next step, and stage gates are enforced', async () => {
  const a = U['agent1@a'];
  const co = await a.post('/api/companies', { name: 'Gate Test Co' });
  const bad = await a.post('/api/deals', { title: 'X', company_id: co.data.id, source: 'Referral', lines: [{ product_id: productA }] });
  assert.equal(bad.status, 400);
  const ok = await a.post('/api/deals', { title: 'Gate deal', company_id: co.data.id, source: 'Referral', next_step: 'Call', next_step_due: new Date().toISOString(), lines: [{ product_id: productA, quantity: 2 }] });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const id = ok.data.id;
  const q = await a.post(`/api/deals/${id}/stage`, { stage: 'qualified' });
  assert.equal(q.status, 400);
  assert.deepEqual(q.data.missing, ['Budget', 'Decision maker', 'Timeline']);
  await a.patch('/api/deals/' + id, { budget: '₱200k', decision_maker: 'Principal', timeline: 'June' });
  assert.equal((await a.post(`/api/deals/${id}/stage`, { stage: 'qualified' })).status, 200);
  assert.equal((await a.patch('/api/deals/' + id, { next_step: '' })).status, 400);
  assert.equal((await a.post(`/api/deals/${id}/stage`, { stage: 'won' })).status, 400);
  assert.equal((await a.post(`/api/deals/${id}/stage`, { stage: 'lost' })).status, 400); // needs reason
  assert.equal((await a.post(`/api/deals/${id}/stage`, { stage: 'lost', lost_reason: 'Price' })).status, 200);
  // Every stage change is in the audit log.
  const audit = await U['owner@a'].get(`/api/audit?entity=deal&entity_id=${id}`);
  assert.ok(audit.data.items.some((x) => x.field === 'stage' && x.old_value === 'qualified' && x.new_value === 'lost'));
});

test('agents cannot type their own price, and discounts above their limit need approval', async () => {
  const a = U['agent1@a'];
  const co = await a.post('/api/companies', { name: 'Discount Co' });
  const d = await a.post('/api/deals', { title: 'Disc', company_id: co.data.id, source: 'Referral', next_step: 'Call', next_step_due: new Date().toISOString(), lines: [{ product_id: productA, unit_price: 1, discount_pct: 15 }] });
  const deal = (await a.get('/api/deals/' + d.data.id)).data;
  assert.equal(deal.lines[0].unit_price, 100000);
  assert.equal(deal.deal.discount_status, 'pending');
  assert.equal((await U['manager@a'].post(`/api/deals/${d.data.id}/discount`, { approve: true })).status, 403); // 15% > manager 10%
  assert.equal((await U['owner@a'].post(`/api/deals/${d.data.id}/discount`, { approve: true })).status, 200);
});

test('record a sale: agent sales wait for a payment check; Won queues TaskIQ and invoice', async () => {
  const r = await U['agent1@a'].post('/api/sales', { company: { name: 'Walk-in Store' }, contact: { name: 'Buyer', mobile: '09186660001' }, lines: [{ product_id: productA, quantity: 1 }], source: 'Walk-in', payment_status: 'paid', payment_method: 'GCash' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.verified, false);
  assert.equal(r.data.total, 112000);
  assert.equal((await U['agent1@a'].post(`/api/sales/${r.data.id}/verify`)).status, 403);
  assert.equal((await U['admin@a'].post(`/api/sales/${r.data.id}/verify`)).status, 200);
  const out = await U['owner@a'].get('/api/outbox');
  assert.ok(out.data.some((m) => m.target === 'taskiq'));
  assert.ok(out.data.some((m) => m.target === 'accounting'));
});

test('disabling a user reassigns their leads and deals in one step', async () => {
  const leads = (await U['owner@a'].get('/api/leads?all=1&owner=' + 3 + '&limit=200')).data.items.length;
  const r = await U['owner@a'].post('/api/users/3/disable', { reassign_to: 2 });
  assert.equal(r.status, 200);
  assert.equal(r.data.leads, leads);
  assert.equal((await U['agent2@a'].get('/api/auth/me')).status, 401);
});

test('public web form records consent', async () => {
  const res = await fetch(base + '/f/alpha', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ name: 'Form Person', mobile: '09187770001', consent: '1' }) });
  assert.equal(res.status, 200);
  const l = (await U['owner@a'].get('/api/leads?q=Form%20Person')).data.items[0];
  assert.equal(l.consent, 1);
  assert.match(l.consent_source, /Web form/);
  const noConsent = await fetch(base + '/f/alpha', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ name: 'No Consent', mobile: '09187770002' }) });
  assert.equal(noConsent.status, 400);
});

test('callbacks found together become one notification per person, not one each', async () => {
  const { callbackReminders } = await import('../server/jobs.js');
  const { all, get } = await import('../server/db.js');
  const id = (email) => get('SELECT id FROM users WHERE email=?', email).id;
  const a1 = id('agent1@a.test'), a2 = id('agent2@a.test'), owner = id('owner@a.test');
  const count = (uid, kind) => get('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND kind=?', uid, kind).n;
  const latest = (uid, kind) => get('SELECT text FROM notifications WHERE user_id=? AND kind=? ORDER BY id DESC LIMIT 1', uid, kind)?.text;
  const before = { a1: count(a1, 'callback'), a2: count(a2, 'callback'), late: count(owner, 'late_callback') };
  const t = new Date().toISOString();
  const soon = new Date(Date.now() + 5 * 60e3).toISOString();
  const longAgo = new Date(Date.now() - 2 * 3600e3).toISOString();
  for (const who of ['Rico', 'Bea', 'Carlo']) insert('activities', { tenant_id: A, type: 'call', subject: `Call ${who}`, owner_id: a1, due_at: soon, created_at: t, updated_at: t });
  insert('activities', { tenant_id: A, type: 'call', subject: 'Call Joy', owner_id: a2, due_at: soon, created_at: t, updated_at: t });
  for (const who of ['Mark', 'Ana']) insert('activities', { tenant_id: A, type: 'call', subject: `Call ${who}`, owner_id: a1, due_at: longAgo, reminded: 1, created_at: t, updated_at: t });

  callbackReminders();

  assert.equal(count(a1, 'callback') - before.a1, 1, 'agent 1 gets one reminder for all their callbacks');
  assert.match(latest(a1, 'callback'), /^\d+ callbacks in the next 10 minutes: /);
  assert.equal(count(a2, 'callback') - before.a2, 1);
  assert.equal(count(owner, 'late_callback') - before.late, 1, 'the owner gets one alert for all late callbacks');
  assert.match(latest(owner, 'late_callback'), /^\d+ callbacks are more than 1 hour late: /);
  // Running again finds nothing new: each callback is reminded and escalated once.
  callbackReminders();
  assert.equal(count(a1, 'callback') - before.a1, 1);
  assert.equal(count(owner, 'late_callback') - before.late, 1);
  assert.equal(all("SELECT id FROM activities WHERE tenant_id=? AND type='call' AND due_at=? AND reminded=0", A, soon).length, 0);
});
