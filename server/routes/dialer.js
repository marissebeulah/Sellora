import { all, get, run, update, insert, tx } from '../db.js';
import { fail, str, int, intList, dateParam } from '../http.js';
import { stamp, audit, getRow, callScope, pageParams, leadScope } from '../core.js';
import { can, need } from '../perm.js';
import { nextLead, startCall, applyDisposition, logMissedCall, pendingCall, listProgress, agentStats, dispositionsFor, hoursInfo } from '../dialer.js';
import { createCallList, setListAgents, addToList, leadQuery } from './leads.js';
import { dayStart, nowIso, addMinutes } from '../time.js';
import * as usb from '../usbphone.js';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

const recordingDir = (tenantId) => path.join(config.uploadDir, String(tenantId), 'recordings');

function visibleList(ctx, id) {
  const l = get('SELECT * FROM call_lists WHERE id=? AND tenant_id=? AND archived_at IS NULL', id, ctx.tenantId);
  if (!l) fail(404, 'Call list not found.');
  if (!can(ctx.role, 'calllists.manage') && !get('SELECT 1 FROM call_list_agents WHERE call_list_id=? AND user_id=?', id, ctx.user.id)) fail(404, 'Call list not found.');
  return l;
}

function scriptFor(ctx, list, lead) {
  const id = list?.script_id;
  let s = id ? get('SELECT * FROM scripts WHERE id=? AND tenant_id=? AND archived_at IS NULL', id, ctx.tenantId) : null;
  const pid = lead?.product_id || list?.product_id;
  if (!s && pid) s = get('SELECT * FROM scripts WHERE tenant_id=? AND product_id=? AND active=1 AND archived_at IS NULL ORDER BY id DESC LIMIT 1', ctx.tenantId, pid);
  if (!s) s = get('SELECT * FROM scripts WHERE tenant_id=? AND product_id IS NULL AND active=1 AND archived_at IS NULL ORDER BY id DESC LIMIT 1', ctx.tenantId);
  return s ? { ...s, objections: JSON.parse(s.objections || '[]') } : null;
}

export default function (r) {
  // --- Call lists (campaigns)
  r.get('/api/call-lists', (ctx) => {
    const mine = !can(ctx.role, 'calllists.manage');
    const lists = all(
      `SELECT cl.*, s.name AS script_name, p.name AS product_name FROM call_lists cl
       LEFT JOIN scripts s ON s.id=cl.script_id LEFT JOIN products p ON p.id=cl.product_id
       WHERE cl.tenant_id=? AND cl.archived_at IS NULL ${mine ? 'AND EXISTS (SELECT 1 FROM call_list_agents g WHERE g.call_list_id=cl.id AND g.user_id=?)' : ''}
       ORDER BY cl.status='done', cl.id DESC`,
      ctx.tenantId, ...(mine ? [ctx.user.id] : [])
    );
    return lists.map((l) => ({
      ...l,
      agents: all('SELECT u.id, u.name FROM call_list_agents g JOIN users u ON u.id=g.user_id WHERE g.call_list_id=?', l.id),
      progress: listProgress(ctx, l.id),
    }));
  }, { perm: ['dialer.use', 'calllists.manage'] });

  r.post('/api/call-lists', (ctx) => {
    need(ctx, 'calllists.manage');
    const b = ctx.body;
    return tx(() => {
      const id = createCallList(ctx, b);
      let ids = intList(b.lead_ids);
      if (b.filters && !ids.length) {
        const { where, params } = leadQuery(ctx, { ...b.filters, callable: '1' });
        ids = all(`SELECT l.id FROM leads l WHERE ${where} ORDER BY l.score DESC LIMIT 5000`, ...params).map((x) => x.id);
      }
      const added = addToList(ctx, id, ids);
      return { id, added };
    });
  });

  r.get('/api/call-lists/:id', (ctx) => {
    const l = visibleList(ctx, int(ctx.params.id));
    const items = all(
      `SELECT i.id AS item_id, i.status AS item_status, l.id, l.name, l.company_name, l.mobile, l.status, l.score, l.attempts, l.next_call_at, l.last_disposition, u.name AS owner_name
       FROM call_list_items i JOIN leads l ON l.id=i.lead_id LEFT JOIN users u ON u.id=l.owner_id
       WHERE i.tenant_id=? AND i.call_list_id=? AND i.status<>'removed' AND l.archived_at IS NULL
       ORDER BY i.status='pending' DESC, l.score DESC LIMIT 2000`,
      ctx.tenantId, l.id
    );
    return {
      list: l,
      agents: all('SELECT u.id, u.name FROM call_list_agents g JOIN users u ON u.id=g.user_id WHERE g.call_list_id=?', l.id),
      progress: listProgress(ctx, l.id),
      items,
    };
  }, { perm: ['dialer.use', 'calllists.manage'] });

  r.patch('/api/call-lists/:id', (ctx) => {
    need(ctx, 'calllists.manage');
    const l = visibleList(ctx, int(ctx.params.id));
    const b = ctx.body;
    tx(() => {
      update('call_lists', ctx.tenantId, l.id, stamp(ctx, {
        name: b.name !== undefined ? str(b.name, 200) || l.name : undefined,
        description: b.description !== undefined ? str(b.description, 1000) : undefined,
        script_id: b.script_id !== undefined ? int(b.script_id) : undefined,
        status: ['active', 'paused', 'done'].includes(b.status) ? b.status : undefined,
      }, false));
      if (b.agent_ids) setListAgents(ctx, l.id, b.agent_ids);
      if (b.add_lead_ids) addToList(ctx, l.id, intList(b.add_lead_ids));
      for (const id of intList(b.remove_lead_ids)) run("UPDATE call_list_items SET status='removed' WHERE tenant_id=? AND call_list_id=? AND lead_id=?", ctx.tenantId, l.id, id);
    });
    return { ok: true };
  });

  // --- Scripts
  r.get('/api/scripts', (ctx) =>
    all('SELECT s.*, p.name AS product_name FROM scripts s LEFT JOIN products p ON p.id=s.product_id WHERE s.tenant_id=? AND s.archived_at IS NULL ORDER BY s.name', ctx.tenantId)
      .map((s) => ({ ...s, objections: JSON.parse(s.objections || '[]') })), { perm: ['dialer.use', 'calllists.manage', 'scripts.manage'] });

  const scriptBody = (ctx, b) => ({
    name: str(b.name, 200), product_id: int(b.product_id), body: str(b.body, 20000),
    objections: JSON.stringify((b.objections || []).filter((o) => o && o.q).map((o) => ({ q: String(o.q).slice(0, 500), a: String(o.a || '').slice(0, 3000) }))),
    active: b.active === false || b.active === 0 ? 0 : 1,
  });
  r.post('/api/scripts', (ctx) => {
    need(ctx, 'scripts.manage');
    const row = scriptBody(ctx, ctx.body);
    if (!row.name) fail(400, 'Give the script a name.');
    return { id: insert('scripts', stamp(ctx, row, true)) };
  });
  r.patch('/api/scripts/:id', (ctx) => {
    need(ctx, 'scripts.manage');
    const s = getRow(ctx, 'scripts', int(ctx.params.id));
    const row = scriptBody(ctx, { ...s, objections: JSON.parse(s.objections), ...ctx.body });
    update('scripts', ctx.tenantId, s.id, stamp(ctx, row, false));
    return { ok: true };
  });

  // --- Dialer session
  r.get('/api/dialer/next', (ctx) => {
    const listId = int(ctx.query.list);
    const list = listId ? visibleList(ctx, listId) : null;
    if (list && list.status !== 'active') fail(400, 'This call list is paused or finished.');
    const hours = hoursInfo(ctx);
    const pending = pendingCall(ctx);
    if (pending) return { pending_call: pending, hours };
    if (!hours.open) return { lead: null, hours };
    const lead = nextLead(ctx, listId);
    if (!lead) return { lead: null, hours, progress: list ? listProgress(ctx, list.id) : null };
    const history = all('SELECT c.started_at, c.disposition, c.notes, u.name AS agent_name FROM calls c LEFT JOIN users u ON u.id=c.agent_id WHERE c.tenant_id=? AND c.lead_id=? ORDER BY c.id DESC LIMIT 5', ctx.tenantId, lead.id);
    const product = lead.product_id ? get('SELECT id, name, developer_team FROM products WHERE id=?', lead.product_id) : null;
    return { lead, product, history, script: scriptFor(ctx, list, lead), hours, progress: list ? listProgress(ctx, list.id) : null };
  }, { perm: 'dialer.use' });

  r.get('/api/dialer/lead/:id', (ctx) => {
    // Preview a specific lead (click-to-call from a record).
    const sc = leadScope(ctx);
    const lead = get(`SELECT l.* FROM leads l WHERE l.id=? AND l.tenant_id=? AND ${sc.sql}`, int(ctx.params.id), ctx.tenantId, ...sc.params);
    if (!lead) fail(404, 'Lead not found.');
    const history = all('SELECT c.started_at, c.disposition, c.notes, u.name AS agent_name FROM calls c LEFT JOIN users u ON u.id=c.agent_id WHERE c.tenant_id=? AND c.lead_id=? ORDER BY c.id DESC LIMIT 5', ctx.tenantId, lead.id);
    return { lead, history, script: scriptFor(ctx, null, lead), hours: hoursInfo(ctx), pending_call: pendingCall(ctx) };
  }, { perm: 'dialer.use' });

  r.post('/api/dialer/skip', (ctx) => {
    run('UPDATE leads SET locked_by=NULL, locked_at=NULL, next_call_at=? WHERE id=? AND tenant_id=? AND locked_by=?', addMinutes(new Date(), 60).toISOString(), int(ctx.body.lead_id), ctx.tenantId, ctx.user.id);
    return { ok: true };
  }, { perm: 'dialer.use' });

  r.post('/api/calls', async (ctx) => {
    if (!ctx.body.via_usb) return startCall(ctx, ctx.body);
    const serial = await usb.readySerial();
    const out = startCall(ctx, { ...ctx.body, push_to_phone: false }, { channel: 'usb' });
    try {
      await usb.dial(serial, out.number);
    } catch (e) {
      // The phone never dialed: drop the call so the agent is not asked to save an outcome for it.
      run('DELETE FROM calls WHERE id=? AND tenant_id=? AND disposition IS NULL', out.call_id, ctx.tenantId);
      throw e;
    }
    return { ...out, usb: true };
  }, { perm: 'dialer.use' });

  // --- USB phone (Android plugged into this computer, driven with adb)
  r.get('/api/usb-phone', () => usb.status(), { perm: 'dialer.use' });
  r.get('/api/usb-phone/state', () => usb.callState(), { perm: 'dialer.use' });
  r.post('/api/usb-phone/hangup', () => usb.hangup(), { perm: 'dialer.use' });
  r.get('/api/usb-phone/talk-time', (ctx) => {
    const call = get('SELECT number, started_at FROM calls WHERE id=? AND tenant_id=? AND agent_id=?', int(ctx.query.call), ctx.tenantId, ctx.user.id);
    if (!call) fail(404, 'Call not found.');
    return usb.talkTime(call.number, call.started_at);
  }, { perm: 'dialer.use' });
  r.post('/api/usb-phone/screen', () => usb.showScreen(), { perm: 'dialer.use' });

  // Copy the phone dialer's recording of this call into Sellora. { found: false } means not there (yet).
  r.post('/api/usb-phone/recording', async (ctx) => {
    const call = get('SELECT id, number, started_at, channel, recording_url FROM calls WHERE id=? AND tenant_id=? AND agent_id=?', int(ctx.body.call), ctx.tenantId, ctx.user.id);
    if (!call) fail(404, 'Call not found.');
    if (call.channel !== 'usb') fail(400, 'Only calls made with the USB phone have recordings to copy.');
    if (call.recording_url) return { found: true, url: call.recording_url };
    const saved = await usb.pullRecording(call.number, call.started_at, path.join(recordingDir(ctx.tenantId), 'call-' + call.id));
    if (!saved) return { found: false };
    const url = `/api/calls/${call.id}/recording`;
    run('UPDATE calls SET recording_url=? WHERE id=? AND tenant_id=?', url, call.id, ctx.tenantId);
    return { found: true, url };
  }, { perm: 'dialer.use' });

  r.get('/api/calls/:id/recording', (ctx) => {
    const sc = callScope(ctx);
    const call = get(`SELECT c.id FROM calls c WHERE c.id=? AND c.tenant_id=? AND ${sc.sql}`, int(ctx.params.id), ctx.tenantId, ...sc.params);
    if (!call) fail(404, 'Recording not found.');
    const dir = recordingDir(ctx.tenantId);
    const name = fs.existsSync(dir) && fs.readdirSync(dir).find((f) => f.startsWith(`call-${call.id}.`));
    if (!name) fail(404, 'Recording not found.');
    const file = path.join(dir, name);
    const size = fs.statSync(file).size;
    const headers = { 'Content-Type': usb.recordingMime(file), 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
    // Byte ranges let the audio player jump to any point in the recording.
    const m = /^bytes=(\d*)-(\d*)$/.exec(ctx.req.headers.range || '');
    if (m && (m[1] || m[2])) {
      let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
      let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (start > end || start >= size) { ctx.res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return ctx.res.end(); }
      ctx.res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
      return fs.createReadStream(file, { start, end }).pipe(ctx.res);
    }
    ctx.res.writeHead(200, { ...headers, 'Content-Length': size });
    fs.createReadStream(file).pipe(ctx.res);
  }, { perm: ['dialer.use', 'calls.viewAll'] });
  r.post('/api/calls/:id/disposition', (ctx) => applyDisposition(ctx, int(ctx.params.id), ctx.body), { perm: 'dialer.use' });
  r.post('/api/calls/missed', (ctx) => logMissedCall(ctx, ctx.body.number), { perm: 'dialer.use' });
  r.get('/api/dispositions', (ctx) => dispositionsFor(ctx.tenantId, { activeOnly: ctx.query.all !== '1' }));

  // --- Call logs
  function callFilters(ctx, q) {
    const sc = callScope(ctx);
    const where = ['c.tenant_id=?', sc.sql];
    const params = [ctx.tenantId, ...sc.params];
    const fromD = dateParam(q.from, 'start date'), toD = dateParam(q.to, 'end date');
    const from = fromD ? fromD.toISOString() : dayStart(new Date(), -6).toISOString();
    const to = toD ? new Date(+toD + 86400e3).toISOString() : new Date(Date.now() + 86400e3).toISOString();
    where.push('c.started_at>=? AND c.started_at<?');
    params.push(from, to);
    if (q.agent && can(ctx.role, 'calls.viewAll')) { where.push('c.agent_id=?'); params.push(int(q.agent)); }
    if (q.list) { where.push('c.call_list_id=?'); params.push(int(q.list)); }
    if (q.disposition) { where.push('c.disposition=?'); params.push(q.disposition); }
    if (q.direction) { where.push('c.direction=?'); params.push(q.direction); }
    if (q.q) { where.push('(l.name LIKE ? OR l.company_name LIKE ? OR c.number LIKE ? OR c.notes LIKE ?)'); const like = `%${q.q}%`; params.push(like, like, like, like); }
    return { where: where.join(' AND '), params, from, to };
  }

  r.get('/api/calls', (ctx) => {
    const f = callFilters(ctx, ctx.query);
    const { limit, offset, page } = pageParams(ctx.query);
    const base = `FROM calls c LEFT JOIN leads l ON l.id=c.lead_id LEFT JOIN users u ON u.id=c.agent_id LEFT JOIN call_lists cl ON cl.id=c.call_list_id LEFT JOIN dispositions d ON d.tenant_id=c.tenant_id AND d.code=c.disposition WHERE ${f.where}`;
    return {
      total: get(`SELECT COUNT(*) n ${base}`, ...f.params).n, page, limit,
      items: all(`SELECT c.*, l.name AS lead_name, l.company_name, u.name AS agent_name, cl.name AS list_name, d.name AS disposition_name, d.grp, d.color ${base} ORDER BY c.started_at DESC LIMIT ? OFFSET ?`, ...f.params, limit, offset),
    };
  }, { perm: 'dialer.use' });

  r.get('/api/calls/summary', (ctx) => {
    const f = callFilters(ctx, ctx.query);
    const base = `FROM calls c LEFT JOIN leads l ON l.id=c.lead_id WHERE ${f.where}`;
    const counts = all(
      `SELECT c.disposition AS code, d.name, d.grp, d.color, COUNT(*) n FROM calls c LEFT JOIN leads l ON l.id=c.lead_id
       LEFT JOIN dispositions d ON d.tenant_id=c.tenant_id AND d.code=c.disposition WHERE ${f.where} AND c.disposition IS NOT NULL
       GROUP BY c.disposition ORDER BY n DESC`, ...f.params);
    const totals = get(`SELECT COUNT(*) calls, SUM(c.connected) connected, SUM(c.duration_sec) talk_sec ${base}`, ...f.params);
    // Callbacks due today per agent (overdue ones flagged).
    const today0 = dayStart().toISOString(), today1 = dayStart(new Date(), 1).toISOString();
    const cbScope = can(ctx.role, 'calls.viewAll') ? '' : 'AND a.owner_id=?';
    const callbacks = all(
      `SELECT a.id, a.subject, a.due_at, a.lead_id, a.owner_id, u.name AS agent_name, (a.due_at<?) AS overdue,
         (a.due_at<?) AS late_1h
       FROM activities a LEFT JOIN users u ON u.id=a.owner_id
       WHERE a.tenant_id=? AND a.type='call' AND a.done=0 AND a.archived_at IS NULL AND a.due_at<? ${cbScope}
       ORDER BY a.due_at LIMIT 300`,
      nowIso(), addMinutes(new Date(), -60).toISOString(), ctx.tenantId, today1, ...(cbScope ? [ctx.user.id] : []));
    const lsc = leadScope(ctx);
    const retry = get(
      `SELECT SUM(CASE WHEN l.status='retry' AND l.last_disposition='no_answer' THEN 1 ELSE 0 END) no_answer,
         SUM(CASE WHEN l.status='retry' AND l.last_disposition='busy' THEN 1 ELSE 0 END) busy,
         SUM(CASE WHEN l.status='retry' AND l.last_disposition='answering_machine' THEN 1 ELSE 0 END) answering_machine,
         SUM(CASE WHEN l.status='retry' THEN 1 ELSE 0 END) waiting,
         SUM(CASE WHEN l.status='unreachable' THEN 1 ELSE 0 END) unreachable
       FROM leads l WHERE l.tenant_id=? AND l.archived_at IS NULL AND ${lsc.sql}`, ctx.tenantId, ...lsc.params);
    const stats = agentStats(ctx, f.from, f.to, can(ctx.role, 'calls.viewAll') ? int(ctx.query.agent) : ctx.user.id);
    return { counts, totals, callbacks, today: { from: today0, to: today1 }, retry, agents: stats };
  }, { perm: 'dialer.use' });
}
