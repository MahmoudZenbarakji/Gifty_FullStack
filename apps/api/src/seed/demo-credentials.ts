import { SEED_DEFAULTS } from './seed-defaults';

/** Local-demo identities and credentials. Everything here is public and only ever seeded when APP_ENV is local/testing. */

export interface DemoCustomer {
  readonly phone: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly locale: 'ar' | 'en';
  readonly story: string;
}

export const DEMO_CUSTOMERS: readonly DemoCustomer[] = [
  {
    phone: SEED_DEFAULTS.customerPhone,
    nameAr: 'عميل تجريبي',
    nameEn: SEED_DEFAULTS.customerName,
    locale: 'ar',
    story: 'The base demo customer: DEMK-2222-3333-4444 (untouched), a partly used Demo Cafe card, and a pending cash order to redeem.',
  },
  {
    phone: '+963922222222',
    nameAr: 'ليلى حداد',
    nameEn: 'Layla Haddad',
    locale: 'ar',
    story: 'Yasmin Sweets and Cham Books cards: untouched, partly used and fully used, with deduction history.',
  },
  {
    phone: '+963933333333',
    nameAr: 'عمر خوري',
    nameEn: 'Omar Khoury',
    locale: 'en',
    story: 'No cards yet: a pending cash order (payment code ready), a pending order with no payment chosen, and an expired order.',
  },
  {
    phone: '+963944444444',
    nameAr: 'نور المصري',
    nameEn: 'Nour Al-Masri',
    locale: 'ar',
    story: 'Cards at several merchants, including an expired Demo Cafe card.',
  },
];

export type DemoApp = 'merchant' | 'partner' | 'admin';

export interface DemoStaffAccount {
  readonly app: DemoApp;
  readonly appUrl: string;
  readonly email: string;
  readonly password: string;
  readonly totpSecret: string;
  readonly role: string;
  readonly scope: string;
}

const BASE32 = /^[A-Z2-7]+$/;

/**
 * `SEED_FIXED_TOTP_SECRET` (local seed only): one base32 secret for every demo staff account, so a single
 * authenticator entry (or one `oathtool` call) works everywhere. Returns undefined when unset.
 */
export function resolveFixedTotpSecret(raw: string | undefined): string | undefined {
  const value = raw?.trim().toUpperCase().replace(/\s+/g, '');
  if (!value) return undefined;
  if (!BASE32.test(value) || value.length < 16) {
    throw new Error('SEED_FIXED_TOTP_SECRET must be a base32 string (A-Z, 2-7) of at least 16 characters');
  }
  return value;
}

export function demoStaffAccounts(fixedTotpSecret?: string): readonly DemoStaffAccount[] {
  const d = SEED_DEFAULTS;
  const secret = (fallback: string): string => fixedTotpSecret ?? fallback;
  return [
    { app: 'merchant', appUrl: 'http://localhost:3001', email: d.merchantAdminEmail, password: d.merchantPassword, totpSecret: secret(d.merchantTotpSecret), role: 'merchant_admin', scope: 'Demo Cafe, all branches' },
    { app: 'merchant', appUrl: 'http://localhost:3001', email: d.merchantManagerEmail, password: d.merchantPassword, totpSecret: secret(d.merchantTotpSecret), role: 'merchant_branch_manager', scope: 'Demo Cafe, Damascus branch' },
    { app: 'merchant', appUrl: 'http://localhost:3001', email: d.merchantCashierEmail, password: d.merchantPassword, totpSecret: secret(d.merchantTotpSecret), role: 'merchant_cashier', scope: 'Demo Cafe, Damascus branch' },
    { app: 'merchant', appUrl: 'http://localhost:3001', email: d.yasminAdminEmail, password: d.merchantPassword, totpSecret: secret(d.merchantTotpSecret), role: 'merchant_admin', scope: 'Yasmin Sweets, all branches' },
    { app: 'merchant', appUrl: 'http://localhost:3001', email: d.yasminCashierEmail, password: d.merchantPassword, totpSecret: secret(d.merchantTotpSecret), role: 'merchant_cashier', scope: 'Yasmin Sweets, Damascus branch' },
    { app: 'partner', appUrl: 'http://localhost:3002', email: d.partnerAdminEmail, password: d.cashierPassword, totpSecret: secret(d.cashierTotpSecret), role: 'partner_admin', scope: 'Demo Exchange (2% commission), all shops' },
    { app: 'partner', appUrl: 'http://localhost:3002', email: d.cashierEmail, password: d.cashierPassword, totpSecret: secret(d.cashierTotpSecret), role: 'partner_cashier', scope: 'Demo Exchange, Midan shop' },
    { app: 'partner', appUrl: 'http://localhost:3002', email: d.chamAdminEmail, password: d.cashierPassword, totpSecret: secret(d.cashierTotpSecret), role: 'partner_admin', scope: 'Cham Exchange (1.5% commission), all shops' },
    { app: 'partner', appUrl: 'http://localhost:3002', email: d.chamCashierEmail, password: d.cashierPassword, totpSecret: secret(d.cashierTotpSecret), role: 'partner_cashier', scope: 'Cham Exchange, Aleppo shop' },
    { app: 'admin', appUrl: 'http://localhost:3003', email: d.adminRequesterEmail, password: d.adminPassword, totpSecret: secret(d.adminRequesterTotpSecret), role: 'company_operations (requester)', scope: 'Company admin' },
    { app: 'admin', appUrl: 'http://localhost:3003', email: d.adminApproverEmail, password: d.adminPassword, totpSecret: secret(d.adminApproverTotpSecret), role: 'company_finance (approver)', scope: 'Company admin' },
  ];
}

export function otpauthUri(account: Pick<DemoStaffAccount, 'app' | 'email' | 'totpSecret'>): string {
  const issuer = `GIFTY ${account.app}`;
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account.email)}?secret=${account.totpSecret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}
