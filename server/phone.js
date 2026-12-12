// Philippine number normalisation: accepts 09XX, 9XX, 639XX, +63 9XX, with spaces/dashes,
// and landlines (02-8XXX-XXXX, provincial area codes). Output is E.164 (+63...).
export function normalizePH(input) {
  if (input == null || String(input).trim() === '') return { number: '', valid: false, type: null };
  const s = String(input).trim();
  const plus = s.startsWith('+');
  let d = s.replace(/\D/g, '');
  if (!d) return { number: '', valid: false, type: null };
  if (d.startsWith('63') && d.length >= 11) d = d.slice(2);
  else if (d.startsWith('0')) d = d.slice(1);
  else if (plus) return { number: '+' + d, valid: false, type: 'foreign' };
  if (/^9\d{9}$/.test(d)) return { number: '+63' + d, valid: true, type: 'mobile' };
  if (/^[2-8]\d{7,8}$/.test(d)) return { number: '+63' + d, valid: true, type: 'landline' };
  return { number: '+63' + d, valid: false, type: null };
}

export function displayPH(e164) {
  if (!e164) return '';
  const m = /^\+63(9\d{2})(\d{3})(\d{4})$/.exec(e164);
  return m ? `+63 ${m[1]} ${m[2]} ${m[3]}` : e164;
}

export const normalizeEmail = (e) => (e ? String(e).trim().toLowerCase() : '');
export const validEmail = (e) => !e || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
