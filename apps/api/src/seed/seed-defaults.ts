/** Publicly documented, local-only credentials. The seed refuses to run outside local/testing. */
export const SEED_DEFAULTS = {
  merchantSlug: 'demo-cafe',
  partnerSlug: 'demo-exchange',
  shopCode: 'DAMASCUS-01',
  cashierEmail: 'cashier@demo-exchange.gifty.test',
  cashierPassword: 'Cashier#Local1234',
  cashierTotpSecret: 'JBSWY3DPEHPK3PXP',
  partnerAdminEmail: 'admin@demo-exchange.gifty.test',
  merchantBranchCode: 'DAMASCUS-01',
  merchantSecondBranchCode: 'ALEPPO-01',
  merchantCashierEmail: 'cashier@demo-cafe.gifty.test',
  merchantManagerEmail: 'manager@demo-cafe.gifty.test',
  merchantAdminEmail: 'admin@demo-cafe.gifty.test',
  merchantPassword: 'Merchant#Local1234',
  merchantTotpSecret: 'KRSXG5CTMVRXEZLU',
  /** Issued to the demo customer at seed time (50,000 SYP) so the merchant deduct flow can be tried at once. */
  demoCardCode: 'DEMK-2222-3333-4444',
  demoCardFaceMinor: 5_000_000n,
  /** Demo commission rates so settlements show a non-zero commission line (basis points). */
  merchantCommissionBps: 500,
  partnerCommissionBps: 200,
  customerPhone: '+963911111111',
  customerName: 'Demo Customer',
  /** SYP minor units: 1 SYP = 100 minor. */
  dailyCashLimitMinor: 500_000_000n,
  totalCashLimitMinor: 5_000_000_000n,
  /** Company admins: each needs its own authenticator entry; they approve each other's requests. */
  adminRequesterEmail: 'requester@admin.gifty.test',
  adminApproverEmail: 'approver@admin.gifty.test',
  adminPassword: 'Admin#Local1234',
  adminRequesterTotpSecret: 'MFRGGZDFMZTWQ2LK',
  adminApproverTotpSecret: 'ONSWG4TFOQYTEMZU',
  /** Extra demo tenants (see seed-demo.ts). Same local passwords and TOTP secrets as the original demo accounts. */
  yasminMerchantSlug: 'yasmin-sweets',
  yasminAdminEmail: 'admin@yasmin-sweets.gifty.test',
  yasminCashierEmail: 'cashier@yasmin-sweets.gifty.test',
  chamPartnerSlug: 'cham-exchange',
  chamPartnerCommissionBps: 150,
  chamAdminEmail: 'admin@cham-exchange.gifty.test',
  chamCashierEmail: 'cashier@cham-exchange.gifty.test',
  /** Cash payment codes of pending demo orders: a cashier can look these up and Redeem them. */
  pendingCashCodeOmar: 'SEEDK-CASH7',
  pendingCashCodeDemo: 'SEEDM-CASH8',
} as const;
