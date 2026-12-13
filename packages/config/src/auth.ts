export const AUTH_REALMS = [
  'customer',
  'merchant_staff',
  'partner_staff',
  'company_admin',
] as const;

export type AuthRealm = (typeof AUTH_REALMS)[number];

export const ROLES = [
  // Customer website
  'customer',
  // Merchant portal (branch-scoped)
  'merchant_cashier',
  'merchant_branch_manager',
  'merchant_admin',
  // Partner portal (shop-scoped)
  'partner_cashier',
  'partner_shop_manager',
  'partner_admin',
  // Company admin dashboard
  'company_super_admin',
  'company_operations',
  'company_finance',
  'company_support',
  'company_risk_fraud',
  'company_auditor',
] as const;

export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  // Customer
  'customer:cards:read',
  'customer:orders:create',
  'customer:orders:read',
  // Merchant
  'merchant:cards:lookup',
  'merchant:cards:deduct',
  'merchant:cards:issue_exception',
  'merchant:products:manage',
  'merchant:reports:read',
  'merchant:staff:manage',
  // Partner
  'partner:codes:lookup',
  'partner:codes:redeem',
  'partner:reports:read',
  'partner:staff:manage',
  // Company Admin
  'admin:dashboard:read',
  'admin:ledger:read',
  'admin:audit:read',
  'admin:tenants:manage',
  'admin:approvals:request',
  'admin:approvals:decide',
  'admin:settlements:read',
  'admin:settlements:request',
  'admin:settlements:decide',
  'admin:settlements:manage',
  'admin:disputes:manage',
  'admin:risk:manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_REALM_MAP: Record<Role, AuthRealm> = {
  customer: 'customer',
  merchant_cashier: 'merchant_staff',
  merchant_branch_manager: 'merchant_staff',
  merchant_admin: 'merchant_staff',
  partner_cashier: 'partner_staff',
  partner_shop_manager: 'partner_staff',
  partner_admin: 'partner_staff',
  company_super_admin: 'company_admin',
  company_operations: 'company_admin',
  company_finance: 'company_admin',
  company_support: 'company_admin',
  company_risk_fraud: 'company_admin',
  company_auditor: 'company_admin',
};

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  customer: ['customer:cards:read', 'customer:orders:create', 'customer:orders:read'],
  merchant_cashier: ['merchant:cards:lookup', 'merchant:cards:deduct'],
  merchant_branch_manager: [
    'merchant:cards:lookup',
    'merchant:cards:deduct',
    'merchant:reports:read',
  ],
  merchant_admin: [
    'merchant:cards:lookup',
    'merchant:cards:deduct',
    'merchant:cards:issue_exception',
    'merchant:products:manage',
    'merchant:reports:read',
    'merchant:staff:manage',
  ],
  partner_cashier: ['partner:codes:lookup', 'partner:codes:redeem'],
  partner_shop_manager: [
    'partner:codes:lookup',
    'partner:codes:redeem',
    'partner:reports:read',
  ],
  partner_admin: [
    'partner:codes:lookup',
    'partner:codes:redeem',
    'partner:reports:read',
    'partner:staff:manage',
  ],
  company_super_admin: [
    'admin:dashboard:read',
    'admin:ledger:read',
    'admin:audit:read',
    'admin:tenants:manage',
    'admin:approvals:request',
    'admin:approvals:decide',
    'admin:settlements:read',
    'admin:settlements:request',
    'admin:settlements:decide',
    'admin:settlements:manage',
    'admin:disputes:manage',
    'admin:risk:manage',
  ],
  company_operations: [
    'admin:dashboard:read',
    'admin:ledger:read',
    'admin:audit:read',
    'admin:tenants:manage',
    'admin:approvals:request',
    'admin:approvals:decide',
    'admin:settlements:read',
    'admin:settlements:request',
    'admin:settlements:decide',
  ],
  company_finance: [
    'admin:dashboard:read',
    'admin:ledger:read',
    'admin:audit:read',
    'admin:approvals:request',
    'admin:approvals:decide',
    'admin:settlements:read',
    'admin:settlements:request',
    'admin:settlements:decide',
    'admin:settlements:manage',
  ],
  company_support: [
    'admin:dashboard:read',
    'admin:audit:read',
    'admin:approvals:request',
    'admin:disputes:manage',
  ],
  company_risk_fraud: [
    'admin:dashboard:read',
    'admin:ledger:read',
    'admin:audit:read',
    'admin:risk:manage',
  ],
  company_auditor: [
    'admin:dashboard:read',
    'admin:ledger:read',
    'admin:audit:read',
    'admin:settlements:read',
  ],
};

export interface ActorContext {
  readonly actorId: string;
  readonly realm: AuthRealm;
  readonly role: Role;
  readonly totpVerified: boolean;
  readonly merchantId?: string;
  readonly branchId?: string;
  readonly partnerId?: string;
  readonly shopId?: string;
}

export function realmRequiresTotp(realm: AuthRealm): boolean {
  return realm !== 'customer';
}

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function roleMatchesRealm(role: Role, realm: AuthRealm): boolean {
  return ROLE_REALM_MAP[role] === realm;
}
