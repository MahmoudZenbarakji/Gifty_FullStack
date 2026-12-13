import { pgEnum } from 'drizzle-orm/pg-core';

export const authRealmEnum = pgEnum('auth_realm', [
  'customer',
  'merchant_staff',
  'partner_staff',
  'company_admin',
]);

export const roleEnum = pgEnum('app_role', [
  'customer',
  'merchant_cashier',
  'merchant_branch_manager',
  'merchant_admin',
  'partner_cashier',
  'partner_shop_manager',
  'partner_admin',
  'company_super_admin',
  'company_operations',
  'company_finance',
  'company_support',
  'company_risk_fraud',
  'company_auditor',
]);

export const userStatusEnum = pgEnum('user_status', ['active', 'suspended', 'anonymized']);

export const tenantStatusEnum = pgEnum('tenant_status', [
  'active',
  'suspended',
  'contract_ended',
]);

export const ledgerAccountTypeEnum = pgEnum('ledger_account_type', [
  'asset',
  'liability',
  'revenue',
  'expense',
  'equity',
]);

export const ledgerEntryDirectionEnum = pgEnum('ledger_entry_direction', ['debit', 'credit']);

export const approvalStatusEnum = pgEnum('approval_status', [
  'pending',
  'approved',
  'rejected',
  'cancelled',
]);

export const auditOutcomeEnum = pgEnum('audit_outcome', ['success', 'failure', 'denied']);

export const idempotencyStatusEnum = pgEnum('idempotency_status', [
  'in_progress',
  'completed',
  'failed',
]);

export const outboxStatusEnum = pgEnum('outbox_status', ['pending', 'published', 'failed']);

export const orderStatusEnum = pgEnum('order_status', [
  'pending_payment',
  'paid',
  'cancelled',
  'expired',
  'voided',
]);

export const paymentMethodEnum = pgEnum('payment_method', [
  'bank_card',
  'syriatel_cash',
  'mtn_cash',
  'shamcash',
  'partner_cash',
  /** Merchant one-off exception issue (compensation / in-store gift); not a customer purchase rail. */
  'merchant_exception',
]);

export const paymentIntentStatusEnum = pgEnum('payment_intent_status', [
  'initiated',
  'succeeded',
  'failed',
]);

export const paymentCodeStatusEnum = pgEnum('payment_code_status', [
  'pending',
  'paid',
  'expired',
  'cancelled',
  'voided',
]);

export const giftCardStatusEnum = pgEnum('gift_card_status', [
  'active',
  'partially_used',
  'fully_used',
  'expired',
  'blocked',
  'voided',
]);

export const otpChannelEnum = pgEnum('otp_channel', ['sms', 'email']);

export const settlementKindEnum = pgEnum('settlement_kind', ['partner_cash', 'merchant_payout']);

export const settlementStatusEnum = pgEnum('settlement_status', [
  'proposed',
  'approved',
  'settled',
  'rejected',
  'cancelled',
]);
