import { z } from 'zod';

export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._-]{8,128}$/;

const minorUnitsString = z
  .string()
  .regex(/^[1-9]\d{0,14}$/, 'amountMinor must be a positive integer string in minor units');

export const contactChannelSchema = z.enum(['sms', 'email']);

export const requestOtpSchema = z.object({
  channel: contactChannelSchema,
  destination: z.string().min(3).max(255),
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
