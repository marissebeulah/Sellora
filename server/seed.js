// npm run seed        -> creates tenant #1 (Beulah), its Owner account, and the day-one product catalog
// npm run seed:demo   -> same, plus fictional sample users, leads, calls, and deals for trying the app
// Add --reset to delete this environment's database first. Never run --demo on live.
import fs from 'node:fs';
import { openDb, get, insert, run, all } from './db.js';
import { config } from './config.js';
import { createTenant } from './settings.js';
import { hashPassword, randomPassword } from './auth.js';
import { computeScore } from './core.js';
import { getSettings } from './settings.js';
import { nowIso, addDays, addMinutes, dayStart, nextWorkingDayAt } from './time.js';

const args = process.argv.slice(2);
const demo = args.includes('--demo');
if (demo && config.env === 'live') {
  console.error('Refusing to load demo data into the live environment.');
  process.exit(1);
}
if (args.includes('--reset')) {
  for (const f of [config.dbFile, config.dbFile + '-wal', config.dbFile + '-shm']) if (fs.existsSync(f)) fs.rmSync(f);
}
openDb(config.dbFile);
if (get("SELECT 1 FROM tenants WHERE slug='beulah'")) {
  console.log('Beulah is already set up in', config.dbFile, '— use --reset to start over (this deletes all data in this environment).');
  process.exit(0);
}

const t = nowIso();
const T = createTenant('Beulah', 'beulah');
const ownerEmail = (process.env.SEED_OWNER_EMAIL || 'owner@beulah.local').toLowerCase();
const ownerPassword = process.env.SEED_OWNER_PASSWORD || (demo ? 'Sellora-demo-2026' : randomPassword());
const user = (name, email, role, password, extra = {}) =>
  insert('users', { tenant_id: T, name, email, role, password_hash: hashPassword(password), active: 1, created_at: t, updated_at: t, must_change_password: demo ? 0 : 1, ...extra });
const ownerId = user(process.env.SEED_OWNER_NAME || 'Owner', ownerEmail, 'owner', ownerPassword);

// Day-one catalog (Section 1). Prices, editions, and pricing models are left for the Owner to set.
const CATALOG = [
  ['BHAGOH Dev', ['Eduvia', 'Finara', 'Payro', 'VendiX POS', 'Vaulta'], 'software'],
  ['BechoDev', ['Rapha', 'Goventra', 'Beautiva', 'Techora', 'Movia', 'Legacy Builder'], 'software'],
  ['NEHBUILDEV', ['Sellora', 'TaskIQ', 'Accruvia', 'SuccessIQ', 'Voxentra', 'Virtuo', 'Brandexa'], 'software'],
  ['Hardware & services', ['RFID attendance system', 'GPS fleet unit', 'Printing services'], 'hardware'],
];
const productIds = {};
for (const [team, names, kind] of CATALOG) {
  for (const name of names) {
    productIds[name] = insert('products', {
      tenant_id: T, name, developer_team: team, kind: name === 'Printing services' ? 'service' : kind,
      price: 0, maintenance_pct: kind === 'software' ? 20 : 0, active: 1, created_at: t, updated_at: t, created_by: ownerId, updated_by: ownerId,
    });
  }
}
for (const [name, kind] of [['Lanyard', 'addon'], ['Extra gate lane', 'addon'], ['RFID attendance + Eduvia bundle', 'bundle']]) {
  productIds[name] = insert('products', { tenant_id: T, name, developer_team: 'Hardware & services', kind, price: 0, maintenance_pct: 0, active: 1, created_at: t, updated_at: t, created_by: ownerId, updated_by: ownerId });
}

insert('scripts', {
  tenant_id: T, name: 'General opening', active: 1, created_at: t, updated_at: t, created_by: ownerId,
  body: `Good morning/afternoon! This is {agent} from Beulah. Am I speaking with {name}?\n\nWe help schools, LGUs, hospitals, and businesses in the Philippines with systems for attendance, payroll, sales, and operations.\n\nMay I ask two quick questions to see if we can help you?\n1. How do you handle this today?\n2. Who decides on new systems in your office?\n\nIf interested: "Can we set a 30-minute demo this week? What day works best?"`,
  objections: JSON.stringify([
    { q: 'We already have a system.', a: 'That is great. Many of our clients did too. What would you improve about it if you could? We can show how ours handles that in a short demo.' },
    { q: 'No budget right now.', a: 'Understood. When does your next budget planning start? I can send a proposal now so it is ready for that.' },
    { q: 'Send me an email first.', a: 'Of course. What is the best email? I will send it now and call you back on a day that suits you. When is good?' },
  ]),
});

console.log(`\nSellora set up for Beulah (tenant #${T}) in ${config.dbFile}`);
console.log(`Owner sign-in:  ${ownerEmail}  /  ${ownerPassword}`);
if (!demo) console.log('You will be asked to change this password at first sign-in.');
console.log('Product prices are blank (₱0). The Owner sets them in Products.\n');

if (demo) seedDemo();

function seedDemo() {
  const pw = 'Sellora-demo-2026';
  const managerId = user('Grace Manager', 'manager@beulah.local', 'manager', pw);
  const agentA = user('Ana Agent', 'agent1@beulah.local', 'agent', pw, { mobile: '+639170000001' });
  const agentB = user('Ben Agent', 'agent2@beulah.local', 'agent', pw, { mobile: '+639170000002' });
  user('Ops Admin', 'admin@beulah.local', 'admin', pw);
  user('Audit Viewer', 'viewer@beulah.local', 'viewer', pw);

  // DEMO prices only — replace with real prices before going live.
  const demoPrices = { Eduvia: 150000, Payro: 80000, 'VendiX POS': 45000, Finara: 120000, Rapha: 200000, Goventra: 250000, Sellora: 60000, TaskIQ: 40000, 'RFID attendance system': 95000, 'GPS fleet unit': 8500, Lanyard: 120, 'Extra gate lane': 35000 };
  for (const [n, p] of Object.entries(demoPrices)) run("UPDATE products SET price=?, pricing_model=?, description='DEMO PRICE — replace before go-live' WHERE id=?", p, n === 'GPS fleet unit' || n === 'Lanyard' ? 'per_unit' : 'one_time', productIds[n]);

  const camp1 = insert('campaigns', { tenant_id: T, name: 'Back-to-school FB ad', channel: 'Facebook ad', start_date: '2026-11-01', end_date: '2026-12-31', ad_spend: 15000, created_at: t, updated_at: t, created_by: ownerId });
  const camp2 = insert('campaigns', { tenant_id: T, name: 'Rebphil LGU promo', channel: 'Rebphil ad', start_date: '2026-11-15', ad_spend: 8000, created_at: t, updated_at: t, created_by: ownerId });

  const s = getSettings(T);
  const first = ['Maria', 'Jose', 'Ana', 'Mark', 'Liza', 'Paolo', 'Grace', 'Ramon', 'Joy', 'Carlo', 'Bea', 'Rico', 'Tess', 'Noel', 'Cora', 'Dante'];
  const last = ['Santos', 'Reyes', 'Cruz', 'Bautista', 'Garcia', 'Mendoza', 'Torres', 'Ramos', 'Aquino', 'Navarro', 'Flores', 'Villanueva'];
  const orgs = [['School', 'Academy'], ['School', 'Integrated School'], ['LGU', 'Municipal Office'], ['Hospital', 'Medical Center'], ['Retail', 'Trading'], ['Restaurant', 'Grill'], ['Sports venue', 'Sports Hub'], ['Accounting firm', 'Accounting Services']];
  const places = ['Quezon City', 'Pasig', 'Cebu City', 'Davao City', 'Iloilo City', 'Bacolod', 'Baguio', 'Cagayan de Oro'];
  const towns = ['Sta. Rosa', 'San Pablo', 'Malolos', 'Tanauan', 'Lipa', 'Dagupan', 'Tarlac', 'Naga'];
  const sources = ['Facebook page / Messenger', 'Facebook ad', 'REBPHIL Community', 'Referral', 'Walk-in', 'Website', 'School or LGU visit', 'Event'];
  const prods = ['Eduvia', 'Payro', 'VendiX POS', 'RFID attendance system', 'Rapha', 'Goventra', 'Sellora', 'GPS fleet unit'];
  const leads = [];
  for (let i = 0; i < 60; i++) {
    const [industry, suffix] = orgs[i % orgs.length];
    const name = `${first[i % first.length]} ${last[(i * 7) % last.length]}`;
    const created = addDays(new Date(), -((i * 3) % 40)).toISOString();
    const source = sources[(i * 5) % sources.length];
    const row = {
      tenant_id: T, name, company_name: `${towns[i % towns.length]} ${suffix}`, industry, city: places[(i * 3) % places.length],
      mobile: `+63917${String(1000000 + i * 1373).slice(0, 7)}`, mobile_status: 'valid', email: `lead${i}@example.ph`,
      product_id: productIds[prods[i % prods.length]], source, campaign_id: source === 'Facebook ad' ? camp1 : source === 'REBPHIL Community' ? camp2 : null,
      status: 'new', owner_id: i % 3 === 0 ? null : i % 2 ? agentA : agentB, consent: 1, consent_at: created, consent_source: source,
      created_at: created, updated_at: created, created_by: ownerId, last_activity_at: created, engagement: 0,
    };
    row.score = computeScore(row, s);
    leads.push({ id: insert('leads', row), ...row });
  }
  const listId = insert('call_lists', { tenant_id: T, name: 'Schools and LGUs — November push', status: 'active', product_id: productIds.Eduvia, created_at: t, updated_at: t, created_by: ownerId, filters: '{}' });
  for (const a of [agentA, agentB]) run('INSERT INTO call_list_agents(tenant_id, call_list_id, user_id) VALUES(?,?,?)', T, listId, a);
  for (const l of leads.filter((l) => ['School', 'LGU', 'Hospital'].includes(l.industry))) run("INSERT INTO call_list_items(tenant_id, call_list_id, lead_id, status, added_at) VALUES(?,?,?, 'pending', ?)", T, listId, l.id, t);

  // A week of call history.
  const outcomes = ['no_answer', 'busy', 'callback', 'not_interested', 'interested', 'no_answer', 'answering_machine', 'gatekeeper'];
  leads.slice(0, 36).forEach((l, i) => {
    const agent = l.owner_id || agentA;
    const at = addMinutes(dayStart(new Date(), -(i % 6)), 60 * (9 + (i % 8)) + (i * 7) % 50);
    const d = outcomes[i % outcomes.length];
    const connected = ['callback', 'not_interested', 'interested', 'gatekeeper'].includes(d) ? 1 : 0;
    insert('calls', { tenant_id: T, lead_id: l.id, call_list_id: listId, number: l.mobile, direction: 'outbound', channel: 'sim', agent_id: agent, started_at: at.toISOString(), ended_at: addMinutes(at, 3).toISOString(), duration_sec: connected ? 120 + (i * 37) % 400 : 25, disposition: d, connected, created_at: at.toISOString(), notes: connected ? 'Spoke with the office.' : null });
    const patch = { last_called_at: at.toISOString(), last_disposition: d, owner_id: agent, status: 'working', attempts: connected ? 0 : 1, engagement: connected ? 10 : 0 };
    if (d === 'callback' || d === 'gatekeeper') { patch.status = 'callback'; patch.next_call_at = (i % 2 ? addMinutes(new Date(), -30) : nextWorkingDayAt(s, new Date(), '10:00')).toISOString(); insert('activities', { tenant_id: T, type: 'call', subject: `Call back ${l.name}`, lead_id: l.id, owner_id: agent, due_at: patch.next_call_at, created_at: t, updated_at: t, created_by: agent }); }
    if (['no_answer', 'busy', 'answering_machine'].includes(d)) { patch.status = 'retry'; patch.next_call_at = addMinutes(new Date(), -10).toISOString(); }
    if (d === 'not_interested') { patch.status = 'closed'; patch.close_reason = 'No budget'; run("UPDATE call_list_items SET status='done' WHERE lead_id=?", l.id); }
    if (d === 'interested') patch.status = 'converted';
    const keys = Object.keys(patch);
    run(`UPDATE leads SET ${keys.map((k) => k + '=?').join(',')} WHERE id=?`, ...keys.map((k) => patch[k]), l.id);
  });

  // Deals across the pipeline.
  const stages = ['new', 'contacted', 'qualified', 'qualified', 'demo', 'demo', 'proposal', 'negotiation', 'won', 'won', 'lost', 'contacted'];
  leads.filter((l) => !['callback'].includes(l.status)).slice(0, 12).forEach((l, i) => {
    const stage = stages[i];
    const owner = l.owner_id || agentA;
    const companyId = insert('companies', { tenant_id: T, name: l.company_name, type: l.industry, city: l.city, created_at: t, updated_at: t, created_by: owner });
    const contactId = insert('contacts', { tenant_id: T, company_id: companyId, name: l.name, mobile: l.mobile, email: l.email, decision_maker: 1, created_at: t, updated_at: t, created_by: owner });
    const pname = prods[(i * 3) % prods.length];
    const qty = pname === 'GPS fleet unit' ? 12 : 1;
    const price = demoPrices[pname] || 50000;
    const value = price * qty;
    const changed = addDays(new Date(), -(i % 3 === 0 ? 20 : 4)).toISOString();
    const prob = s.stages.find((x) => x.key === stage).probability;
    const dealId = insert('deals', {
      tenant_id: T, title: `${l.company_name} — ${pname}`, company_id: companyId, contact_id: contactId, lead_id: l.id, stage, value, probability: prob,
      expected_close: addDays(new Date(), 5 + i * 4).toISOString().slice(0, 10), owner_id: owner,
      next_step: stage === 'won' ? 'Deliver and onboard' : 'Follow up on proposal', next_step_due: addDays(new Date(), (i % 4) - 1).toISOString(),
      budget: ['new', 'contacted'].includes(stage) ? null : '₱150k–₱250k', decision_maker: ['new', 'contacted'].includes(stage) ? null : l.name, timeline: ['new', 'contacted'].includes(stage) ? null : 'Before June',
      source: l.source, campaign_id: l.campaign_id, stage_changed_at: changed, won_at: stage === 'won' ? changed : null, closed_at: ['won', 'lost'].includes(stage) ? changed : null,
      lost_reason: stage === 'lost' ? 'Competitor' : null, payment_terms: stage === 'won' ? '50% down, 50% on go-live' : null,
      created_at: addDays(new Date(), -30).toISOString(), updated_at: changed, created_by: owner,
    });
    insert('deal_lines', { tenant_id: T, deal_id: dealId, product_id: productIds[pname], quantity: qty, unit_price: price, discount_pct: 0, line_total: value });
    run("UPDATE leads SET status='converted', deal_id=?, company_id=?, contact_id=? WHERE id=?", dealId, companyId, contactId, l.id);
    insert('audit_log', { tenant_id: T, user_id: owner, entity: 'deal', entity_id: dealId, action: 'create', field: 'stage', new_value: stage, at: changed });
  });
  const pendingDeal = all("SELECT id FROM deals WHERE tenant_id=? AND stage='negotiation' LIMIT 1", T)[0];
  if (pendingDeal) {
    run("UPDATE deals SET discount_status='pending' WHERE id=?", pendingDeal.id);
    run('UPDATE deal_lines SET discount_pct=12, line_total=unit_price*quantity*0.88 WHERE deal_id=?', pendingDeal.id);
  }
  console.log('Demo data loaded (fictional). Other demo sign-ins, all with password', pw + ':');
  console.log('  manager@beulah.local, agent1@beulah.local, agent2@beulah.local, admin@beulah.local, viewer@beulah.local\n');
  void managerId;
}
