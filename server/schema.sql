-- Sellora schema. Every business table carries tenant_id; every query filters on it.
-- Records are never hard-deleted by normal users: archived_at marks "deleted".

CREATE TABLE IF NOT EXISTS tenants (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  settings TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  mobile TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL,
  discount_limit REAL,
  active INTEGER NOT NULL DEFAULT 1,
  totp_secret TEXT,
  totp_enabled INTEGER NOT NULL DEFAULT 0,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  last_login_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, created_by INTEGER, updated_by INTEGER
);
CREATE INDEX IF NOT EXISTS ix_users_tenant ON users(tenant_id);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  tenant_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  ip TEXT, user_agent TEXT,
  is_mobile INTEGER NOT NULL DEFAULT 0,
  mfa_ok INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS login_history (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER, user_id INTEGER, email TEXT,
  success INTEGER NOT NULL, reason TEXT, ip TEXT, user_agent TEXT, at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_login_tenant ON login_history(tenant_id, at);

CREATE TABLE IF NOT EXISTS companies (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL,
  type TEXT, address TEXT, city TEXT, province TEXT, tin TEXT, tags TEXT, notes TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, created_by INTEGER, updated_by INTEGER,
  archived_at TEXT, archived_by INTEGER
);
CREATE INDEX IF NOT EXISTS ix_companies_tenant ON companies(tenant_id, name);

CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  company_id INTEGER REFERENCES companies(id),
  name TEXT NOT NULL, position TEXT, mobile TEXT, email TEXT,
  decision_maker INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, created_by INTEGER, updated_by INTEGER,
  archived_at TEXT, archived_by INTEGER
);
CREATE INDEX IF NOT EXISTS ix_contacts_tenant ON contacts(tenant_id, company_id);

CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL, channel TEXT, start_date TEXT, end_date TEXT,
  ad_spend REAL NOT NULL DEFAULT 0, notes TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, created_by INTEGER, updated_by INTEGER,
  archived_at TEXT, archived_by INTEGER
);
CREATE INDEX IF NOT EXISTS ix_campaigns_tenant ON campaigns(tenant_id);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL, developer_team TEXT, edition TEXT,
  kind TEXT NOT NULL DEFAULT 'software',
  pricing_model TEXT, price REAL NOT NULL DEFAULT 0,
  maintenance_pct REAL NOT NULL DEFAULT 0,
  description TEXT, active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, created_by INTEGER, updated_by INTEGER,
  archived_at TEXT, archived_by INTEGER
);
CREATE INDEX IF NOT EXISTS ix_products_tenant ON products(tenant_id);

CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL,
  company_name TEXT, company_id INTEGER, contact_id INTEGER, position TEXT,
  mobile TEXT, mobile_status TEXT NOT NULL DEFAULT 'unknown',
  email TEXT, industry TEXT, city TEXT, province TEXT, business_size TEXT,
  product_id INTEGER, product_interest TEXT,
  source TEXT, campaign_id INTEGER,
  status TEXT NOT NULL DEFAULT 'new',
  close_reason TEXT,
  owner_id INTEGER,
  score INTEGER NOT NULL DEFAULT 0, engagement INTEGER NOT NULL DEFAULT 0,
  consent INTEGER NOT NULL DEFAULT 0, consent_at TEXT, consent_source TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_call_at TEXT, last_called_at TEXT, last_disposition TEXT, last_activity_at TEXT,
  locked_by INTEGER, locked_at TEXT,
  rebphil_id TEXT, decision_maker_name TEXT, best_time TEXT,
  deal_id INTEGER, notes TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, created_by INTEGER, updated_by INTEGER,
  archived_at TEXT, archived_by INTEGER
);
CREATE INDEX IF NOT EXISTS ix_leads_tenant ON leads(tenant_id, status);
CREATE INDEX IF NOT EXISTS ix_leads_mobile ON leads(tenant_id, mobile);
CREATE INDEX IF NOT EXISTS ix_leads_email ON leads(tenant_id, email);
CREATE INDEX IF NOT EXISTS ix_leads_owner ON leads(tenant_id, owner_id);

CREATE TABLE IF NOT EXISTS dnc (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  number TEXT NOT NULL, reason TEXT,
  created_by INTEGER, created_at TEXT NOT NULL,
  UNIQUE(tenant_id, number)
);

CREATE TABLE IF NOT EXISTS deals (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  title TEXT NOT NULL,
  company_id INTEGER, contact_id INTEGER, lead_id INTEGER,
  stage TEXT NOT NULL DEFAULT 'new',
  value REAL NOT NULL DEFAULT 0,
  probability REAL NOT NULL DEFAULT 10,
  expected_close TEXT,
  owner_id INTEGER,
  next_step TEXT, next_step_due TEXT,
  budget TEXT, decision_maker TEXT, timeline TEXT,
  demo_at TEXT, demo_notes TEXT, client_feedback TEXT, payment_terms TEXT,
  lost_reason TEXT, lost_note TEXT, reopen_at TEXT,
  source TEXT, campaign_id INTEGER,
  discount_status TEXT NOT NULL DEFAULT 'none',
  stage_changed_at TEXT, won_at TEXT, closed_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, created_by INTEGER, updated_by INTEGER,
  archived_at TEXT, archived_by INTEGER
);
CREATE INDEX IF NOT EXISTS ix_deals_tenant ON deals(tenant_id, stage);
CREATE INDEX IF NOT EXISTS ix_deals_owner ON deals(tenant_id, owner_id);

CREATE TABLE IF NOT EXISTS deal_lines (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  deal_id INTEGER NOT NULL REFERENCES deals(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  edition TEXT, quantity REAL NOT NULL DEFAULT 1,
  unit_price REAL NOT NULL DEFAULT 0, discount_pct REAL NOT NULL DEFAULT 0,
  line_total REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_lines_deal ON deal_lines(tenant_id, deal_id);

CREATE TABLE IF NOT EXISTS activities (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  type TEXT NOT NULL,
  subject TEXT, notes TEXT,
  deal_id INTEGER, lead_id INTEGER, company_id INTEGER,
  owner_id INTEGER,
  due_at TEXT, done INTEGER NOT NULL DEFAULT 0, done_at TEXT,
  reminded INTEGER NOT NULL DEFAULT 0, escalated INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, created_by INTEGER, updated_by INTEGER,
  archived_at TEXT, archived_by INTEGER
);
CREATE INDEX IF NOT EXISTS ix_act_owner ON activities(tenant_id, owner_id, done, due_at);
CREATE INDEX IF NOT EXISTS ix_act_deal ON activities(tenant_id, deal_id);
CREATE INDEX IF NOT EXISTS ix_act_lead ON activities(tenant_id, lead_id);

CREATE TABLE IF NOT EXISTS dispositions (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  code TEXT NOT NULL, name TEXT NOT NULL,
  grp TEXT NOT NULL, action TEXT NOT NULL,
  deal_stage TEXT, retry_minutes INTEGER, max_tries INTEGER, next_day_at TEXT,
  final_sms INTEGER NOT NULL DEFAULT 0,
  counts_attempt INTEGER NOT NULL DEFAULT 0,
  notes_required INTEGER NOT NULL DEFAULT 0,
  show_on_dialer INTEGER NOT NULL DEFAULT 1,
  color TEXT, builtin INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0,
  UNIQUE(tenant_id, code)
);

CREATE TABLE IF NOT EXISTS scripts (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL, product_id INTEGER, body TEXT,
  objections TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, created_by INTEGER, updated_by INTEGER,
  archived_at TEXT, archived_by INTEGER
);

CREATE TABLE IF NOT EXISTS call_lists (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL, description TEXT,
  script_id INTEGER, product_id INTEGER,
  status TEXT NOT NULL DEFAULT 'active',
  filters TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, created_by INTEGER, updated_by INTEGER,
  archived_at TEXT, archived_by INTEGER
);

CREATE TABLE IF NOT EXISTS call_list_agents (
  tenant_id INTEGER NOT NULL,
  call_list_id INTEGER NOT NULL REFERENCES call_lists(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  PRIMARY KEY (call_list_id, user_id)
);

CREATE TABLE IF NOT EXISTS call_list_items (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL,
  call_list_id INTEGER NOT NULL REFERENCES call_lists(id),
  lead_id INTEGER NOT NULL REFERENCES leads(id),
  status TEXT NOT NULL DEFAULT 'pending',
  added_at TEXT NOT NULL,
  UNIQUE(call_list_id, lead_id)
);
CREATE INDEX IF NOT EXISTS ix_items_list ON call_list_items(tenant_id, call_list_id, status);
CREATE INDEX IF NOT EXISTS ix_items_lead ON call_list_items(tenant_id, lead_id);

CREATE TABLE IF NOT EXISTS calls (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  lead_id INTEGER, contact_id INTEGER, deal_id INTEGER, call_list_id INTEGER,
  number TEXT NOT NULL,
  direction TEXT NOT NULL DEFAULT 'outbound',
  channel TEXT NOT NULL DEFAULT 'sim',
  agent_id INTEGER,
  started_at TEXT NOT NULL, ended_at TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0,
  disposition TEXT, connected INTEGER NOT NULL DEFAULT 0,
  notes TEXT, next_step TEXT,
  recording_url TEXT, recording_notice INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_calls_tenant ON calls(tenant_id, started_at);
CREATE INDEX IF NOT EXISTS ix_calls_agent ON calls(tenant_id, agent_id, started_at);
CREATE INDEX IF NOT EXISTS ix_calls_lead ON calls(tenant_id, lead_id);

CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  deal_id INTEGER, company_id INTEGER, contact_id INTEGER,
  source TEXT, campaign_id INTEGER, salesperson_id INTEGER,
  sale_date TEXT NOT NULL,
  subtotal REAL NOT NULL DEFAULT 0, discount REAL NOT NULL DEFAULT 0,
  vat REAL NOT NULL DEFAULT 0, total REAL NOT NULL DEFAULT 0,
  payment_status TEXT NOT NULL DEFAULT 'not_paid',
  amount_received REAL NOT NULL DEFAULT 0,
  payment_method TEXT, notes TEXT,
  verified INTEGER NOT NULL DEFAULT 0, verified_by INTEGER, verified_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, created_by INTEGER, updated_by INTEGER,
  archived_at TEXT, archived_by INTEGER
);
CREATE INDEX IF NOT EXISTS ix_sales_tenant ON sales(tenant_id, sale_date);

CREATE TABLE IF NOT EXISTS attachments (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  entity TEXT NOT NULL, entity_id INTEGER NOT NULL, kind TEXT,
  filename TEXT NOT NULL, mime TEXT, size INTEGER, path TEXT NOT NULL,
  created_by INTEGER, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_att_entity ON attachments(tenant_id, entity, entity_id);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL,
  user_id INTEGER, entity TEXT NOT NULL, entity_id INTEGER,
  action TEXT NOT NULL, field TEXT, old_value TEXT, new_value TEXT,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_audit_tenant ON audit_log(tenant_id, at);
CREATE INDEX IF NOT EXISTS ix_audit_entity ON audit_log(tenant_id, entity, entity_id);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  kind TEXT, text TEXT NOT NULL, link TEXT,
  read_at TEXT, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_notif_user ON notifications(tenant_id, user_id, read_at);

CREATE TABLE IF NOT EXISTS dial_requests (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  call_id INTEGER, lead_id INTEGER, number TEXT NOT NULL, name TEXT,
  status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL
);

-- Integration queue: every outbound integration goes through here so Sellora keeps
-- working (and retries) when TaskIQ, accounting, or the SMS gateway is down.
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL,
  target TEXT NOT NULL, event TEXT NOT NULL, payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT, last_error TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_outbox_status ON outbox(status, next_attempt_at);

CREATE TABLE IF NOT EXISTS job_runs (
  key TEXT PRIMARY KEY,
  ran_at TEXT NOT NULL
);
