// Thin data layer over Node's built-in SQLite. Kept small on purpose so it can be
// swapped for PostgreSQL later without touching route code (SQL is plain ANSI where possible).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { demoCopy } from './demo.js';

let main; // { db, cache: prepared statements, cols: column names per table }
let depth = 0;

// The open database. In the online demo each visitor has a private copy (see demo.js).
export const scope = () => demoCopy() || main;

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  db.exec(fs.readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  main = { db, cache: new Map(), cols: {} };
  return db;
}

export const handle = () => scope().db;

const clean = (p) => p.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v));

function stmt(sql) {
  const { db, cache } = scope();
  let s = cache.get(sql);
  if (!s) {
    if (cache.size > 800) cache.clear();
    s = db.prepare(sql);
    cache.set(sql, s);
  }
  return s;
}

export const all = (sql, ...p) => stmt(sql).all(...clean(p));
export const get = (sql, ...p) => stmt(sql).get(...clean(p));
export const run = (sql, ...p) => stmt(sql).run(...clean(p));

export function tx(fn) {
  if (depth > 0) return fn();
  const { db } = scope();
  depth++;
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    depth--;
  }
}

export function columns(table) {
  const { cols } = scope();
  return (cols[table] ??= new Set(all(`PRAGMA table_info(${table})`).map((c) => c.name)));
}

// Table names always come from code, never from user input. Column names are filtered
// against the real table so request bodies cannot inject columns.
export function insert(table, obj) {
  const c = columns(table);
  const keys = Object.keys(obj).filter((k) => c.has(k) && obj[k] !== undefined);
  const r = run(
    `INSERT INTO ${table}(${keys.join(',')}) VALUES(${keys.map(() => '?').join(',')})`,
    ...keys.map((k) => obj[k])
  );
  return Number(r.lastInsertRowid);
}

export function update(table, tenantId, id, obj) {
  const c = columns(table);
  const keys = Object.keys(obj).filter((k) => c.has(k) && obj[k] !== undefined && k !== 'id' && k !== 'tenant_id');
  if (!keys.length) return 0;
  const r = run(
    `UPDATE ${table} SET ${keys.map((k) => k + '=?').join(',')} WHERE id=? AND tenant_id=?`,
    ...keys.map((k) => obj[k]),
    id,
    tenantId
  );
  return Number(r.changes);
}

export function pick(obj, keys) {
  const out = {};
  for (const k of keys) if (obj && obj[k] !== undefined) out[k] = obj[k];
  return out;
}
