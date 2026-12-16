// Dialer engine: queue selection, call start (Phase 1 = agent's own SIM), and the
// disposition rules from Section 3C. Each disposition triggers its next step automatically.
import { all, get, run, insert, update, tx } from './db.js';
import { fail, str, int } from './http.js';
import { stamp, audit, notify, ownerIds, enqueue, rescore, isDnc, leadScope, dealScope, fillTemplate, findOrCreateCompany, findOrCreateContact } from './core.js';
import { createDeal } from './deals.js';
import { inCallingHours, nextOpen, nextWorkingDayAt, addMinutes, addDays, nowIso, dayStart, hm } from './time.js';
import { normalizePH } from './phone.js';
import { emit } from './events.js';
import { can } from './perm.js';

const CLOSED = "('converted','closed','unreachable','dnc','bad_number')";
const LOCK_MIN = 10;

export function dispositionsFor(tenantId, { activeOnly = true } = {}) {
  return all(`SELECT * FROM dispositions WHERE tenant_id=? ${activeOnly ? 'AND active=1' : ''} ORDER BY sort, id`, tenantId);
}

export function hoursInfo(ctx) {
  const open = inCallingHours(ctx.settings);
  return { open, opens_at: open ? null : nextOpen(ctx.settings).toISOString(), hours: ctx.settings.calling_hours };
}

export function pendingCall(ctx) {
  return get(
    `SELECT c.*, l.name AS lead_name FROM calls c LEFT JOIN leads l ON l.id=c.lead_id
     WHERE c.tenant_id=? AND c.agent_id=? AND c.disposition IS NULL ORDER BY c.id DESC LIMIT 1`,
    ctx.tenantId, ctx.user.id
  );
}

function lockLead(ctx, leadId) {
  run('UPDATE leads SET locked_by=?, locked_at=? WHERE id=? AND tenant_id=?', ctx.user.id, nowIso(), leadId, ctx.tenantId);
}

// Next lead for this agent: due callbacks owned by the agent always come first (from any list),
// then the list's pending leads by score. DNC, invalid, closed, locked, and not-yet-due leads are skipped.
export function nextLead(ctx, listId) {
  const now = nowIso();
  const lockCut = addMinutes(new Date(), -LOCK_MIN).toISOString();
  const common = `l.tenant_id=? AND l.archived_at IS NULL AND l.status NOT IN ${CLOSED}
    AND l.mobile IS NOT NULL AND l.mobile<>'' AND l.mobile_status NOT IN ('invalid','wrong')
    AND NOT EXISTS (SELECT 1 FROM dnc d WHERE d.tenant_id=l.tenant_id AND d.number=l.mobile)
    AND (l.locked_by IS NULL OR l.locked_by=? OR l.locked_at<?)`;
  const base = [ctx.tenantId, ctx.user.id, lockCut];

  let lead = get(
    `SELECT l.* FROM leads l WHERE ${common} AND l.owner_id=? AND l.status='callback' AND l.next_call_at<=?
     ORDER BY l.next_call_at LIMIT 1`,
    ...base, ctx.user.id, now
  );
  if (!lead && listId) {
    const sc = can(ctx.role, 'leads.viewAll') ? { sql: '1=1', params: [] } : { sql: '(l.owner_id IS NULL OR l.owner_id=?)', params: [ctx.user.id] };
    lead = get(
      `SELECT l.* FROM call_list_items i JOIN leads l ON l.id=i.lead_id
       WHERE i.tenant_id=? AND i.call_list_id=? AND i.status='pending' AND ${common} AND ${sc.sql}
       AND (l.next_call_at IS NULL OR l.next_call_at<=?)
       ORDER BY (l.status='retry') ASC, l.score DESC, i.id ASC LIMIT 1`,
      ctx.tenantId, listId, ...base, ...sc.params, now
    );
  }
  if (!lead && !listId) {
    lead = get(
      `SELECT l.* FROM leads l WHERE ${common} AND l.owner_id=? AND (l.next_call_at IS NULL OR l.next_call_at<=?)
       ORDER BY l.score DESC, l.id LIMIT 1`,
      ...base, ctx.user.id, now
    );
  }
  if (lead) lockLead(ctx, lead.id);
  return lead || null;
}

export function startCall(ctx, body, { channel = 'sim' } = {}) {
  const leadId = int(body.lead_id);
  const contactId = int(body.contact_id);
  let number = body.number;
  let lead = null, contact = null;
  if (leadId) {
    const sc = leadScope(ctx);
    lead = get(`SELECT l.* FROM leads l WHERE l.id=? AND l.tenant_id=? AND l.archived_at IS NULL AND ${sc.sql}`, leadId, ctx.tenantId, ...sc.params);
    if (!lead) fail(404, 'Lead not found.');
    number = number || lead.mobile;
  } else if (contactId) {
    contact = get('SELECT * FROM contacts WHERE id=? AND tenant_id=? AND archived_at IS NULL', contactId, ctx.tenantId);
    if (!contact) fail(404, 'Contact not found.');
    number = number || contact.mobile;
  }
  const n = normalizePH(number);
  if (!n.valid) fail(400, 'This number is not a valid Philippine number.');
  if (isDnc(ctx.tenantId, n.number)) fail(403, 'This number is on the Do-Not-Call list. The dialer will not call it.');
  if (lead && ['invalid', 'wrong'].includes(lead.mobile_status) && n.number === lead.mobile) fail(400, 'This number was flagged as not working.');
  if (!inCallingHours(ctx.settings)) {
    fail(400, `Outside calling hours (${ctx.settings.calling_hours.start}–${ctx.settings.calling_hours.end}). The dialer will not dial now.`, { opens_at: nextOpen(ctx.settings).toISOString() });
  }
  const open = pendingCall(ctx);
  if (open) fail(409, 'Save the outcome of your last call before dialing again.', { pending_call: open });

  // A call may only be filed under a deal the agent can see and a call list of this company.
  let dealId = int(body.deal_id);
  if (dealId) {
    const sc = dealScope(ctx);
    if (!get(`SELECT 1 FROM deals d WHERE d.id=? AND d.tenant_id=? AND ${sc.sql}`, dealId, ctx.tenantId, ...sc.params)) fail(404, 'Deal not found.');
  }
  let listId = int(body.call_list_id);
  if (listId && !get('SELECT 1 FROM call_lists WHERE id=? AND tenant_id=?', listId, ctx.tenantId)) listId = null;

  const t = nowIso();
  const callId = insert('calls', {
    tenant_id: ctx.tenantId, lead_id: lead?.id, contact_id: contact?.id, deal_id: dealId ?? lead?.deal_id,
    call_list_id: listId, number: n.number, direction: 'outbound', channel,
    agent_id: ctx.user.id, started_at: t, created_at: t,
  });
  if (lead) {
    const patch = { last_called_at: t, locked_by: ctx.user.id, locked_at: t };
    if (!lead.owner_id) patch.owner_id = ctx.user.id;
    update('leads', ctx.tenantId, lead.id, patch);
  }
  let pushed = false;
  if (body.push_to_phone) {
    const id = insert('dial_requests', { tenant_id: ctx.tenantId, user_id: ctx.user.id, call_id: callId, lead_id: lead?.id, number: n.number, name: lead?.name || contact?.name, created_at: t });
    emit(ctx.user.id, 'dial', { id, call_id: callId, number: n.number, name: lead?.name || contact?.name });
    pushed = true;
  }
  return { call_id: callId, number: n.number, tel: 'tel:' + n.number, pushed };
}

function upsertTask(ctx, fields) {
  return insert('activities', stamp(ctx, { done: 0, ...fields }, true));
}

function removeFromLists(ctx, leadId, status = 'removed') {
  run("UPDATE call_list_items SET status=? WHERE tenant_id=? AND lead_id=? AND status='pending'", status, ctx.tenantId, leadId);
}

function itemDone(ctx, call, leadId) {
  if (call.call_list_id) run("UPDATE call_list_items SET status='done' WHERE tenant_id=? AND call_list_id=? AND lead_id=?", ctx.tenantId, call.call_list_id, leadId);
}

function smsVars(ctx, lead) {
  const product = lead?.product_id ? get('SELECT name FROM products WHERE id=? AND tenant_id=?', lead.product_id, ctx.tenantId)?.name : lead?.product_interest;
  const tenant = get('SELECT name FROM tenants WHERE id=?', ctx.tenantId);
  return { name: (lead?.name || '').split(' ')[0], product: product || 'our products', agent: ctx.user.name, company: tenant?.name, link: ctx.settings.brochure_link || '' };
}

const ENGAGE = { connected: 10, interested: 30, callback: 15, gatekeeper: 5 };

export function applyDisposition(ctx, callId, body) {
  const call = get('SELECT * FROM calls WHERE id=? AND tenant_id=?', callId, ctx.tenantId);
  if (!call) fail(404, 'Call not found.');
  if (call.agent_id !== ctx.user.id && ctx.role !== 'owner') fail(403, 'Only the agent who made this call can save its outcome.');
  if (call.disposition) fail(409, 'This call already has an outcome.');
  const disp = get('SELECT * FROM dispositions WHERE tenant_id=? AND code=? AND active=1', ctx.tenantId, String(body.code || ''));
  if (!disp) fail(400, 'Pick an outcome for this call.');
  const notes = str(body.notes, 4000);
  if (disp.notes_required && !notes) fail(400, `Notes are required for "${disp.name}".`);

  const s = ctx.settings;
  const now = new Date();
  const lead = call.lead_id ? get('SELECT * FROM leads WHERE id=? AND tenant_id=?', call.lead_id, ctx.tenantId) : null;
  const connected = disp.grp === 'connected' ? 1 : 0;
  let duration = Math.round(Number(body.duration_sec));
  if (!Number.isFinite(duration) || duration < 0) duration = Math.round((now - new Date(call.started_at)) / 1000);
  duration = Math.min(duration, 4 * 3600);

  const result = { next_step: '', deal_id: null, sms: null };

  tx(() => {
    const leadPatch = {};
    if (lead) {
      leadPatch.last_disposition = disp.code;
      leadPatch.last_activity_at = now.toISOString();
      leadPatch.locked_by = null;
      leadPatch.locked_at = null;
      if (disp.counts_attempt) leadPatch.attempts = (lead.attempts || 0) + 1;
      let eng = lead.engagement || 0;
      if (connected) eng += ENGAGE.connected;
      if (ENGAGE[disp.action === 'gatekeeper' ? 'gatekeeper' : disp.code]) eng += ENGAGE[disp.action === 'gatekeeper' ? 'gatekeeper' : disp.code];
      leadPatch.engagement = Math.min(eng, 60);
      if (!lead.owner_id) leadPatch.owner_id = ctx.user.id;
      if (lead.status === 'new') leadPatch.status = 'working';
    }
    const ownerId = lead?.owner_id || leadPatch.owner_id || ctx.user.id;

    const scheduleCallback = (at, subject) => {
      const when = at ? new Date(at) : null;
      if (!when || isNaN(when) || when < addMinutes(now, -5)) fail(400, 'Pick a callback date and time in the future.');
      leadPatch.status = 'callback';
      leadPatch.next_call_at = when.toISOString();
      upsertTask(ctx, { type: 'call', subject, lead_id: lead?.id, deal_id: call.deal_id, owner_id: ctx.user.id, due_at: when.toISOString() });
      return when;
    };

    switch (disp.action) {
      case 'create_deal':
      case 'create_deal_task': {
        if (!lead) { result.next_step = 'Logged'; break; }
        if (lead.deal_id) { result.deal_id = lead.deal_id; result.next_step = 'Lead already has a deal'; leadPatch.status = 'converted'; break; }
        const companyId = lead.company_id || findOrCreateCompany(ctx, { name: lead.company_name || lead.name, type: lead.industry, city: lead.city, province: lead.province });
        const contactId = lead.contact_id || findOrCreateContact(ctx, companyId, { name: lead.name, mobile: lead.mobile, email: lead.email, position: lead.position });
        const due = body.next_step_due ? new Date(body.next_step_due) : nextWorkingDayAt(s, now, '10:00');
        const productName = lead.product_id ? get('SELECT name FROM products WHERE id=? AND tenant_id=?', lead.product_id, ctx.tenantId)?.name : null;
        const dealId = createDeal(ctx, {
          title: `${lead.company_name || lead.name}${productName ? ' — ' + productName : ''}`,
          company_id: companyId, contact_id: contactId, lead_id: lead.id,
          stage: disp.deal_stage || 'qualified', owner_id: ownerId,
          next_step: str(body.next_step, 300) || 'Schedule demo / follow-up', next_step_due: due.toISOString(),
          budget: str(body.budget, 200), decision_maker: str(body.decision_maker, 200), timeline: str(body.timeline, 200),
          source: lead.source, campaign_id: lead.campaign_id,
          lines: lead.product_id ? [{ product_id: lead.product_id, quantity: 1 }] : [],
        }, { system: true });
        run('UPDATE deals SET owner_id=? WHERE id=? AND tenant_id=?', ownerId, dealId, ctx.tenantId);
        if (disp.action === 'create_deal_task') {
          upsertTask(ctx, { type: 'task', subject: str(body.next_step, 300) || 'Demo or follow-up', deal_id: dealId, lead_id: lead.id, company_id: companyId, owner_id: ownerId, due_at: due.toISOString() });
        }
        Object.assign(leadPatch, { status: 'converted', deal_id: dealId, company_id: companyId, contact_id: contactId, next_call_at: null });
        run('UPDATE calls SET deal_id=? WHERE id=? AND tenant_id=?', dealId, call.id, ctx.tenantId);
        itemDone(ctx, call, lead.id);
        removeFromLists(ctx, lead.id, 'done');
        result.deal_id = dealId;
        result.next_step = 'Deal created' + (disp.action === 'create_deal_task' ? ' with a follow-up task' : '');
        break;
      }
      case 'schedule_callback': {
        const when = scheduleCallback(body.callback_at, `Call back ${lead?.name || call.number}`);
        result.next_step = 'Callback ' + when.toISOString();
        break;
      }
      case 'gatekeeper': {
        if (lead) {
          leadPatch.decision_maker_name = str(body.decision_maker_name, 200) || lead.decision_maker_name;
          leadPatch.best_time = str(body.best_time, 200) || lead.best_time;
        }
        const at = body.callback_at || nextWorkingDayAt(s, now, '09:00').toISOString();
        const when = scheduleCallback(at, `Call back for ${leadPatch.decision_maker_name || 'decision maker'} (${lead?.name || call.number})`);
        result.next_step = 'Callback ' + when.toISOString();
        break;
      }
      case 'close_lead': {
        if (lead) {
          leadPatch.status = 'closed';
          leadPatch.close_reason = str(body.reason, 200) || disp.name;
          leadPatch.next_call_at = null;
          removeFromLists(ctx, lead.id, 'done');
          if (body.recheck !== false && body.recheck !== 'false' && disp.code === 'not_interested') {
            const days = int(body.recheck_days) ?? s.recheck_days;
            if (days > 0) upsertTask(ctx, { type: 'task', subject: `Recheck ${lead.name} (was not interested)`, lead_id: lead.id, owner_id: ownerId, due_at: addDays(now, days).toISOString() });
          }
        }
        result.next_step = 'Lead closed';
        break;
      }
      case 'retry_later': {
        if (!lead) { result.next_step = 'Logged'; break; }
        const max = disp.max_tries || s.max_attempts;
        const attempts = leadPatch.attempts ?? lead.attempts;
        if (attempts >= max) {
          Object.assign(leadPatch, { status: 'unreachable', next_call_at: null });
          removeFromLists(ctx, lead.id, 'done');
          result.next_step = `Unreachable after ${attempts} tries`;
          if (disp.final_sms && lead.mobile && !isDnc(ctx.tenantId, lead.mobile)) {
            const text = fillTemplate(s.sms_unreachable, smsVars(ctx, lead));
            enqueue(ctx.tenantId, 'sms', 'lead.unreachable', { to: lead.mobile, text, lead_id: lead.id });
            result.sms = { to: lead.mobile, text };
            result.next_step += '; SMS queued';
          }
        } else {
          const at = disp.next_day_at ? nextWorkingDayAt(s, now, disp.next_day_at) : nextOpen(s, addMinutes(now, disp.retry_minutes || 120));
          Object.assign(leadPatch, { status: 'retry', next_call_at: at.toISOString() });
          result.next_step = `Retry ${attempts + 1} of ${max} at ${at.toISOString()}`;
        }
        break;
      }
      case 'flag_wrong': {
        if (!lead) break;
        const fixed = body.correct_number ? normalizePH(body.correct_number) : null;
        if (fixed?.valid) {
          if (isDnc(ctx.tenantId, fixed.number)) fail(400, 'The corrected number is on the Do-Not-Call list.');
          Object.assign(leadPatch, { mobile: fixed.number, mobile_status: 'valid', status: 'working', next_call_at: null, attempts: 0 });
          audit(ctx, 'lead', lead.id, 'update', 'mobile', lead.mobile, fixed.number);
          result.next_step = 'Number corrected; lead stays in the queue';
        } else {
          Object.assign(leadPatch, { mobile_status: 'wrong', status: 'bad_number', next_call_at: null });
          removeFromLists(ctx, lead.id, 'done');
          result.next_step = 'Number flagged as wrong';
        }
        break;
      }
      case 'flag_invalid': {
        if (lead) {
          Object.assign(leadPatch, { mobile_status: 'invalid', status: 'bad_number', next_call_at: null });
          removeFromLists(ctx, lead.id);
        }
        result.next_step = 'Number flagged invalid and removed from all call lists';
        break;
      }
      case 'missed_call': {
        upsertTask(ctx, { type: 'call', subject: `Return missed call from ${lead?.name || call.number}`, lead_id: lead?.id, owner_id: ownerId, due_at: addMinutes(now, 15).toISOString() });
        result.next_step = 'Callback task created (due in 15 minutes)';
        break;
      }
      case 'add_dnc': {
        run('INSERT OR IGNORE INTO dnc(tenant_id, number, reason, created_by, created_at) VALUES(?,?,?,?,?)', ctx.tenantId, call.number, str(body.reason, 200) || 'Asked not to be called', ctx.user.id, nowIso());
        audit(ctx, 'dnc', null, 'add', 'number', null, call.number);
        if (lead) {
          Object.assign(leadPatch, { status: 'dnc', next_call_at: null });
          removeFromLists(ctx, lead.id);
        }
        result.next_step = 'Added to the Do-Not-Call list';
        break;
      }
      case 'send_sms': {
        if (lead?.mobile && !isDnc(ctx.tenantId, lead.mobile)) {
          const text = fillTemplate(s.sms_after_call, smsVars(ctx, lead));
          enqueue(ctx.tenantId, 'sms', 'call.followup', { to: lead.mobile, text, lead_id: lead.id });
          result.sms = { to: lead.mobile, text };
        }
        result.next_step = 'SMS queued';
        if (lead) itemDone(ctx, call, lead.id);
        break;
      }
      default:
        result.next_step = 'Logged';
        if (lead) itemDone(ctx, call, lead.id);
    }

    update('calls', ctx.tenantId, call.id, {
      disposition: disp.code, connected, notes, ended_at: now.toISOString(), duration_sec: duration, next_step: result.next_step,
    });
    if (lead) {
      update('leads', ctx.tenantId, lead.id, { ...leadPatch, updated_at: nowIso(), updated_by: ctx.user.id });
      rescore(ctx, lead.id);
    }
    if (call.deal_id && !result.deal_id) {
      run('UPDATE deals SET updated_at=? WHERE id=? AND tenant_id=?', nowIso(), call.deal_id, ctx.tenantId);
    }
    run("UPDATE dial_requests SET status='done' WHERE tenant_id=? AND call_id=?", ctx.tenantId, call.id);
  });

  if (!result.sms && connected && lead?.mobile && !isDnc(ctx.tenantId, lead.mobile)) {
    // Offer a one-click thank-you SMS from the agent's own phone after a connected call.
    result.sms_suggestion = { to: lead.mobile, text: fillTemplate(ctx.settings.sms_after_call, smsVars(ctx, lead)) };
  }
  return result;
}

// Inbound missed call (logged by the agent in Phase 1; called by the VoIP webhook in Phase 2).
export function logMissedCall(ctx, numberRaw) {
  const n = normalizePH(numberRaw);
  if (!n.valid) fail(400, 'Enter a valid Philippine number.');
  const lead = get('SELECT * FROM leads WHERE tenant_id=? AND mobile=? AND archived_at IS NULL ORDER BY id DESC LIMIT 1', ctx.tenantId, n.number);
  const t = nowIso();
  const ownerId = lead?.owner_id || ctx.user.id;
  const callId = insert('calls', { tenant_id: ctx.tenantId, lead_id: lead?.id, number: n.number, direction: 'inbound', channel: 'sim', agent_id: ownerId, started_at: t, ended_at: t, disposition: 'missed_call', next_step: 'Callback task created (due in 15 minutes)', created_at: t });
  insert('activities', stamp(ctx, { type: 'call', subject: `Return missed call from ${lead?.name || n.number}`, lead_id: lead?.id, owner_id: ownerId, due_at: addMinutes(new Date(), 15).toISOString() }, true));
  if (ownerId !== ctx.user.id) notify(ctx.tenantId, ownerId, 'missed_call', `Missed call from ${lead?.name || n.number}. Call back within 15 minutes.`, lead ? `#/leads/${lead.id}` : '#/my-day');
  return { call_id: callId, lead_id: lead?.id ?? null };
}

export function listProgress(ctx, listId) {
  const r = get(
    `SELECT COUNT(*) total,
       SUM(CASE WHEN i.status='pending' THEN 1 ELSE 0 END) remaining,
       SUM(CASE WHEN EXISTS (SELECT 1 FROM calls c WHERE c.tenant_id=i.tenant_id AND c.call_list_id=i.call_list_id AND c.lead_id=i.lead_id) THEN 1 ELSE 0 END) called,
       SUM(CASE WHEN EXISTS (SELECT 1 FROM calls c WHERE c.tenant_id=i.tenant_id AND c.call_list_id=i.call_list_id AND c.lead_id=i.lead_id AND c.connected=1) THEN 1 ELSE 0 END) connected,
       SUM(CASE WHEN EXISTS (SELECT 1 FROM calls c WHERE c.tenant_id=i.tenant_id AND c.call_list_id=i.call_list_id AND c.lead_id=i.lead_id AND c.disposition='interested') THEN 1 ELSE 0 END) interested
     FROM call_list_items i WHERE i.tenant_id=? AND i.call_list_id=? AND i.status<>'removed'`,
    ctx.tenantId, listId
  );
  return { total: r.total || 0, remaining: r.remaining || 0, called: r.called || 0, connected: r.connected || 0, interested: r.interested || 0 };
}

export function agentStats(ctx, from, to, agentId = null) {
  const rows = all(
    `SELECT c.agent_id, u.name AS agent_name, COUNT(*) calls, SUM(c.connected) connected, SUM(c.duration_sec) talk_sec,
       SUM(CASE WHEN c.disposition='interested' THEN 1 ELSE 0 END) interested,
       COUNT(DISTINCT substr(datetime(c.started_at,'+8 hours'),1,13)) active_hours,
       COUNT(DISTINCT substr(datetime(c.started_at,'+8 hours'),1,10)) active_days
     FROM calls c LEFT JOIN users u ON u.id=c.agent_id
     WHERE c.tenant_id=? AND c.direction='outbound' AND c.started_at>=? AND c.started_at<? ${agentId ? 'AND c.agent_id=?' : ''}
     GROUP BY c.agent_id ORDER BY calls DESC`,
    ctx.tenantId, from, to, ...(agentId ? [agentId] : [])
  );
  return rows.map((r) => {
    const deals = get('SELECT COUNT(*) n FROM deals WHERE tenant_id=? AND owner_id=? AND created_at>=? AND created_at<? AND archived_at IS NULL', ctx.tenantId, r.agent_id, from, to).n;
    return {
      ...r,
      connect_rate: r.calls ? Math.round((100 * r.connected) / r.calls) : 0,
      calls_per_hour: r.active_hours ? Math.round((10 * r.calls) / r.active_hours) / 10 : 0,
      deals_created: deals,
      deals_per_day: r.active_days ? Math.round((10 * deals) / r.active_days) / 10 : 0,
    };
  });
}

export { dayStart, hm };
