import { describe, expect, it } from 'vitest';
import {
  addMoney,
  apiEnvSchema,
  createMoney,
  formatMinorUnits,
  getLocaleDirection,
  hasPermission,
  isIpAllowlisted,
  realmRequiresTotp,
  roleMatchesRealm,
  subtractMoney,
  toMinorUnits,
} from '../index';

describe('@gifty/config money primitives', () => {
  it('handles integer minor units accurately without floats', () => {
    const a = createMoney(100_000, 'SYP');
    const b = createMoney('25000', 'SYP');
    const sum = addMoney(a, b);
    const diff = subtractMoney(a, b);

    expect(sum.amountMinor).toBe(125_000n);
    expect(diff.amountMinor).toBe(75_000n);
    expect(formatMinorUnits(sum.amountMinor, sum.currencyCode, 2)).toBe('1250.00 SYP');
  });

  it('rejects floating-point numbers and invalid strings', () => {
    expect(() => toMinorUnits(12.34)).toThrow(RangeError);
    expect(() => toMinorUnits('12.34')).toThrow(RangeError);
    expect(() => createMoney(100, 'us')).toThrow();
  });

  it('rejects cross-currency arithmetic', () => {
    const syp = createMoney(10_000, 'SYP');
    const usd = createMoney(100, 'USD');
    expect(() => addMoney(syp, usd)).toThrow('Currency mismatch');
  });
});

describe('@gifty/config auth & RBAC rules', () => {
  it('enforces mandatory TOTP for staff and admin realms only', () => {
    expect(realmRequiresTotp('customer')).toBe(false);
    expect(realmRequiresTotp('merchant_staff')).toBe(true);
    expect(realmRequiresTotp('partner_staff')).toBe(true);
    expect(realmRequiresTotp('company_admin')).toBe(true);
  });

  it('enforces role-to-realm binding and least privilege', () => {
    expect(roleMatchesRealm('merchant_cashier', 'merchant_staff')).toBe(true);
    expect(roleMatchesRealm('merchant_cashier', 'partner_staff')).toBe(false);
    expect(hasPermission('merchant_cashier', 'merchant:cards:deduct')).toBe(true);
    expect(hasPermission('merchant_cashier', 'merchant:staff:manage')).toBe(false);
    expect(hasPermission('merchant_cashier', 'merchant:products:manage')).toBe(false);
    expect(hasPermission('merchant_admin', 'merchant:products:manage')).toBe(true);
    expect(hasPermission('merchant_admin', 'merchant:cards:issue_exception')).toBe(true);
    expect(hasPermission('merchant_branch_manager', 'merchant:cards:issue_exception')).toBe(false);
    expect(hasPermission('company_auditor', 'admin:ledger:read')).toBe(true);
    expect(hasPermission('company_auditor', 'admin:approvals:decide')).toBe(false);
  });
});

describe('@gifty/config i18n & env helpers', () => {
  it('returns RTL for Arabic and LTR for English', () => {
    expect(getLocaleDirection('ar')).toBe('rtl');
    expect(getLocaleDirection('en')).toBe('ltr');
  });

  it('validates locked pilot defaults in apiEnvSchema', () => {
    const parsed = apiEnvSchema.parse({
      DATABASE_URL: 'postgresql://gifty:dev@localhost:5432/gifty',
      REDIS_URL: 'redis://localhost:6379',
    });
    expect(parsed.MARKET_COUNTRY_CODE).toBe('SY');
    expect(parsed.ONLINE_PAYMENTS_MODE).toBe('stub');
    expect(parsed.PARTNER_CASH_ENABLED).toBe(true);
  });

  it('matches IPv4 and IPv4-mapped IPv6 addresses in allowlist', () => {
    expect(isIpAllowlisted('::ffff:127.0.0.1', ['127.0.0.1'])).toBe(true);
    expect(isIpAllowlisted('203.0.113.10', ['127.0.0.1'])).toBe(false);
  });

  it('supports IPv4 CIDR ranges and rejects malformed entries', () => {
    expect(isIpAllowlisted('203.0.113.77', ['203.0.113.0/24'])).toBe(true);
    expect(isIpAllowlisted('203.0.114.1', ['203.0.113.0/24'])).toBe(false);
    expect(isIpAllowlisted('10.1.2.3', ['10.0.0.0/8', '192.168.0.1'])).toBe(true);
    expect(isIpAllowlisted('198.51.100.9', ['198.51.100.9/32'])).toBe(true);
    expect(isIpAllowlisted('198.51.100.10', ['198.51.100.9/32'])).toBe(false);
    expect(isIpAllowlisted('1.2.3.4', ['1.2.3.0/33', '1.2.3.0/x', 'nonsense/8'])).toBe(false);
    expect(isIpAllowlisted(undefined, ['0.0.0.0/0'])).toBe(false);
  });
});
