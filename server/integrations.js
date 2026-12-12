// Outbound integrations. Phase 1 only queues messages (see outbox); Phase 2 connects them.
// Each target is off until its environment variables are set, and Sellora never waits on them.
import crypto from 'node:crypto';

const env = (k) => process.env[k] || '';

async function postJson(url, body) {
  const raw = JSON.stringify(body);
  const sig = env('WEBHOOK_SECRET') ? crypto.createHmac('sha256', env('WEBHOOK_SECRET')).update(raw).digest('hex') : '';
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Sellora-Signature': sig },
    body: raw,
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`${url} answered ${r.status}`);
}

export async function deliver(target, event, payload, tenantId) {
  switch (target) {
    case 'taskiq':
      if (!env('TASKIQ_WEBHOOK_URL')) return 'not_configured';
      return postJson(env('TASKIQ_WEBHOOK_URL'), { event, tenant_id: tenantId, data: payload });
    case 'accounting':
      if (!env('ACCOUNTING_WEBHOOK_URL')) return 'not_configured';
      return postJson(env('ACCOUNTING_WEBHOOK_URL'), { event, tenant_id: tenantId, data: payload });
    case 'sms': {
      if (env('SMS_PROVIDER') === 'semaphore' && env('SEMAPHORE_API_KEY')) {
        const form = new URLSearchParams({ apikey: env('SEMAPHORE_API_KEY'), number: payload.to.replace('+63', '0'), message: payload.text });
        if (env('SEMAPHORE_SENDER')) form.set('sendername', env('SEMAPHORE_SENDER'));
        const r = await fetch('https://api.semaphore.co/api/v4/messages', { method: 'POST', body: form, signal: AbortSignal.timeout(10000) });
        if (!r.ok) throw new Error(`SMS gateway answered ${r.status}`);
        return;
      }
      if (env('SMS_WEBHOOK_URL')) return postJson(env('SMS_WEBHOOK_URL'), { event, tenant_id: tenantId, data: payload });
      return 'not_configured';
    }
    default:
      return 'not_configured';
  }
}
