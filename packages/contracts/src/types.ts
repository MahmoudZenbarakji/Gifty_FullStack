export type OrderStatus = 'pending_payment' | 'paid' | 'cancelled' | 'expired' | 'voided';
export type PaymentMethod =
  | 'bank_card'
  | 'syriatel_cash'
  | 'mtn_cash'
  | 'shamcash'
  | 'partner_cash'
  | 'merchant_exception';
export type PaymentCodeStatus = 'pending' | 'paid' | 'expired' | 'cancelled' | 'voided';
export type GiftCardStatus = 'active' | 'partially_used' | 'fully_used' | 'expired' | 'blocked' | 'voided';

export interface ProductDto {
  readonly id: string;
  readonly merchantId: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly descriptionAr: string | null;
  readonly descriptionEn: string | null;
  readonly currencyCode: string;
  readonly fixedAmountsMinor: readonly string[];
  readonly allowCustomAmount: boolean;
  readonly minAmountMinor: string;
  readonly maxAmountMinor: string;
  readonly validityDays: number;
}

/** Public / admin category labels for customer catalog filters. */
export interface CatalogCategoryDto {
  readonly id: string;
  readonly slug: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly sortOrder: number;
  readonly status: 'active' | 'suspended' | 'contract_ended';
}

export interface MerchantDto {
  readonly id: string;
  readonly slug: string;
  readonly displayNameAr: string;
  readonly displayNameEn: string;
  readonly currencyCode: string;
  readonly category: string | null;
  readonly brandColor: string | null;
  readonly products: readonly ProductDto[];
}

export interface PartnerShopDto {
  readonly id: string;
  readonly partnerNameAr: string;
  readonly partnerNameEn: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly city: string;
  readonly address: string | null;
  readonly openingHours: string | null;
}

export interface PaymentCodeDto {
  readonly id: string;
  readonly code: string;
  readonly status: PaymentCodeStatus;
  readonly amountMinor: string;
  readonly currencyCode: string;
  readonly expiresAt: string;
}

export interface OrderDto {
  readonly id: string;
  readonly orderNumber: string;
  readonly status: OrderStatus;
  readonly paymentMethod: PaymentMethod | null;
  readonly amountMinor: string;
  readonly currencyCode: string;
  readonly merchantId: string;
  readonly merchantNameAr: string;
  readonly merchantNameEn: string;
  readonly merchantCategory?: string | null;
  readonly merchantBrandColor?: string | null;
  readonly productId: string;
  readonly createdAt: string;
  readonly paidAt: string | null;
  readonly paymentCode: PaymentCodeDto | null;
  readonly paymentIntent: {
    readonly provider: string;
    readonly rail: string;
    readonly status: 'initiated' | 'succeeded' | 'failed';
    readonly mode: 'stub' | 'live';
  } | null;
  readonly cardId: string | null;
}

export interface CardSummaryDto {
  readonly id: string;
  readonly maskedCode: string;
  readonly status: GiftCardStatus;
  readonly merchantNameAr: string;
  readonly merchantNameEn: string;
  readonly merchantCategory?: string | null;
  readonly merchantBrandColor?: string | null;
  readonly balanceMinor: string;
  readonly faceValueMinor: string;
  readonly currencyCode: string;
  readonly issuedAt: string;
  readonly expiresAt: string;
}

export interface CardHistoryItemDto {
  readonly id: string;
  readonly type: 'issued' | 'deduction' | 'adjustment';
  readonly amountMinor: string;
  readonly balanceAfterMinor: string;
  readonly occurredAt: string;
  /** Present for deductions: where and under which receipt the card was used. */
  readonly branchNameAr?: string | null;
  readonly branchNameEn?: string | null;
  readonly receiptNumber?: string | null;
}

export interface CardDetailDto extends CardSummaryDto {
  readonly orderId: string;
  readonly history: readonly CardHistoryItemDto[];
  /** Present once the owner has created a gift share link. */
  readonly shareToken?: string | null;
  /** When the recipient opened the gift link (null until first open). */
  readonly giftOpenedAt?: string | null;
}

export interface RevealedCodeDto {
  readonly cardId: string;
  readonly code: string;
}

/** Owner response after ensuring a shareable gift link exists. */
export interface GiftShareLinkDto {
  readonly cardId: string;
  readonly shareToken: string;
  readonly path: string;
  readonly giftOpenedAt: string | null;
}

/**
 * Public gift unbox payload. Never includes the full card code — only merchant,
 * amounts, and opened state for the recipient animation.
 */
export interface GiftUnboxDto {
  readonly shareToken: string;
  readonly merchantNameAr: string;
  readonly merchantNameEn: string;
  readonly merchantBrandColor: string | null;
  readonly balanceMinor: string;
  readonly faceValueMinor: string;
  readonly currencyCode: string;
  readonly status: GiftCardStatus;
  readonly maskedCode: string;
  readonly giftOpenedAt: string | null;
}

export interface SessionUserDto {
  readonly id: string;
  readonly realm: 'customer' | 'partner_staff' | 'merchant_staff' | 'company_admin';
  readonly role: string;
  readonly displayName: string | null;
  readonly shopId?: string | null;
  readonly partnerId?: string | null;
  readonly merchantId?: string | null;
  readonly branchId?: string | null;
  readonly merchantNameAr?: string | null;
  readonly merchantNameEn?: string | null;
  readonly branchNameAr?: string | null;
  readonly branchNameEn?: string | null;
}

export interface SessionDto {
  readonly token: string;
  readonly expiresAt: string;
  readonly user: SessionUserDto;
}

export interface OtpRequestResultDto {
  readonly status: 'sent';
  readonly deliveryMode: 'stub' | 'live';
  readonly expiresInSeconds: number;
  /** Present only in local/testing when stub SMS is used or OTP_EXPOSE_DEV_CODE is on (never production). */
  readonly devCode?: string;
}

export type PartnerLookupState = 'pending' | 'paid' | 'expired' | 'cancelled' | 'voided' | 'invalid';

export interface PartnerLookupDto {
  readonly state: PartnerLookupState;
  readonly paymentCodeId?: string;
  readonly code?: string;
  readonly amountMinor?: string;
  readonly currencyCode?: string;
  readonly orderNumber?: string;
  readonly merchantNameAr?: string;
  readonly merchantNameEn?: string;
  readonly customerMaskedName?: string;
  readonly expiresAt?: string;
}

export interface RedeemResultDto {
  readonly paymentCodeId: string;
  readonly orderId: string;
  readonly orderNumber: string;
  readonly amountMinor: string;
  readonly currencyCode: string;
  readonly redeemedAt: string;
  readonly cardId: string;
}

export interface RedemptionListItemDto {
  readonly paymentCodeId: string;
  readonly orderNumber: string;
  readonly amountMinor: string;
  readonly currencyCode: string;
  readonly redeemedAt: string;
  readonly shopId: string;
}

export interface RedemptionListDto {
  readonly items: readonly RedemptionListItemDto[];
  readonly todayTotalMinor: string;
  readonly currencyCode: string;
}

export interface OrderLiveEventDto {
  readonly type:
    | 'snapshot'
    | 'ORDER_PAID_BY_PARTNER'
    | 'ORDER_PAID_ONLINE'
    | 'ORDER_PAID_MERCHANT_EXCEPTION'
    | 'ORDER_EXPIRED';
  readonly orderId: string;
  readonly status: OrderStatus;
  readonly cardId: string | null;
}

export interface ApiErrorBody {
  readonly statusCode: number;
  readonly message: string | readonly string[];
  readonly error?: string;
  readonly code?: string;
}

/** Redis Pub/Sub channel carrying live order events for one customer. */
export const CUSTOMER_EVENTS_CHANNEL_PREFIX = 'gifty:events:customer:';

export function customerEventsChannel(customerId: string): string {
  return `${CUSTOMER_EVENTS_CHANNEL_PREFIX}${customerId}`;
}

export type MerchantLookupState = 'valid' | 'expired' | 'fully_used' | 'blocked' | 'invalid';

/** `invalid` covers unknown codes AND cards of other merchants, so a code can never be probed across tenants. */
export interface MerchantCardLookupDto {
  readonly state: MerchantLookupState;
  readonly cardId?: string;
  readonly maskedCode?: string;
  readonly status?: GiftCardStatus;
  readonly balanceMinor?: string;
  readonly faceValueMinor?: string;
  readonly currencyCode?: string;
  readonly issuedAt?: string;
  readonly expiresAt?: string;
  readonly merchantNameAr?: string;
  readonly merchantNameEn?: string;
  readonly canDeduct?: boolean;
}

export interface DeductionReceiptDto {
  readonly deductionId: string;
  readonly receiptNumber: string;
  readonly cardId: string;
  readonly maskedCode: string;
  readonly amountMinor: string;
  readonly balanceBeforeMinor: string;
  readonly balanceAfterMinor: string;
  readonly currencyCode: string;
  readonly spentAt: string;
  readonly reference: string | null;
  readonly merchantNameAr: string;
  readonly merchantNameEn: string;
  readonly branchId: string;
  readonly branchNameAr: string;
  readonly branchNameEn: string;
  readonly cashierName: string | null;
  readonly cardStatus: GiftCardStatus;
}

export interface DeductionListDto {
  readonly items: readonly DeductionReceiptDto[];
  readonly todayTotalMinor: string;
  readonly currencyCode: string;
}

/** Sellable gift-card template owned by the signed-in merchant (category inherited from onboarding). */
export interface MerchantProductDto {
  readonly id: string;
  readonly merchantId: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly descriptionAr: string | null;
  readonly descriptionEn: string | null;
  readonly currencyCode: string;
  readonly fixedAmountsMinor: readonly string[];
  readonly allowCustomAmount: boolean;
  readonly minAmountMinor: string;
  readonly maxAmountMinor: string;
  readonly validityDays: number;
  readonly status: 'active' | 'suspended' | 'contract_ended';
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Onboarding category auto-attached to every merchant product / exception issue. */
export interface MerchantCategoryContextDto {
  readonly slug: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly status: 'active' | 'suspended' | 'contract_ended';
}

export interface MerchantProductsListDto {
  readonly category: MerchantCategoryContextDto | null;
  readonly currencyCode: string;
  readonly items: readonly MerchantProductDto[];
}

export type ExceptionReasonKind = 'compensation' | 'in_store_gift' | 'other';

/** Returned once after a logged exception issue; plaintext `code` is never re-fetched. */
export interface MerchantExceptionIssueDto {
  readonly cardId: string;
  readonly orderId: string;
  readonly orderNumber: string;
  readonly productId: string;
  readonly amountMinor: string;
  readonly currencyCode: string;
  readonly maskedCode: string;
  /** Plaintext card code, shown once so staff can hand the gift to the customer. */
  readonly code: string;
  readonly expiresAt: string;
  readonly customerPhoneMasked: string;
  readonly categorySlug: string | null;
  readonly reasonKind: ExceptionReasonKind;
}

export interface MerchantBranchDto {
  readonly id: string;
  readonly code: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly city: string;
}
