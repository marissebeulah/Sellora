// Public, embeddable lead capture form: /f/<company-slug>?product=<id>&source=<name>&campaign=<id>
// The same link works behind a QR code for events and school visits.
import { get, all } from './db.js';
import { getSettings } from './settings.js';
import { createLead } from './routes/leads.js';
import { readBody, clientIp } from './http.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const hits = new Map();

function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>
body{font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;background:#f6f7f9;color:#1c2430}
main{max-width:460px;margin:0 auto;padding:24px 16px}h1{font-size:22px;margin:0 0 4px}p.sub{color:#5b6472;margin:0 0 20px}
form{background:#fff;border:1px solid #e3e6eb;border-radius:12px;padding:20px}label{display:block;font-weight:600;font-size:14px;margin:12px 0 4px}
input,select,textarea{width:100%;box-sizing:border-box;font:inherit;padding:10px 12px;border:1px solid #cfd5dd;border-radius:8px;background:#fff}
.check{display:flex;gap:10px;align-items:flex-start;font-weight:400;margin-top:16px}.check input{width:auto;margin-top:4px}
button{margin-top:18px;width:100%;padding:12px;border:0;border-radius:8px;background:#0b1758;color:#fff;font:600 16px system-ui;cursor:pointer}button:hover{background:#3c0f90}a{color:#3c0f90}
input:focus,select:focus,textarea:focus{outline:2px solid #3c0f90;outline-offset:1px}
.ok{background:#e7f5ef;border:1px solid #b5e0cd;padding:16px;border-radius:12px}.err{color:#b42318;margin:8px 0 0}small{color:#5b6472}
.hp{position:absolute;left:-9999px}</style></head><body><main>${body}</main></body></html>`;
}

export async function handleForm(req, res, url) {
  const slug = url.pathname.split('/')[2] || '';
  const tenant = get('SELECT id, name, slug FROM tenants WHERE slug=?', slug);
  const send = (status, html) => {
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors *" });
    res.end(html);
  };
  if (!tenant) return send(404, page('Not found', '<h1>Form not found</h1>'));
  const s = getSettings(tenant.id);
  const products = all('SELECT id, name FROM products WHERE tenant_id=? AND active=1 AND archived_at IS NULL ORDER BY name', tenant.id);
  const q = url.searchParams;
  const knownId = (table, v) => (/^d+$/.test(String(v || '')) && get(`SELECT id FROM ${table} WHERE id=? AND tenant_id=? AND archived_at IS NULL`, +v, tenant.id) ? +v : null);

  if (req.method === 'POST') {
    const ip = clientIp(req);
    const cut = Date.now() - 3600e3;
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => t > cut)) hits.delete(k);
    const h = hits.get(ip) || [];
    const recent = h.filter((t) => t > cut);
    if (recent.length >= 20) return send(429, page('Try later', '<p>Too many submissions. Please try again later.</p>'));
    hits.set(ip, [...recent, Date.now()]);
    const body = Object.fromEntries(new URLSearchParams(await readBody(req, 20000)));
    if (body.website) return send(200, page('Thank you', '<div class="ok"><h1>Thank you!</h1></div>')); // honeypot
    if (!body.consent) return send(400, renderForm('Please tick the consent box so we may contact you.', body));
    const ctx = { tenantId: tenant.id, settings: s, role: 'system', user: null };
    try {
      createLead(ctx, {
        name: body.name, company_name: body.company_name, mobile: body.mobile, email: body.email, city: body.city,
        industry: body.industry, notes: body.message,
        // An old QR code or link may point to a product or campaign that was removed: keep the lead anyway.
        product_id: knownId('products', body.product_id), campaign_id: knownId('campaigns', body.campaign_id),
        source: body.source || 'Website',
        consent: 1, consent_source: `Web form (${body.source || 'Website'})`,
      }, { mode: 'web' });
    } catch (e) {
      if (e.status === 409) return send(200, page('Thank you', `<div class="ok"><h1>Thank you!</h1><p>We already have your details and will be in touch soon.</p></div>`));
      if (e.status === 400) return send(400, renderForm(e.message, body));
      throw e;
    }
    return send(200, page('Thank you', `<div class="ok"><h1>Thank you!</h1><p>${esc(tenant.name)} will contact you soon.</p></div>`));
  }
  return send(200, renderForm('', {}));

  function renderForm(error, v) {
    const pid = v.product_id || q.get('product') || '';
    const privacy = s.privacy_url
      ? `<a href="${esc(s.privacy_url)}" target="_blank" rel="noopener">privacy notice</a>`
      : 'privacy notice (available on request)';
    return page(`Contact ${tenant.name}`, `
<h1>${esc(tenant.name)}</h1><p class="sub">Leave your details and we will get in touch.</p>
<form method="post">
<label for="name">Your name *</label><input id="name" name="name" required maxlength="200" value="${esc(v.name)}">
<label for="company_name">School, office, or business</label><input id="company_name" name="company_name" maxlength="200" value="${esc(v.company_name)}">
<label for="mobile">Mobile number *</label><input id="mobile" name="mobile" required inputmode="tel" placeholder="09XX XXX XXXX" value="${esc(v.mobile)}">
<label for="email">Email</label><input id="email" name="email" type="email" value="${esc(v.email)}">
<label for="city">City / province</label><input id="city" name="city" value="${esc(v.city)}">
<label for="industry">Type</label><select id="industry" name="industry"><option value="">Select…</option>${s.industries.map((i) => `<option${v.industry === i ? ' selected' : ''}>${esc(i)}</option>`).join('')}</select>
<label for="product_id">Interested in</label><select id="product_id" name="product_id"><option value="">Not sure yet</option>${products.map((p) => `<option value="${p.id}"${String(pid) === String(p.id) ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
<label for="message">Message</label><textarea id="message" name="message" rows="3" maxlength="2000">${esc(v.message)}</textarea>
<input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
<input type="hidden" name="source" value="${esc(v.source || q.get('source') || 'Website')}">
<input type="hidden" name="campaign_id" value="${esc(v.campaign_id || q.get('campaign') || '')}">
<label class="check"><input type="checkbox" name="consent" value="1" required${v.consent ? ' checked' : ''}><span>I agree that ${esc(tenant.name)} may contact me by call, SMS, or email about its products, and I have read the ${privacy} (Data Privacy Act, RA 10173).</span></label>
${error ? `<p class="err">${esc(error)}</p>` : ''}
<button type="submit">Send</button></form>
<p><small>Powered by Sellora</small></p>`);
  }
}
