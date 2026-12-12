// Asia/Manila time helpers. The Philippines has no daylight saving, so a fixed +8 offset is exact.
// All timestamps are stored as UTC ISO strings; these helpers convert to and from Manila wall time.
const OFF = 8 * 3600e3;

export const nowIso = () => new Date().toISOString();
export const iso = (d) => (d instanceof Date ? d : new Date(d)).toISOString();

export function mParts(d = new Date()) {
  const m = new Date(+new Date(d) + OFF);
  return { y: m.getUTCFullYear(), mo: m.getUTCMonth() + 1, d: m.getUTCDate(), h: m.getUTCHours(), mi: m.getUTCMinutes(), dow: m.getUTCDay() };
}

export function mDate(y, mo, d, h = 0, mi = 0) {
  return new Date(Date.UTC(y, mo - 1, d, h, mi) - OFF);
}

export function dayStart(d = new Date(), addDays = 0) {
  const p = mParts(d);
  return mDate(p.y, p.mo, p.d + addDays);
}
export function monthStart(d = new Date(), addMonths = 0) {
  const p = mParts(d);
  return mDate(p.y, p.mo + addMonths, 1);
}
export function yearStart(d = new Date(), addYears = 0) {
  return mDate(mParts(d).y + addYears, 1, 1);
}

export const hm = (s) => {
  const [h, m] = String(s || '0:0').split(':').map(Number);
  return h * 60 + (m || 0);
};

export function manilaDate(d = new Date()) {
  const p = mParts(d);
  return `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

export function inCallingHours(settings, d = new Date()) {
  const ch = settings.calling_hours;
  const p = mParts(d);
  const mins = p.h * 60 + p.mi;
  return ch.days.includes(p.dow) && mins >= hm(ch.start) && mins < hm(ch.end);
}

// Earliest moment at or after d that falls inside calling hours.
export function nextOpen(settings, d = new Date()) {
  if (inCallingHours(settings, d)) return new Date(d);
  const ch = settings.calling_hours;
  const p = mParts(d);
  for (let i = 0; i < 9; i++) {
    const day = mDate(p.y, p.mo, p.d + i);
    if (!ch.days.includes(mParts(day).dow)) continue;
    const open = new Date(+day + hm(ch.start) * 60e3);
    if (open > d) return open;
  }
  return new Date(d);
}

export function nextWorkingDayAt(settings, d = new Date(), time = '09:00') {
  const ch = settings.calling_hours;
  const p = mParts(d);
  for (let i = 1; i < 9; i++) {
    const day = mDate(p.y, p.mo, p.d + i);
    if (ch.days.includes(mParts(day).dow)) return new Date(+day + hm(time) * 60e3);
  }
  return new Date(+dayStart(d, 1) + hm(time) * 60e3);
}

export const addMinutes = (d, m) => new Date(+new Date(d) + m * 60e3);
export const addDays = (d, n) => new Date(+new Date(d) + n * 86400e3);
