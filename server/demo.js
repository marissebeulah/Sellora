// Online demo mode (DEMO_MODE=1): every visitor gets a private, throwaway copy of the
// sample database, so nobody can see or change what another visitor does.
//
// After the sample data is loaded, a snapshot is taken. The first API request from a
// browser copies it and ties the copy to a random cookie; db.js then uses that copy for
// the rest of the request. Without DEMO_MODE=1 nothing in this file has any effect.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { DatabaseSync } from 'node:sqlite';

export const DEMO = process.env.DEMO_MODE === '1';

const MAX_COPIES = 80;
const IDLE_MS = 2 * 3600e3;
const NEW_PER_HOUR = 40;

const context = new AsyncLocalStorage();
const copies = new Map(); // cookie id -> copy
const created = new Map(); // ip -> { count, resetAt }
let snapshot = null;

// The visitor's copy for the current request, or null outside demo mode. A copy that was
// cleared away counts as null: its sessions are gone, so the visitor is signed out.
export function demoCopy() {
  const c = context.getStore();
  return c && !c.closed ? c : null;
}

export const demoId = () => context.getStore()?.id ?? '';

export function takeSnapshot(db) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sellora-demo-'));
  snapshot = path.join(dir, 'snapshot.db');
  db.exec(`VACUUM INTO '${snapshot.replaceAll("'", "''")}'`);
  setInterval(() => {
    const now = Date.now();
    for (const c of copies.values()) if (c.usedAt < now - IDLE_MS) remove(c);
    for (const [ip, r] of created) if (r.resetAt < now) created.delete(ip);
  }, 5 * 60e3).unref();
}

function remove(c) {
  copies.delete(c.id);
  c.closed = true;
  c.db.close();
  fs.rmSync(c.file, { force: true });
}

function open(id, ip) {
  const now = Date.now();
  const existing = copies.get(id);
  if (existing) { existing.usedAt = now; return existing; }
  let r = created.get(ip);
  if (!r || r.resetAt < now) created.set(ip, (r = { count: 0, resetAt: now + 3600e3 }));
  if (r.count >= NEW_PER_HOUR) return null;
  r.count++;
  if (copies.size >= MAX_COPIES) remove([...copies.values()].reduce((a, b) => (a.usedAt <= b.usedAt ? a : b)));
  const file = path.join(path.dirname(snapshot), `${crypto.randomUUID()}.db`);
  fs.copyFileSync(snapshot, file);
  const db = new DatabaseSync(file);
  // Throwaway data: no journal files, and a small cache so many copies fit in memory.
  db.exec('PRAGMA journal_mode=MEMORY; PRAGMA synchronous=OFF; PRAGMA cache_size=-512; PRAGMA foreign_keys=ON;');
  const c = { id, file, db, cache: new Map(), cols: {}, usedAt: now, closed: false };
  copies.set(id, c);
  return c;
}

// Runs a request inside the visitor's copy. Pages and scripts only receive the cookie.
export function withDemoCopy(req, res, ip, handle) {
  res.setHeader('X-Robots-Tag', 'noindex');
  let id = /(?:^|;\s*)demo=([a-f0-9]{32})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
  if (!id) {
    id = crypto.randomBytes(16).toString('hex');
    const secure = String(req.headers['x-forwarded-proto'] || '').startsWith('https') ? '; Secure' : '';
    res.appendHeader('Set-Cookie', `demo=${id}; Path=/; HttpOnly; SameSite=Lax${secure}`);
  }
  if (!/^\/(api|f)\//.test(req.url)) return handle();
  const copy = open(id, ip);
  if (!copy) {
    res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ error: 'The demo was opened too many times from this network. Please try again in an hour.' }));
  }
  return context.run(copy, handle);
}
