// Encrypted backups (AES-256-GCM). Run daily; store BACKUP_DIR on a second disk or location.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../server/config.js';

const MAGIC = Buffer.from('SELLORA1');

function keyFrom(secret, salt) {
  if (!secret || secret.length < 16) throw new Error('Set BACKUP_KEY (at least 16 characters) to encrypt backups.');
  return crypto.scryptSync(secret, salt, 32);
}

export function encryptFile(src, dest, secret) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', keyFrom(secret, salt), iv);
  const body = Buffer.concat([c.update(fs.readFileSync(src)), c.final()]);
  fs.writeFileSync(dest, Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), body]));
}

export function decryptFile(src, dest, secret) {
  const buf = fs.readFileSync(src);
  if (!buf.subarray(0, 8).equals(MAGIC)) throw new Error('Not a Sellora backup file.');
  const salt = buf.subarray(8, 24), iv = buf.subarray(24, 36), tag = buf.subarray(36, 52);
  const d = crypto.createDecipheriv('aes-256-gcm', keyFrom(secret, salt), iv);
  d.setAuthTag(tag);
  fs.writeFileSync(dest, Buffer.concat([d.update(buf.subarray(52)), d.final()]));
}

export async function runBackup({ dbFile = config.dbFile, dir = config.backupDir, secret = config.backupKey } = {}) {
  if (!dir) throw new Error('Set BACKUP_DIR to a folder on a second disk or location.');
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(os.tmpdir(), `sellora-snap-${Date.now()}.db`);
  const src = new DatabaseSync(dbFile);
  src.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  src.close();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(dir, `sellora-${config.env}-${stamp}.db.enc`);
  encryptFile(tmp, dest, secret);
  fs.rmSync(tmp);
  // Keep the newest 35 backups.
  const files = fs.readdirSync(dir).filter((f) => f.startsWith(`sellora-${config.env}-`) && f.endsWith('.db.enc')).sort();
  for (const f of files.slice(0, Math.max(0, files.length - 35))) fs.rmSync(path.join(dir, f));
  return dest;
}

// Restore test: decrypt to a temp file, run an integrity check, and count rows.
export function testRestore(file, secret = config.backupKey) {
  const tmp = path.join(os.tmpdir(), `sellora-restore-test-${Date.now()}.db`);
  decryptFile(file, tmp, secret);
  const db = new DatabaseSync(tmp);
  const integrity = db.prepare('PRAGMA integrity_check').get().integrity_check;
  const counts = {};
  for (const t of ['tenants', 'users', 'leads', 'deals', 'calls', 'sales']) counts[t] = db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;
  db.close();
  fs.rmSync(tmp);
  return { integrity, counts };
}
