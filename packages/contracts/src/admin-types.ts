import type { CardSummaryDto, GiftCardStatus, OrderStatus, PaymentCodeStatus, PaymentMethod } from './types';

export type ApprovalActionType = 'balance_adjustment' | 'deduction_reversal' | 'redeem_void';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface AdminProfileDto {
  readonly id: string;
  readonly realm: 'company_admin';
  readonly role: string;
  readonly displayName: string | null;
  readonly email: string | null;
  readonly permissions: readonly string[];
  readonly idleTimeoutMinutes: number;
}

export interface AdminActorDto {
  readonly id: string;
  readonly displayName: string | null;
  readonly email: string | null;
}

export interface MoneyByCurrencyDto {
  readonly currencyCode: string;
  readonly amountMinor: string;
}

export interface AdminOverviewDto {
  readonly customers: number;
  readonly cardsIssued: number;
  readonly cardsWithBalance: number;
  readonly ordersPaid: number;
  readonly ordersPending: number;
  readonly outstandingLiability: readonly MoneyByCurrencyDto[];
  readonly partnerCashHeld: readonly MoneyByCurrencyDto[];
  readonly pendingApprovals: number;
  readonly ledger: { readonly ok: boolean; readonly findings: number };
  readonly generatedAt: string;
}

export interface LedgerLinePreviewDto {
  readonly accountCode: string;
  readonly direction: 'debit' | 'credit';
  readonly amountMinor: string;
}

export interface ApprovalDto {
  readonly id: string;
  readonly actionType: ApprovalActionType;
  readonly status: ApprovalStatus;
  readonly targetType: string;
  readonly targetId: string;
  readonly reason: string;
  readonly cardId: string;
  readonly maskedCode: string;
  readonly currencyCode: string;
  /** Absolute amount of the correction. */
  readonly amountMinor: string;
  /** Signed change to the card balance (positive = back onto the card). */
  readonly deltaMinor: string;
  readonly direction: 'credit' | 'debit';
  /** Deduction receipt number or Redeem order number the correction refers to, when any. */
  readonly sourceReference: string | null;
  readonly before: { readonly balanceMinor: string; readonly status: GiftCardStatus };
  readonly after: { readonly balanceMinor: string; readonly status: GiftCardStatus };
  readonly ledgerPreview: readonly LedgerLinePreviewDto[];
  readonly requestedBy: AdminActorDto;
  readonly requestedAt: string;
  readonly decidedBy: AdminActorDto | null;
  readonly decidedAt: string | null;
  readonly decisionReason: string | null;
  readonly executedLedgerTxId: string | null;
  /** True when the viewing admin may approve or reject (pending, not their own, has permission). */
  readonly viewerCanDecide: boolean;
  /** True when the viewing admin is the requester and the request is still pending. */
  readonly viewerCanCancel: boolean;
}

export interface ApprovalListDto {
  readonly items: readonly ApprovalDto[];
}

export interface AdminCustomerDto {
  readonly id: string;
  readonly displayName: string | null;
  readonly maskedPhone: string | null;
  readonly maskedEmail: string | null;
  readonly status: string;
  readonly createdAt: string;
  readonly cardsCount: number;
  readonly ordersCount: number;
}

export interface AdminCardSummaryDto extends CardSummaryDto {
  readonly merchantId: string;
  readonly ownerId: string;
  readonly ownerMaskedName: string;
  readonly orderId: string;
  readonly orderNumber: string;
  readonly paymentMethod: PaymentMethod | null;
}

export interface AdminCardDeductionDto {
  readonly deductionId: string;
  readonly receiptNumber: string;
  readonly amountMinor: string;
  readonly balanceAfterMinor: string;
  readonly branchNameAr: string;
  readonly branchNameEn: string;
  readonly spentAt: string;
  readonly reversed: boolean;
}

export interface AdminCardCorrectionDto {
  readonly id: string;
  readonly kind: ApprovalActionType;
  readonly deltaMinor: string;
  readonly balanceAfterMinor: string;
  readonly approvalRequestId: string;
  readonly ledgerTransactionId: string;
  readonly reason: string;
  readonly createdAt: string;
}

export interface AdminLedgerLineDto {
  readonly transactionId: string;
  readonly txType: string;
  readonly accountCode: string;
  readonly direction: 'debit' | 'credit';
  readonly amountMinor: string;
  readonly reversalOfTxId: string | null;
  readonly createdAt: string;
}

export interface AdminRedeemDto {
  readonly paymentCodeId: string;
  readonly code: string;
  readonly status: PaymentCodeStatus;
  readonly amountMinor: string;
  readonly partnerNameAr: string | null;
  readonly partnerNameEn: string | null;
  readonly shopNameAr: string | null;
  readonly shopNameEn: string | null;
  readonly redeemedAt: string | null;
  readonly voided: boolean;
}

export interface AdminCardDetailDto {
  readonly card: AdminCardSummaryDto;
  readonly redeem: AdminRedeemDto | null;
  readonly deductions: readonly AdminCardDeductionDto[];
  readonly corrections: readonly AdminCardCorrectionDto[];
  readonly ledger: readonly AdminLedgerLineDto[];
  readonly approvals: readonly ApprovalDto[];
}

export interface AdminOrderDto {
  readonly id: string;
  readonly orderNumber: string;
  readonly status: OrderStatus;
  readonly paymentMethod: PaymentMethod | null;
  readonly amountMinor: string;
  readonly currencyCode: string;
  readonly merchantNameAr: string;
  readonly merchantNameEn: string;
  readonly customerMaskedName: string;
  readonly createdAt: string;
  readonly paidAt: string | null;
  readonly cardId: string | null;
}

export interface AuditLogDto {
  readonly id: string;
  readonly createdAt: string;
  readonly action: string;
  readonly outcome: 'success' | 'failure' | 'denied';
  readonly actorRealm: string;
  readonly actorRole: string;
  readonly actorId: string;
  readonly targetType: string | null;
  readonly targetId: string | null;
  readonly ipAddress: string | null;
  readonly correlationId: string;
  readonly metadata: Record<string, unknown>;
}

export interface ListDto<T> {
  readonly items: readonly T[];
}

export interface AdminMerchantBranchDto {
  readonly id: string;
  readonly code: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly city: string;
  readonly address: string | null;
  readonly status: 'active' | 'suspended' | 'contract_ended';
}

export interface AdminMerchantDto {
  readonly id: string;
  readonly slug: string;
  readonly legalName: string;
  readonly displayNameAr: string;
  readonly displayNameEn: string;
  readonly currencyCode: string;
  readonly category: string | null;
  readonly brandColor: string | null;
  readonly commissionBps: number;
  readonly status: 'active' | 'suspended' | 'contract_ended';
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly productCount: number;
  readonly branchCount: number;
}

export interface AdminProductDto {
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

export type StaffUserStatus = 'active' | 'suspended';

export interface AdminStaffUserDto {
  readonly id: string;
  readonly email: string;
  readonly displayName: string | null;
  readonly role: string;
  readonly status: StaffUserStatus;
  readonly totpEnabled: boolean;
  readonly merchantId: string | null;
  readonly branchId: string | null;
  readonly partnerId: string | null;
  readonly shopId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** One-time credentials returned only on create / reset. Never stored or re-fetched. */
export interface AdminStaffCredentialsDto extends AdminStaffUserDto {
  readonly password: string;
  readonly totpSecret: string;
  readonly otpauthUri: string;
}

export interface AdminPartnerShopDto {
  readonly id: string;
  readonly code: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly city: string;
  readonly address: string | null;
  readonly openingHours: string | null;
  readonly status: 'active' | 'suspended' | 'contract_ended';
}

export interface AdminPartnerDto {
  readonly id: string;
  readonly slug: string;
  readonly legalName: string;
  readonly displayNameAr: string;
  readonly displayNameEn: string;
  readonly currencyCode: string;
  readonly dailyCashLimitMinor: string;
  readonly totalCashLimitMinor: string;
  readonly commissionBps: number;
  readonly status: 'active' | 'suspended' | 'contract_ended';
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly shopCount: number;
  readonly staffCount: number;
}

export interface AdminPartnerDetailDto extends AdminPartnerDto {
  readonly shops: readonly AdminPartnerShopDto[];
  readonly staff: readonly AdminStaffUserDto[];
}

export interface AdminMerchantDetailDto extends AdminMerchantDto {
  readonly branches: readonly AdminMerchantBranchDto[];
  readonly products: readonly AdminProductDto[];
  readonly staff: readonly AdminStaffUserDto[];
}
