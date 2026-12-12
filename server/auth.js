import crypto from 'node:crypto';

const SCRYPT = { N: 16384, r: 8, p: 1 };

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(String(pw), salt, 64, SCRYPT);
  return `scrypt$${salt.toString('base64')}$${h.toString('base64')}`;
}

export function verifyPassword(pw, stored) {
  const [alg, s, h] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !s || !h) return false;
  const hv = crypto.scryptSync(String(pw || ''), Buffer.from(s, 'base64'), 64, SCRYPT);
  const hb = Buffer.from(h, 'base64');
  return hb.length === hv.length && crypto.timingSafeEqual(hb, hv);
}

export function passwordProblem(pw) {
  if (!pw || String(pw).length < 10) return 'Password must be at least 10 characters.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Password must contain both letters and numbers.';
  return null;
}

export function randomPassword() {
  return crypto.randomBytes(9).toString('base64url') + '7a';
}

// --- TOTP (RFC 6238), works with Google Authenticator, Microsoft Authenticator, Authy ---
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function b32encode(buf) {
  let bits = 0, val = 0, out = '';
  for (const b of buf) {
    val = (val << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(val >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}

export function b32decode(s) {
  s = String(s).replace(/=+$/, '').replace(/\s/g, '').toUpperCase();
  let bits = 0, val = 0;
  const out = [];
  for (const c of s) {
    const i = B32.indexOf(c);
    if (i < 0) continue;
    val = (val << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((val >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const newTotpSecret = () => b32encode(crypto.randomBytes(20));

export function totp(secret, t = Date.now()) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = crypto.createHmac('sha1', b32decode(secret)).update(b).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}

export function verifyTotp(secret, code) {
  code = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(code) || !secret) return false;
  return [-1, 0, 1].some((w) => totp(secret, Date.now() + w * 30000) === code);
}

export const newToken = () => crypto.randomBytes(32).toString('base64url');
export const tokenId = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
