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

const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'slug must be lowercase kebab-case')
  .min(2)
  .max(40);

const brandColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9A-Fa-f]{6}$/, 'brandColor must be #RRGGBB')
  .nullable()
  .optional();

const tenantStatusSchema = z.enum(['active', 'suspended', 'contract_ended']);

export const createCatalogCategorySchema = z.object({
  slug: slugSchema,
  nameAr: z.string().trim().min(1).max(120),
  nameEn: z.string().trim().min(1).max(120),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
  status: tenantStatusSchema.optional(),
});
export type CreateCatalogCategoryBody = z.infer<typeof createCatalogCategorySchema>;

export const updateCatalogCategorySchema = z
  .object({
    nameAr: z.string().trim().min(1).max(120).optional(),
    nameEn: z.string().trim().min(1).max(120).optional(),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
    status: tenantStatusSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'at least one field is required' });
export type UpdateCatalogCategoryBody = z.infer<typeof updateCatalogCategorySchema>;

const branchCreateSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9._-]+$/, 'branch code must be alphanumeric'),
  nameAr: z.string().trim().min(1).max(200),
  nameEn: z.string().trim().min(1).max(200),
  city: z.string().trim().min(1).max(120),
  address: z.string().trim().max(500).optional(),
});

export const createAdminMerchantSchema = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'slug must be lowercase kebab-case')
    .min(2)
    .max(120),
  legalName: z.string().trim().min(1).max(200),
  displayNameAr: z.string().trim().min(1).max(200),
  displayNameEn: z.string().trim().min(1).max(200),
  category: slugSchema.nullable().optional(),
  brandColor: brandColorSchema,
  commissionBps: z.number().int().min(0).max(9_999).optional(),
  status: tenantStatusSchema.optional(),
  branch: branchCreateSchema.optional(),
});
export type CreateAdminMerchantBody = z.infer<typeof createAdminMerchantSchema>;

export const updateAdminMerchantSchema = z
  .object({
    legalName: z.string().trim().min(1).max(200).optional(),
    displayNameAr: z.string().trim().min(1).max(200).optional(),
    displayNameEn: z.string().trim().min(1).max(200).optional(),
    category: slugSchema.nullable().optional(),
    brandColor: brandColorSchema,
    commissionBps: z.number().int().min(0).max(9_999).optional(),
    status: tenantStatusSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'at least one field is required' });
export type UpdateAdminMerchantBody = z.infer<typeof updateAdminMerchantSchema>;

const fixedAmountsSchema = z
  .array(minorUnitsString)
  .max(40)
  .superRefine((amounts, ctx) => {
    const seen = new Set<string>();
    for (const amount of amounts) {
      if (seen.has(amount)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'fixed amounts must be unique' });
        return;
      }
      seen.add(amount);
    }
  });

export const createAdminProductSchema = z
  .object({
    nameAr: z.string().trim().min(1).max(200),
    nameEn: z.string().trim().min(1).max(200),
    descriptionAr: z.string().trim().max(2000).nullable().optional(),
    descriptionEn: z.string().trim().max(2000).nullable().optional(),
    fixedAmountsMinor: fixedAmountsSchema.default([]),
    allowCustomAmount: z.boolean().default(true),
    minAmountMinor: minorUnitsString,
    maxAmountMinor: minorUnitsString,
    validityDays: z.number().int().min(1).max(3650).default(365),
    status: tenantStatusSchema.optional(),
  })
  .superRefine((value, ctx) => {
    const min = BigInt(value.minAmountMinor);
    const max = BigInt(value.maxAmountMinor);
    if (max < min) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'maxAmountMinor must be >= minAmountMinor', path: ['maxAmountMinor'] });
    }
    if (!value.allowCustomAmount && value.fixedAmountsMinor.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'provide fixedAmountsMinor or allowCustomAmount',
        path: ['fixedAmountsMinor'],
      });
    }
    for (const amount of value.fixedAmountsMinor) {
      const n = BigInt(amount);
      if (n < min || n > max) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'each fixed amount must be within min/max',
          path: ['fixedAmountsMinor'],
        });
        return;
      }
    }
  });
export type CreateAdminProductBody = z.infer<typeof createAdminProductSchema>;

export const updateAdminProductSchema = z
  .object({
    nameAr: z.string().trim().min(1).max(200).optional(),
    nameEn: z.string().trim().min(1).max(200).optional(),
    descriptionAr: z.string().trim().max(2000).nullable().optional(),
    descriptionEn: z.string().trim().max(2000).nullable().optional(),
    fixedAmountsMinor: fixedAmountsSchema.optional(),
    allowCustomAmount: z.boolean().optional(),
    minAmountMinor: minorUnitsString.optional(),
    maxAmountMinor: minorUnitsString.optional(),
    validityDays: z.number().int().min(1).max(3650).optional(),
    status: tenantStatusSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'at least one field is required' });
export type UpdateAdminProductBody = z.infer<typeof updateAdminProductSchema>;

const shopCreateSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9._-]+$/, 'shop code must be alphanumeric'),
  nameAr: z.string().trim().min(1).max(200),
  nameEn: z.string().trim().min(1).max(200),
  city: z.string().trim().min(1).max(120),
  address: z.string().trim().max(500).optional(),
  openingHours: z.string().trim().max(200).optional(),
});

/** Cash limits may be zero (unlimited disabled until set). */
const nonNegMinorUnitsString = z
  .string()
  .regex(/^(0|[1-9]\d{0,14})$/, 'must be a non-negative integer string in minor units');

export const createAdminPartnerSchema = z.object({
  slug: slugSchema,
  legalName: z.string().trim().min(1).max(200),
  displayNameAr: z.string().trim().min(1).max(200),
  displayNameEn: z.string().trim().min(1).max(200),
  dailyCashLimitMinor: nonNegMinorUnitsString.optional(),
  totalCashLimitMinor: nonNegMinorUnitsString.optional(),
  commissionBps: z.number().int().min(0).max(9_999).optional(),
  status: tenantStatusSchema.optional(),
  shop: shopCreateSchema.optional(),
});
export type CreateAdminPartnerBody = z.infer<typeof createAdminPartnerSchema>;

export const updateAdminPartnerSchema = z
  .object({
    legalName: z.string().trim().min(1).max(200).optional(),
    displayNameAr: z.string().trim().min(1).max(200).optional(),
    displayNameEn: z.string().trim().min(1).max(200).optional(),
    dailyCashLimitMinor: nonNegMinorUnitsString.optional(),
    totalCashLimitMinor: nonNegMinorUnitsString.optional(),
    commissionBps: z.number().int().min(0).max(9_999).optional(),
    status: tenantStatusSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'at least one field is required' });
export type UpdateAdminPartnerBody = z.infer<typeof updateAdminPartnerSchema>;

const optionalStaffPassword = z
  .string()
  .min(12)
  .max(128)
  .regex(/[A-Za-z]/, 'password must include a letter')
  .regex(/[0-9]/, 'password must include a digit')
  .optional();

export const createMerchantStaffSchema = z
  .object({
    email: z.string().trim().email().max(255),
    displayName: z.string().trim().min(1).max(160),
    role: z.enum(['merchant_admin', 'merchant_branch_manager', 'merchant_cashier']),
    branchId: z.string().uuid().nullable().optional(),
    password: optionalStaffPassword,
  })
  .superRefine((value, ctx) => {
    if (value.role !== 'merchant_admin' && !value.branchId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'branchId is required for this role',
        path: ['branchId'],
      });
    }
  });
export type CreateMerchantStaffBody = z.infer<typeof createMerchantStaffSchema>;

export const createPartnerStaffSchema = z.object({
  email: z.string().trim().email().max(255),
  displayName: z.string().trim().min(1).max(160),
  role: z.enum(['partner_admin', 'partner_shop_manager', 'partner_cashier']),
  shopId: z.string().uuid(),
  password: optionalStaffPassword,
});
export type CreatePartnerStaffBody = z.infer<typeof createPartnerStaffSchema>;

export const updateStaffStatusSchema = z.object({
  status: z.enum(['active', 'suspended']),
});
export type UpdateStaffStatusBody = z.infer<typeof updateStaffStatusSchema>;

export const resetStaffCredentialsSchema = z.object({
  /** Optional admin-chosen password; omit to auto-generate. */
  password: optionalStaffPassword,
  /** Must be true — resets wipe the previous TOTP secret permanently. */
  confirm: z.literal(true),
});
export type ResetStaffCredentialsBody = z.infer<typeof resetStaffCredentialsSchema>;

/** Merchant product templates reuse the admin product shape; category is never chosen by merchants. */
export const createMerchantProductSchema = createAdminProductSchema;
export type CreateMerchantProductBody = CreateAdminProductBody;

export const updateMerchantProductSchema = updateAdminProductSchema;
export type UpdateMerchantProductBody = UpdateAdminProductBody;

export const EXCEPTION_REASON_KINDS = ['compensation', 'in_store_gift', 'other'] as const;

/**
 * One-off exception card issue: amount must match an existing product template
 * (fixed tier or allowed custom range). Not a free-form mint of arbitrary amounts.
 */
export const issueExceptionCardSchema = z.object({
  productId: z.string().uuid(),
  amountMinor: minorUnitsString,
  customerPhone: z.string().trim().min(8).max(32),
  customerDisplayName: z.string().trim().min(1).max(160).optional(),
  reasonKind: z.enum(EXCEPTION_REASON_KINDS),
  reason: correctionReasonSchema,
});
export type IssueExceptionCardBody = z.infer<typeof issueExceptionCardSchema>;
