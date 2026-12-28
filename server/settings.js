import { get, run, insert, all, scope } from './db.js';
import { nowIso } from './time.js';

export const STAGES = [
  { key: 'new', name: 'New lead', probability: 10, requires: 'Contact details, source, product of interest' },
  { key: 'contacted', name: 'Contacted', probability: 20, requires: 'First call or message logged' },
  { key: 'qualified', name: 'Qualified', probability: 30, requires: 'Budget, decision maker, and timeline recorded' },
  { key: 'demo', name: 'Demo / presentation', probability: 50, requires: 'Demo date logged with notes' },
  { key: 'proposal', name: 'Proposal sent', probability: 60, requires: 'A quote or proposal attached and marked Sent' },
  { key: 'negotiation', name: 'Negotiation', probability: 80, requires: 'Client feedback logged' },
  { key: 'won', name: 'Won', probability: 100, requires: 'Accepted proposal, signed MOA or PO uploaded, first payment terms set' },
  { key: 'lost', name: 'Lost', probability: 0, requires: 'Lost reason picked from the list' },
];
export const STAGE_KEYS = STAGES.map((s) => s.key);
export const OPEN_STAGES = STAGE_KEYS.filter((k) => k !== 'won' && k !== 'lost');

export const DEFAULT_SETTINGS = {
  currency: 'PHP',
  timezone: 'Asia/Manila',
  calling_hours: { start: '08:00', end: '19:00', days: [1, 2, 3, 4, 5, 6] },
  max_attempts: 3,
  stuck_days: 14,
  vat_pct: 12,
  prices_include_vat: false,
  high_value: 500000,
  no_activity_remind_days: 3,
  no_activity_alert_days: 7,
  recheck_days: 90,
  session_timeout_min: 30,
  auto_assign: 'off',
  stages: STAGES.map(({ key, name, probability }) => ({ key, name, probability })),
  lead_sources: [
    'Facebook page / Messenger', 'Facebook ad', 'REBPHIL Community', 'Rebphil directory', 'Peddler',
    'Website', 'Referral', 'Walk-in', 'School or LGU visit', 'Event', 'Legacy Builder agent', 'Call', 'Import',
  ],
  lost_reasons: ['Price', 'Competitor', 'No budget', 'No response', 'Timing', 'Other'],
  not_interested_reasons: ['No need right now', 'Already has a provider', 'No budget', 'Not the decision maker', 'Other'],
  industries: ['School', 'LGU', 'Hospital', 'Mining', 'Retail', 'Restaurant', 'Accounting firm', 'Sports venue', 'Other'],
  target_industries: ['School', 'LGU', 'Hospital'],
  discount_limits: { manager: 10, agent: 5, admin: 0 },
  targets: { monthly: 0, yearly: 0 },
  privacy_url: '',
  sms_after_call: 'Hi {name}, thank you for your time today! We will send the details we discussed. {link} — {agent}, {company}',
  sms_unreachable: 'Hi {name}, we tried to reach you about {product}. Reply or call us back at your convenience. — {company}',
  brochure_link: '',
};

export const BUILTIN_DISPOSITIONS = [
  { code: 'interested', name: 'Interested', grp: 'connected', action: 'create_deal_task', deal_stage: 'qualified', color: '#15803d' },
  { code: 'callback', name: 'Call back', grp: 'connected', action: 'schedule_callback', color: '#1d4ed8' },
  { code: 'not_interested', name: 'Not interested', grp: 'connected', action: 'close_lead', color: '#57534e' },
  { code: 'gatekeeper', name: 'Gatekeeper', grp: 'connected', action: 'gatekeeper', color: '#7e22ce' },
  { code: 'no_answer', name: 'No answer', grp: 'not_connected', action: 'retry_later', retry_minutes: 120, max_tries: 3, final_sms: 1, counts_attempt: 1, color: '#b45309' },
  { code: 'busy', name: 'Busy', grp: 'not_connected', action: 'retry_later', retry_minutes: 30, max_tries: 3, counts_attempt: 1, color: '#c2410c' },
  { code: 'answering_machine', name: 'Answering machine', grp: 'not_connected', action: 'retry_later', next_day_at: '09:00', max_tries: 3, counts_attempt: 1, color: '#a16207' },
  { code: 'wrong_number', name: 'Wrong number', grp: 'not_connected', action: 'flag_wrong', color: '#b91c1c' },
  { code: 'not_in_service', name: 'Not in service', grp: 'not_connected', action: 'flag_invalid', color: '#991b1b' },
  { code: 'missed_call', name: 'Missed call', grp: 'inbound', action: 'missed_call', show_on_dialer: 0, color: '#0e7490' },
  { code: 'dnc', name: 'Do not call', grp: 'compliance', action: 'add_dnc', color: '#111827' },
];

// Actions the Owner can choose for a custom disposition.
export const CUSTOM_ACTIONS = ['create_deal', 'create_deal_task', 'schedule_callback', 'retry_later', 'send_sms', 'close_lead', 'add_dnc', 'log_only'];

// Settings per company, kept separately for each open database.
const caches = new WeakMap();
const cacheFor = () => {
  const s = scope();
  if (!caches.has(s)) caches.set(s, new Map());
  return caches.get(s);
};

export function getSettings(tenantId) {
  const cache = cacheFor();
  if (cache.has(tenantId)) return cache.get(tenantId);
  const row = get('SELECT settings FROM tenants WHERE id=?', tenantId);
  const s = mergeSettings(row ? JSON.parse(row.settings || '{}') : {});
  cache.set(tenantId, s);
  return s;
}

export function mergeSettings(stored) {
  const s = { ...structuredClone(DEFAULT_SETTINGS), ...stored };
  s.calling_hours = { ...DEFAULT_SETTINGS.calling_hours, ...(stored.calling_hours || {}) };
  s.discount_limits = { ...DEFAULT_SETTINGS.discount_limits, ...(stored.discount_limits || {}) };
  s.targets = { ...DEFAULT_SETTINGS.targets, ...(stored.targets || {}) };
  // Stage keys are fixed; only names and probabilities can change.
  s.stages = STAGES.map((st) => {
    const o = (stored.stages || []).find((x) => x.key === st.key) || {};
    return { key: st.key, name: o.name || st.name, probability: o.probability ?? st.probability, requires: st.requires };
  });
  return s;
}

export function saveSettings(tenantId, s) {
  const { stages, ...rest } = s;
  const toStore = { ...rest, stages: stages.map(({ key, name, probability }) => ({ key, name, probability })) };
  run('UPDATE tenants SET settings=? WHERE id=?', JSON.stringify(toStore), tenantId);
  cacheFor().delete(tenantId);
}

export const stageName = (s, key) => s.stages.find((x) => x.key === key)?.name || key;
export const stageProb = (s, key) => s.stages.find((x) => x.key === key)?.probability ?? 0;

export function createTenant(name, slug, settings = {}) {
  const id = insert('tenants', { name, slug, settings: JSON.stringify(settings), created_at: nowIso() });
  ensureDispositions(id);
  return id;
}

export function ensureDispositions(tenantId) {
  const existing = new Set(all('SELECT code FROM dispositions WHERE tenant_id=?', tenantId).map((r) => r.code));
  BUILTIN_DISPOSITIONS.forEach((d, i) => {
    if (existing.has(d.code)) return;
    insert('dispositions', {
      tenant_id: tenantId, builtin: 1, sort: i * 10, show_on_dialer: 1, counts_attempt: 0, notes_required: 0, final_sms: 0, ...d,
    });
  });
}
