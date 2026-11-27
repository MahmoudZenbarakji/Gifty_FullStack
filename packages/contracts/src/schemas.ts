import { z } from 'zod';

export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._-]{8,128}$/;

const minorUnitsString = z
  .string()
  .regex(/^[1-9]\d{0,14}$/, 'amountMinor must be a positive integer string in minor units');

export const contactChannelSchema = z.enum(['sms', 'email']);

export const requestOtpSchema = z.object({
  channel: contactChannelSchema,
  destination: z.string().min(3).max(255),
  locale: z.enum(['ar', 'en']).optional(),
});
export type RequestOtpBody = z.infer<typeof requestOtpSchema>;

export const verifyOtpSchema = requestOtpSchema.extend({
  code: z.string().regex(/^\d{6}$/, 'code must be 6 digits'),
  displayName: z.string().trim().min(1).max(160).optional(),
  locale: z.enum(['ar', 'en']).optional(),
});
export type VerifyOtpBody = z.infer<typeof verifyOtpSchema>;

export const partnerLoginSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(1).max(256),
  totpCode: z.string().regex(/^\d{6}$/, 'totpCode must be 6 digits'),
});
export type PartnerLoginBody = z.infer<typeof partnerLoginSchema>;

export const ONLINE_RAILS = ['bank_card', 'syriatel_cash', 'mtn_cash', 'shamcash'] as const;
export type OnlineRail = (typeof ONLINE_RAILS)[number];

export const createOrderSchema = z.object({
  productId: z.string().uuid(),
  amountMinor: minorUnitsString,
});
export type CreateOrderBody = z.infer<typeof createOrderSchema>;

export const payOnlineSchema = z.object({
  rail: z.enum(ONLINE_RAILS),
});
export type PayOnlineBody = z.infer<typeof payOnlineSchema>;

export const stubPaymentOutcomeSchema = z.object({
  outcome: z.enum(['succeeded', 'failed']).default('succeeded'),
});
export type StubPaymentOutcomeBody = z.infer<typeof stubPaymentOutcomeSchema>;

export const stubWebhookEventSchema = z.object({
  id: z.string().min(8).max(128),
  type: z.enum(['payment.succeeded', 'payment.failed']),
  providerIntentId: z.string().min(1).max(128),
  amountMinor: minorUnitsString,
  currencyCode: z.string().regex(/^[A-Z]{3}$/),
});
export type StubWebhookEvent = z.infer<typeof stubWebhookEventSchema>;

export const lookupPaymentCodeSchema = z.object({
  code: z.string().min(4).max(32),
});
export type LookupPaymentCodeBody = z.infer<typeof lookupPaymentCodeSchema>;

export const merchantLoginSchema = partnerLoginSchema;
export type MerchantLoginBody = PartnerLoginBody;

export const lookupCardSchema = z.object({
  code: z.string().trim().min(8).max(48),
});
export type LookupCardBody = z.infer<typeof lookupCardSchema>;

export const deductCardSchema = z.object({
  amountMinor: minorUnitsString,
  reference: z.string().trim().min(1).max(120).optional(),
  branchId: z.string().uuid().optional(),
});
export type DeductCardBody = z.infer<typeof deductCardSchema>;

export const adminLoginSchema = partnerLoginSchema;
export type AdminLoginBody = PartnerLoginBody;

/** Every maker-checker request and rejection must say why; the text is stored and audited. */
const correctionReasonSchema = z.string().trim().min(10, 'reason must be at least 10 characters').max(1000);

export const createApprovalSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('balance_adjustment'),
    cardId: z.string().uuid(),
    direction: z.enum(['credit', 'debit']),
    amountMinor: minorUnitsString,
    reason: correctionReasonSchema,
  }),
  z.object({
    type: z.literal('deduction_reversal'),
    deductionId: z.string().uuid(),
    reason: correctionReasonSchema,
  }),
  z.object({
    type: z.literal('redeem_void'),
    paymentCodeId: z.string().uuid(),
    reason: correctionReasonSchema,
  }),
]);
export type CreateApprovalBody = z.infer<typeof createApprovalSchema>;

export const approveApprovalSchema = z.object({
  note: z.string().trim().max(500).optional(),
});
export type ApproveApprovalBody = z.infer<typeof approveApprovalSchema>;

export const rejectApprovalSchema = z.object({
  reason: z.string().trim().min(5, 'reason must be at least 5 characters').max(1000),
});
export type RejectApprovalBody = z.infer<typeof rejectApprovalSchema>;

const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD');

export const SETTLEMENT_KINDS = ['partner_cash', 'merchant_payout'] as const;
export const SETTLEMENT_STATUSES = ['proposed', 'approved', 'settled', 'rejected', 'cancelled'] as const;

export const proposeSettlementSchema = z.object({
  kind: z.enum(SETTLEMENT_KINDS),
  subjectId: z.string().uuid(),
  from: dateOnlySchema,
  to: dateOnlySchema,
  reason: z.string().trim().min(5, 'reason must be at least 5 characters').max(500),
});
export type ProposeSettlementBody = z.infer<typeof proposeSettlementSchema>;

export const previewSettlementSchema = proposeSettlementSchema.omit({ reason: true });
export type PreviewSettlementQuery = z.infer<typeof previewSettlementSchema>;

export const approveSettlementSchema = approveApprovalSchema;
export type ApproveSettlementBody = ApproveApprovalBody;

export const rejectSettlementSchema = rejectApprovalSchema;
export type RejectSettlementBody = RejectApprovalBody;

export const markSettlementSettledSchema = z.object({
  paymentReference: z.string().trim().min(3, 'reference must be at least 3 characters').max(120),
});
export type MarkSettlementSettledBody = z.infer<typeof markSettlementSettledSchema>;
