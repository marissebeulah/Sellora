// Background jobs, run every minute: callback reminders, late-callback flags, no-activity
// reminders, the 7:00 AM daily summary, the integration outbox, and the daily backup.
import { all, get, run } from './db.js';
import { notify, ownerIds, isDnc } from './core.js';
import { getSettings, OPEN_STAGES } from './settings.js';
import { nowIso, addMinutes, addDays, mParts, manilaDate, dayStart } from './time.js';
import { config } from './config.js';
import { deliver } from './integrations.js';
import { runBackup } from '../scripts/backup-lib.js';

function once(key) {
  const r = run('INSERT OR IGNORE INTO job_runs(key, ran_at) VALUES(?,?)', key, nowIso());
  return Number(r.changes) > 0;
}

const peso = (n) => '₱' + Math.round(n || 0).toLocaleString('en-PH');

// Several callbacks found in one run become one notification per person, not one each.
const group = (rows, key) => rows.reduce((m, r) => m.set(key(r), [...(m.get(key(r)) || []), r]), new Map());
const names = (rows, label) => rows.slice(0, 3).map(label).join(', ') + (rows.length > 3 ? ` and ${rows.length - 3} more` : '');

export function callbackReminders() {
  const soon = addMinutes(new Date(), 10).toISOString();
  const due = all("SELECT a.*, l.name AS lead_name FROM activities a LEFT JOIN leads l ON l.id=a.lead_id WHERE a.type='call' AND a.done=0 AND a.reminded=0 AND a.archived_at IS NULL AND a.due_at<=?", soon);
  for (const a of due) run('UPDATE activities SET reminded=1 WHERE id=?', a.id);
  for (const rows of group(due, (a) => a.tenant_id + ':' + a.owner_id).values()) {
    const a = rows[0];
    if (rows.length === 1) notify(a.tenant_id, a.owner_id, 'callback', `Callback in 10 minutes: ${a.subject || a.lead_name || 'call'}.`, a.lead_id ? `#/leads/${a.lead_id}` : '#/my-day');
    else notify(a.tenant_id, a.owner_id, 'callback', `${rows.length} callbacks in the next 10 minutes: ${names(rows, (r) => r.lead_name || r.subject || 'call')}.`, '#/my-day');
  }
  const late = addMinutes(new Date(), -60).toISOString();
  const overdue = all("SELECT a.*, u.name AS agent, l.name AS lead_name FROM activities a LEFT JOIN users u ON u.id=a.owner_id LEFT JOIN leads l ON l.id=a.lead_id WHERE a.type='call' AND a.done=0 AND a.escalated=0 AND a.archived_at IS NULL AND a.due_at<=?", late);
  for (const a of overdue) run('UPDATE activities SET escalated=1 WHERE id=?', a.id);
  for (const [tenantId, rows] of group(overdue, (a) => a.tenant_id)) {
    const a = rows[0];
    if (rows.length === 1) notify(tenantId, ownerIds(tenantId), 'late_callback', `Callback more than 1 hour late (${a.agent || 'unassigned'}): ${a.subject || ''}.`, a.lead_id ? `#/leads/${a.lead_id}` : '#/calls');
    else notify(tenantId, ownerIds(tenantId), 'late_callback', `${rows.length} callbacks are more than 1 hour late: ${names(rows, (r) => `${r.lead_name || r.subject || 'call'} (${r.agent || 'unassigned'})`)}.`, '#/calls');
  }
}

export function noActivity(tenantId) {
  const s = getSettings(tenantId);
  const day = manilaDate();
  if (mParts().h < 8 || !once(`noact:${tenantId}:${day}`)) return;
  const open = "('new','working','retry','callback')";
  const remind = all(`SELECT owner_id, COUNT(*) n FROM leads WHERE tenant_id=? AND archived_at IS NULL AND status IN ${open} AND owner_id IS NOT NULL AND COALESCE(last_activity_at, created_at)<? GROUP BY owner_id`, tenantId, addDays(new Date(), -s.no_activity_remind_days).toISOString());
  for (const r of remind) notify(tenantId, r.owner_id, 'no_activity', `${r.n} of your leads have had no activity for ${s.no_activity_remind_days}+ days.`, '#/leads?owner=me&sort=created');
  const alert = get(`SELECT COUNT(*) n FROM leads WHERE tenant_id=? AND archived_at IS NULL AND status IN ${open} AND COALESCE(last_activity_at, created_at)<?`, tenantId, addDays(new Date(), -s.no_activity_alert_days).toISOString()).n;
  const dealAlert = get(`SELECT COUNT(*) n FROM deals WHERE tenant_id=? AND archived_at IS NULL AND stage IN (${OPEN_STAGES.map(() => '?').join(',')}) AND updated_at<?`, tenantId, ...OPEN_STAGES, addDays(new Date(), -s.no_activity_alert_days).toISOString()).n;
  if (alert || dealAlert) notify(tenantId, ownerIds(tenantId), 'no_activity', `${alert} leads and ${dealAlert} open deals have had no activity for ${s.no_activity_alert_days}+ days.`, '#/dashboard');
}

export function dailySummary(tenantId) {
  const p = mParts();
  if (p.h < 7 || !once(`summary:${tenantId}:${manilaDate()}`)) return;
  const y0 = dayStart(new Date(), -1).toISOString(), y1 = dayStart().toISOString();
  const calls = get('SELECT COUNT(*) n, SUM(connected) c FROM calls WHERE tenant_id=? AND started_at>=? AND started_at<?', tenantId, y0, y1);
  const leads = get('SELECT COUNT(*) n FROM leads WHERE tenant_id=? AND created_at>=? AND created_at<?', tenantId, y0, y1).n;
  const won = get("SELECT COUNT(*) n, COALESCE(SUM(value),0) v FROM deals WHERE tenant_id=? AND stage='won' AND won_at>=? AND won_at<?", tenantId, y0, y1);
  const overdue = get('SELECT COUNT(*) n FROM activities WHERE tenant_id=? AND done=0 AND archived_at IS NULL AND due_at<?', tenantId, nowIso()).n;
  notify(tenantId, ownerIds(tenantId), 'daily_summary',
    `Yesterday: ${leads} new leads, ${calls.n} calls (${calls.c || 0} connected), ${won.n} deals won (${peso(won.v)}). ${overdue} follow-ups are overdue.`, '#/dashboard');
}

let outboxBusy = false;

export async function processOutbox() {
  // Sending can take longer than a minute; never let two runs send the same message twice.
  if (outboxBusy) return;
  outboxBusy = true;
  try {
    await sendDue();
  } finally {
    outboxBusy = false;
  }
}

async function sendDue() {
  const due = all("SELECT * FROM outbox WHERE status IN ('pending','retry') AND next_attempt_at<=? ORDER BY id LIMIT 50", nowIso());
  for (const m of due) {
    const payload = JSON.parse(m.payload);
    // A number added to the Do-Not-Call list after the SMS was queued must not receive it.
    if (m.target === 'sms' && isDnc(m.tenant_id, payload.to)) {
      run("UPDATE outbox SET status='cancelled', last_error='Number is on the Do-Not-Call list.', updated_at=? WHERE id=?", nowIso(), m.id);
      continue;
    }
    try {
      const r = await deliver(m.target, m.event, payload, m.tenant_id);
      if (r === 'not_configured') {
        run("UPDATE outbox SET status='held', last_error='Integration not set up yet (Phase 2). Kept for sending later.', updated_at=? WHERE id=?", nowIso(), m.id);
      } else {
        run("UPDATE outbox SET status='sent', attempts=attempts+1, last_error=NULL, updated_at=? WHERE id=?", nowIso(), m.id);
      }
    } catch (e) {
      const attempts = m.attempts + 1;
      const wait = Math.min(2 ** attempts, 360);
      run('UPDATE outbox SET status=?, attempts=?, last_error=?, next_attempt_at=?, updated_at=? WHERE id=?',
        attempts >= 12 ? 'failed' : 'retry', attempts, String(e.message).slice(0, 500), addMinutes(new Date(), wait).toISOString(), nowIso(), m.id);
      if (attempts === 12) notify(m.tenant_id, ownerIds(m.tenant_id), 'integration', `Could not send ${m.event} to ${m.target} after 12 tries.`, '#/settings/integrations');
    }
  }
}

async function dailyBackup() {
  if (!config.backupDir || mParts().h !== 2 || !once(`backup:${manilaDate()}`)) return;
  try {
    await runBackup();
  } catch (e) {
    console.error('Backup failed:', e.message);
    for (const t of all('SELECT id FROM tenants')) notify(t.id, ownerIds(t.id), 'backup', 'The daily backup failed. Check the server.', null);
  }
}

export async function tick() {
  callbackReminders();
  for (const t of all('SELECT id FROM tenants')) {
    noActivity(t.id);
    dailySummary(t.id);
  }
  await processOutbox();
  await dailyBackup();
  run("DELETE FROM sessions WHERE last_seen_at<?", addDays(new Date(), -14).toISOString());
}

let timer;
export function startJobs() {
  const loop = () => tick().catch((e) => console.error('Job error:', e));
  timer = setInterval(loop, 60e3);
  setTimeout(loop, 3000);
}
export function stopJobs() {
  clearInterval(timer);
}


