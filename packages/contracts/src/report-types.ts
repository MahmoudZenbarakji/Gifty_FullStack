import type { LedgerLinePreviewDto, AdminActorDto } from './admin-types';

export type SettlementKind = 'partner_cash' | 'merchant_payout';
export type SettlementStatus = 'proposed' | 'approved' | 'settled' | 'rejected' | 'cancelled';

/** Reporting days are Damascus calendar days; `to` is inclusive and the end instant is capped at "now". */
export interface ReportPeriodDto {
  readonly fromDate: string;
  readonly toDate: string;
  readonly start: string;
  readonly end: string;
}

/** Where the non-voided items of a period stand in the settlement workflow. */
export interface SettlementProgressDto {
  readonly unsettledCount: number;
  readonly unsettledMinor: string;
  /** In a proposed or approved settlement: committed, but the cash has not moved yet. */
  readonly pendingCount: number;
  readonly pendingMinor: string;
  readonly settledCount: number;
  readonly settledMinor: string;
}

export interface ReportCommissionDto {
  readonly commissionBps: number;
  /** Commission on the non-voided volume of the period, rounded half up. */
  readonly commissionMinor: string;
  readonly netMinor: string;
}

// ---------------------------------------------------------------- partner reports

export interface PartnerReportTotalsDto {
  readonly redeemCount: number;
  readonly redeemVolumeMinor: string;
  readonly voidedCount: number;
  readonly voidedVolumeMinor: string;
  /** Redeems still standing (not voided). */
  readonly netCount: number;
  readonly netVolumeMinor: string;
  readonly commission: ReportCommissionDto;
  readonly progress: SettlementProgressDto;
}

export interface PartnerReportShopDto {
  readonly shopId: string;
  readonly code: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly redeemCount: number;
  readonly redeemVolumeMinor: string;
  readonly voidedCount: number;
  readonly voidedVolumeMinor: string;
  readonly netVolumeMinor: string;
}

export interface ReportDayDto {
  readonly date: string;
  readonly count: number;
  readonly volumeMinor: string;
  readonly voidedCount: number;
  readonly voidedVolumeMinor: string;
}

export interface PartnerReportDto {
  readonly period: ReportPeriodDto;
  readonly partnerId: string;
  readonly partnerNameAr: string;
  readonly partnerNameEn: string;
  readonly currencyCode: string;
  /** Set when the viewer is limited to one shop (shop managers). */
  readonly shopId: string | null;
  readonly totals: PartnerReportTotalsDto;
  readonly byShop: readonly PartnerReportShopDto[];
  readonly byDay: readonly ReportDayDto[];
}

export interface PartnerRedemptionReportRowDto {
  readonly paymentCodeId: string;
  readonly orderNumber: string;
  readonly redeemedAt: string;
  readonly shopId: string;
  readonly shopCode: string;
  readonly cashierName: string | null;
  readonly amountMinor: string;
  readonly currencyCode: string;
  readonly status: 'paid' | 'voided';
  readonly settlementNumber: string | null;
  readonly settlementStatus: SettlementStatus | null;
}

export interface PartnerRedemptionReportDto {
  readonly period: ReportPeriodDto;
  readonly rows: readonly PartnerRedemptionReportRowDto[];
  /** True when the period holds more rows than the export limit; narrow the period. */
  readonly truncated: boolean;
}

// ---------------------------------------------------------------- merchant reports

export interface MerchantReportTotalsDto {
  /** One deduction is one receipt. */
  readonly receiptCount: number;
  readonly deductionVolumeMinor: string;
  readonly averageReceiptMinor: string;
  readonly reversedCount: number;
  readonly reversedVolumeMinor: string;
  readonly netCount: number;
  readonly netVolumeMinor: string;
  readonly commission: ReportCommissionDto;
  readonly progress: SettlementProgressDto;
}

export interface MerchantReportBranchDto {
  readonly branchId: string;
  readonly code: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly receiptCount: number;
  readonly deductionVolumeMinor: string;
  readonly reversedCount: number;
  readonly reversedVolumeMinor: string;
  readonly netVolumeMinor: string;
}

export interface MerchantReportStaffDto {
  readonly userId: string;
  readonly displayName: string | null;
  readonly branchCode: string;
  readonly receiptCount: number;
  readonly deductionVolumeMinor: string;
}

export interface MerchantReportDto {
  readonly period: ReportPeriodDto;
  readonly merchantId: string;
  readonly merchantNameAr: string;
  readonly merchantNameEn: string;
  readonly currencyCode: string;
  /** Set when the viewer is limited to one branch (branch managers). */
  readonly branchId: string | null;
  readonly totals: MerchantReportTotalsDto;
  readonly byBranch: readonly MerchantReportBranchDto[];
  readonly byStaff: readonly MerchantReportStaffDto[];
  readonly byDay: readonly ReportDayDto[];
}

export interface MerchantReceiptReportRowDto {
  readonly deductionId: string;
  readonly receiptNumber: string;
  readonly spentAt: string;
  readonly branchId: string;
  readonly branchCode: string;
  readonly cashierName: string | null;
  readonly maskedCardCode: string;
  readonly amountMinor: string;
  readonly currencyCode: string;
  readonly status: 'completed' | 'reversed';
  readonly settlementNumber: string | null;
  readonly settlementStatus: SettlementStatus | null;
}

export interface MerchantReceiptReportDto {
  readonly period: ReportPeriodDto;
  readonly rows: readonly MerchantReceiptReportRowDto[];
  readonly truncated: boolean;
}

// ---------------------------------------------------------------- tenant-visible settlements

/** What a partner or merchant sees of a settlement: only once it is approved. */
export interface TenantSettlementDto {
  readonly id: string;
  readonly settlementNumber: string;
  readonly kind: SettlementKind;
  readonly status: 'approved' | 'settled';
  readonly currencyCode: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly itemCount: number;
  readonly grossMinor: string;
  readonly commissionBps: number;
  readonly commissionMinor: string;
  readonly netMinor: string;
  readonly approvedAt: string | null;
  readonly settledAt: string | null;
  readonly paymentReference: string | null;
}

export interface TenantSettlementListDto {
  readonly items: readonly TenantSettlementDto[];
}

// ---------------------------------------------------------------- admin reports and settlements

export interface AdminSettlementSubjectReportDto {
  readonly subjectId: string;
  readonly slug: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly currencyCode: string;
  readonly commissionBps: number;
  /** Partner: redeems; merchant: deductions. */
  readonly count: number;
  readonly volumeMinor: string;
  readonly voidedCount: number;
  readonly voidedVolumeMinor: string;
  readonly progress: SettlementProgressDto;
  readonly commission: ReportCommissionDto;
  /** Ledger balance of PARTNER_CASH_HELD (partner) or MERCHANT_SETTLEMENT_PAYABLE (merchant). */
  readonly ledgerBalanceMinor: string;
}

export interface AdminSettlementsReportDto {
  readonly period: ReportPeriodDto;
  readonly partners: readonly AdminSettlementSubjectReportDto[];
  readonly merchants: readonly AdminSettlementSubjectReportDto[];
}

export interface SettlementSubjectDto {
  readonly id: string;
  readonly nameAr: string;
  readonly nameEn: string;
}

export interface SettlementDto {
  readonly id: string;
  readonly settlementNumber: string;
  readonly kind: SettlementKind;
  readonly status: SettlementStatus;
  readonly subject: SettlementSubjectDto;
  readonly currencyCode: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly itemCount: number;
  readonly grossMinor: string;
  readonly commissionBps: number;
  readonly commissionMinor: string;
  readonly netMinor: string;
  readonly reason: string;
  readonly requestedBy: AdminActorDto;
  readonly requestedAt: string;
  readonly decidedBy: AdminActorDto | null;
  readonly decidedAt: string | null;
  readonly decisionReason: string | null;
  readonly approvalLedgerTxId: string | null;
  readonly settledBy: AdminActorDto | null;
  readonly settledAt: string | null;
  readonly paymentReference: string | null;
  readonly settlementLedgerTxId: string | null;
  /** Entries the approval step posts (or posted). */
  readonly approvalLedgerLines: readonly LedgerLinePreviewDto[];
  /** Entries the "cash settled" step posts (or posted). */
  readonly settleLedgerLines: readonly LedgerLinePreviewDto[];
  /** Viewer may approve or reject: proposed, not their own proposal, has the permission. */
  readonly viewerCanDecide: boolean;
  /** Viewer is the requester and the proposal is still open. */
  readonly viewerCanCancel: boolean;
  /** Viewer may confirm the cash movement of an approved settlement. */
  readonly viewerCanMarkSettled: boolean;
}

export interface SettlementItemDto {
  readonly itemId: string;
  readonly reference: string;
  readonly occurredAt: string;
  readonly amountMinor: string;
  readonly active: boolean;
}

export interface SettlementDetailDto extends SettlementDto {
  readonly items: readonly SettlementItemDto[];
}

export interface SettlementListDto {
  readonly items: readonly SettlementDto[];
}

export interface SettlementPreviewDto {
  readonly kind: SettlementKind;
  readonly subject: SettlementSubjectDto;
  readonly currencyCode: string;
  readonly period: ReportPeriodDto;
  readonly itemCount: number;
  readonly grossMinor: string;
  readonly commissionBps: number;
  readonly commissionMinor: string;
  readonly netMinor: string;
  /** Items in the period that already sit in another live settlement. */
  readonly alreadyInSettlementCount: number;
  readonly maxItems: number;
  readonly approvalLedgerLines: readonly LedgerLinePreviewDto[];
  readonly settleLedgerLines: readonly LedgerLinePreviewDto[];
}
