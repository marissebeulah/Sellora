// Role permissions (Section 2 of the brief). Enforced on the server for every route;
// the UI only hides what the server would refuse anyway.
import { fail } from './http.js';

export const ROLES = ['owner', 'manager', 'agent', 'admin', 'viewer', 'partner'];
export const ROLE_NAMES = {
  owner: 'Owner',
  manager: 'Sales Manager',
  agent: 'Sales Agent',
  admin: 'Admin',
  viewer: 'Viewer',
  partner: 'Partner / Reseller',
};

const P = {
  manager: [
    'leads.view', 'leads.viewAll', 'leads.write', 'leads.assign', 'leads.import',
    'deals.view', 'deals.viewAll', 'deals.write', 'deals.assign', 'deals.approveDiscount',
    'companies.view', 'companies.write', 'activities.write',
    'calls.viewAll', 'dialer.use', 'calllists.manage', 'scripts.manage',
    'products.view', 'sales.create', 'sales.viewAll', 'campaigns.view',
    'dashboard.view', 'finder.use', 'users.directory',
  ],
  agent: [
    'leads.view', 'leads.write', 'deals.view', 'deals.write',
    'companies.view', 'companies.write', 'activities.write',
    'dialer.use', 'products.view', 'sales.create', 'finder.use', 'users.directory',
  ],
  admin: [
    'leads.view', 'leads.viewAll', 'leads.write', 'leads.assign', 'leads.import',
    'deals.view', 'deals.viewAll', 'deals.write',
    'companies.view', 'companies.write', 'activities.write',
    'calllists.manage', 'products.view', 'sales.create', 'sales.viewAll', 'sales.verify',
    'campaigns.view', 'finder.use', 'users.directory',
  ],
  viewer: ['deals.view', 'deals.viewWon', 'companies.view', 'products.view', 'sales.viewAll', 'dashboard.view', 'campaigns.view', 'users.directory'],
  partner: ['leads.view', 'leads.referral', 'products.view'],
};

// Owner-only: products.edit, settings.manage, users.manage, export, archive, audit.view,
// campaigns.manage, dispositions.manage, dnc.remove, sales.import, privacy.manage.
export function can(role, perm) {
  if (role === 'owner') return true;
  return (P[role] || []).includes(perm);
}

export function need(ctx, perm) {
  if (!can(ctx.role, perm)) fail(403, 'Your role is not allowed to do this.');
}

export function permissionsFor(role) {
  if (role === 'owner') return ['*'];
  return P[role] || [];
}

export function discountLimit(ctx) {
  if (ctx.role === 'owner') return 100;
  if (ctx.user.discount_limit != null) return ctx.user.discount_limit;
  return ctx.settings.discount_limits?.[ctx.role] ?? 0;
}
