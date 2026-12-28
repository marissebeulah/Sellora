// Online demo mode: visitors must never share data. Runs the real server.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sellora-demo-test-'));
const port = 39000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}`;
const env = { ...process.env, DEMO_MODE: '1', DATA_DIR: dir, PORT: String(port), SELLORA_ENV: 'dev' };
let server;

class Visitor {
  constructor() { this.jar = new Map(); }
  cookies() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  async call(method, url, body) {
    const res = await fetch(base + url, {
      method, headers: { 'X-Sellora': '1', 'Content-Type': 'application/json', Cookie: this.cookies() }, body: body ? JSON.stringify(body) : undefined,
    });
    for (const line of res.headers.getSetCookie()) { const [, k, v] = /^([^=]+)=([^;]*)/.exec(line); this.jar.set(k, v); }
    return { status: res.status, data: await res.json().catch(() => null) };
  }
  login(who = 'owner') { return this.call('POST', '/api/auth/login', { email: `${who}@beulah.local`, password: 'Sellora-demo-2026' }); }
}

before(async () => {
  execFileSync(process.execPath, ['server/seed.js', '--demo', '--reset'], { env, stdio: 'ignore' });
  server = spawn(process.execPath, ['server/index.js'], { env, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    if (await fetch(base).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('The demo server did not start.');
});
after(async () => {
  const gone = new Promise((r) => server.once('exit', r));
  server.kill();
  await gone;
  fs.rmSync(dir, { recursive: true, force: true });
});

test('one visitor\'s leads and settings are invisible to another', async () => {
  const a = new Visitor(), b = new Visitor();
  assert.equal((await a.login()).status, 200);
  assert.equal((await b.login()).status, 200);
  const [product] = [(await a.call('GET', '/api/products')).data].flatMap((d) => d.items ?? d);
  const made = await a.call('POST', '/api/leads', { name: 'Only For A', mobile: '09170009999', source: 'Website', product_id: product.id });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  assert.match(JSON.stringify((await a.call('GET', '/api/leads?q=Only%20For%20A')).data), /Only For A/);
  assert.doesNotMatch(JSON.stringify((await b.call('GET', '/api/leads?q=Only%20For%20A')).data), /Only For A/);
});

test('changing a password locks nobody else out, and sessions do not cross over', async () => {
  const a = new Visitor(), b = new Visitor();
  await a.login();
  assert.equal((await a.call('POST', '/api/auth/password', { current: 'Sellora-demo-2026', password: 'Another-pass-778' })).status, 200);
  assert.equal((await b.login()).status, 200);
  b.jar.set('sid', a.jar.get('sid'));
  assert.equal((await b.call('GET', '/api/auth/me')).status, 401);
});

test('sample phone numbers use the unassigned block, and the dialer is open at any hour', async () => {
  const a = new Visitor();
  await a.login();
  const leads = (await a.call('GET', '/api/leads?limit=100')).data.items;
  assert.ok(leads.length > 10);
  for (const l of leads) assert.match(l.mobile, /^\+63917000\d{4}$/);
  const me = (await a.call('GET', '/api/auth/me')).data;
  assert.equal(me.env, 'demo');
  assert.equal(me.settings.calling_hours.days.length, 7);
});
