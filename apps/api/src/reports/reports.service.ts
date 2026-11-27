import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { ActorContext } from '@gifty/config';
import type {
  AdminSettlementSubjectReportDto,
  AdminSettlementsReportDto,
  MerchantReceiptReportDto,
  MerchantReportDto,
  PartnerRedemptionReportDto,
  PartnerReportDto,
  ReportCommissionDto,
  ReportDayDto,
  SettlementProgressDto,
  SettlementStatus,
  TenantSettlementDto,
  TenantSettlementListDto,
} from '@gifty/contracts';
import { merchants, partners, settlements, type DatabaseHandle, type DbExecutor } from '@gifty/db';
import { maskCardCode, planSettlementAmounts, toCsv, type ReportPeriod } from '@gifty/domain';
import { AuditService } from '../common/audit.service';
import { ApiException } from '../common/errors';
import type { RequestMeta } from '../common/request-context';
import { DATABASE_TOKEN } from '../infra/infra.module';
import { toPeriodDto } from './report-period';

/** Rows returned by a detailed report or CSV export; callers narrow the period beyond this. */
export const REPORT_ROW_LIMIT = 5000;

type Row = Record<string, string | number | boolean | Date | null>;

const DAY_SQL = (column: string): SQL =>
  sql.raw(`to_char((${column} AT TIME ZONE 'UTC') + interval '3 hours', 'YYYY-MM-DD')`);

function progressOf(row: Row): SettlementProgressDto {
  return {
    unsettledCount: Number(row.unsettled_count ?? 0),
    unsettledMinor: String(row.unsettled_minor ?? '0'),
    pendingCount: Number(row.pending_count ?? 0),
    pendingMinor: String(row.pending_minor ?? '0'),
    settledCount: Number(row.settled_count ?? 0),
    settledMinor: String(row.settled_minor ?? '0'),
  };
}

const emptyRow: Row = {};

function commissionOf(netVolumeMinor: bigint, commissionBps: number): ReportCommissionDto {
  const plan = planSettlementAmounts(netVolumeMinor, commissionBps);
  return {
    commissionBps,
    commissionMinor: plan.commissionMinor.toString(),
    netMinor: plan.netMinor.toString(),
  };
}

function dayDto(row: Row): ReportDayDto {
  return {
    date: String(row.day),
    count: Number(row.count),
    volumeMinor: String(row.volume),
    voidedCount: Number(row.voided_count),
    voidedVolumeMinor: String(row.voided_volume),
  };
}

type ReadTx = Parameters<Parameters<DatabaseHandle['db']['transaction']>[0]>[0];

@Injectable()
export class ReportsService {
  constructor(
    @Inject(DATABASE_TOKEN) private readonly database: DatabaseHandle,
    private readonly audit: AuditService,
  ) {}

  /** One consistent snapshot for the several aggregate queries behind a single report. */
  private snapshot<T>(work: (tx: ReadTx) => Promise<T>): Promise<T> {
    return this.database.db.transaction(work, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  }

  // ------------------------------------------------------------------ partner

  private partnerScope(actor: ActorContext, requestedShopId: string | undefined) {
    if (!actor.partnerId) {
      throw new ApiException(HttpStatus.FORBIDDEN, 'PARTNER_SCOPE_REQUIRED', 'This account is not assigned to a partner');
    }
    if (actor.role === 'partner_admin') return { partnerId: actor.partnerId, shopId: requestedShopId ?? null };
    if (!actor.shopId) {
      throw new ApiException(HttpStatus.FORBIDDEN, 'SHOP_SCOPE_REQUIRED', 'This account is not assigned to a shop');
    }
    return { partnerId: actor.partnerId, shopId: actor.shopId };
  }

  private partnerRows(partnerId: string, currency: string, period: ReportPeriod, shopId: string | null): SQL {
    return sql`
      SELECT c.id, c.amount_minor AS amount, c.redeemed_at AS at, c.redeemed_shop_id AS shop_id,
             (c.status::text = 'voided') AS voided,
             (SELECT s.status::text FROM settlement_items i JOIN settlements s ON s.id = i.settlement_id
               WHERE i.partner_payment_code_id = c.id AND i.active LIMIT 1) AS sstatus
      FROM partner_payment_codes c
      WHERE c.redeemed_partner_id = ${partnerId}::uuid
        AND c.currency_code = ${currency}
        AND c.status::text IN ('paid', 'voided')
        AND c.redeemed_at >= ${period.start.toISOString()}::timestamptz
        AND c.redeemed_at < ${period.end.toISOString()}::timestamptz
        ${shopId ? sql`AND c.redeemed_shop_id = ${shopId}::uuid` : sql``}`;
  }

  async partnerReport(
    actor: ActorContext,
    period: ReportPeriod,
    requestedShopId: string | undefined,
  ): Promise<PartnerReportDto> {
    const scope = this.partnerScope(actor, requestedShopId);
    return this.snapshot(async (tx) => {
      const [partner] = await tx.select().from(partners).where(eq(partners.id, scope.partnerId)).limit(1);
      if (!partner) throw new ApiException(HttpStatus.NOT_FOUND, 'PARTNER_NOT_FOUND', 'Partner not found');
      const rows = this.partnerRows(partner.id, partner.currencyCode, period, scope.shopId);

      const totals = (
        await tx.execute<Row>(sql`
          WITH r AS (${rows})
          SELECT count(*)::int AS redeem_count, COALESCE(sum(amount), 0)::text AS redeem_volume,
                 count(*) FILTER (WHERE voided)::int AS voided_count,
                 COALESCE(sum(amount) FILTER (WHERE voided), 0)::text AS voided_volume,
                 count(*) FILTER (WHERE NOT voided)::int AS net_count,
                 COALESCE(sum(amount) FILTER (WHERE NOT voided), 0)::text AS net_volume,
                 count(*) FILTER (WHERE NOT voided AND sstatus IS NULL)::int AS unsettled_count,
                 COALESCE(sum(amount) FILTER (WHERE NOT voided AND sstatus IS NULL), 0)::text AS unsettled_minor,
                 count(*) FILTER (WHERE NOT voided AND sstatus IN ('proposed', 'approved'))::int AS pending_count,
                 COALESCE(sum(amount) FILTER (WHERE NOT voided AND sstatus IN ('proposed', 'approved')), 0)::text AS pending_minor,
                 count(*) FILTER (WHERE NOT voided AND sstatus = 'settled')::int AS settled_count,
                 COALESCE(sum(amount) FILTER (WHERE NOT voided AND sstatus = 'settled'), 0)::text AS settled_minor
          FROM r`)
      ).rows[0] ?? emptyRow;

      const byShop = (
        await tx.execute<Row>(sql`
          WITH r AS (${rows})
          SELECT s.id AS shop_id, s.code, s.name_ar, s.name_en,
                 count(*)::int AS redeem_count, COALESCE(sum(r.amount), 0)::text AS redeem_volume,
                 count(*) FILTER (WHERE r.voided)::int AS voided_count,
                 COALESCE(sum(r.amount) FILTER (WHERE r.voided), 0)::text AS voided_volume,
                 COALESCE(sum(r.amount) FILTER (WHERE NOT r.voided), 0)::text AS net_volume
          FROM r JOIN partner_shops s ON s.id = r.shop_id
          GROUP BY s.id, s.code, s.name_ar, s.name_en ORDER BY s.code`)
      ).rows;

      const byDay = (
        await tx.execute<Row>(sql`
          WITH r AS (${rows})
          SELECT ${DAY_SQL('r.at')} AS day, count(*)::int AS count, COALESCE(sum(amount), 0)::text AS volume,
                 count(*) FILTER (WHERE voided)::int AS voided_count,
                 COALESCE(sum(amount) FILTER (WHERE voided), 0)::text AS voided_volume
          FROM r GROUP BY 1 ORDER BY 1`)
      ).rows;

      return {
        period: toPeriodDto(period),
        partnerId: partner.id,
        partnerNameAr: partner.displayNameAr,
        partnerNameEn: partner.displayNameEn,
        currencyCode: partner.currencyCode,
        shopId: scope.shopId,
        totals: {
          redeemCount: Number(totals.redeem_count ?? 0),
          redeemVolumeMinor: String(totals.redeem_volume ?? '0'),
          voidedCount: Number(totals.voided_count ?? 0),
          voidedVolumeMinor: String(totals.voided_volume ?? '0'),
          netCount: Number(totals.net_count ?? 0),
          netVolumeMinor: String(totals.net_volume ?? '0'),
          commission: commissionOf(BigInt(String(totals.net_volume ?? '0')), partner.commissionBps),
          progress: progressOf(totals),
        },
        byShop: byShop.map((row) => ({
          shopId: String(row.shop_id),
          code: String(row.code),
          nameAr: String(row.name_ar),
          nameEn: String(row.name_en),
          redeemCount: Number(row.redeem_count),
          redeemVolumeMinor: String(row.redeem_volume),
          voidedCount: Number(row.voided_count),
          voidedVolumeMinor: String(row.voided_volume),
          netVolumeMinor: String(row.net_volume),
        })),
        byDay: byDay.map(dayDto),
      };
    });
  }

  async partnerRedemptions(
    actor: ActorContext,
    period: ReportPeriod,
    requestedShopId: string | undefined,
  ): Promise<PartnerRedemptionReportDto> {
    const scope = this.partnerScope(actor, requestedShopId);
    return this.snapshot(async (tx) => {
      const [partner] = await tx.select().from(partners).where(eq(partners.id, scope.partnerId)).limit(1);
      if (!partner) throw new ApiException(HttpStatus.NOT_FOUND, 'PARTNER_NOT_FOUND', 'Partner not found');
      const result = await tx.execute<Row>(sql`
        WITH r AS (${this.partnerRows(partner.id, partner.currencyCode, period, scope.shopId)})
        SELECT r.id, o.order_number, r.at, r.shop_id, s.code AS shop_code, u.display_name AS cashier_name,
               r.amount::text AS amount, r.voided, r.sstatus, st.settlement_number
        FROM r
        JOIN partner_payment_codes c ON c.id = r.id
        JOIN orders o ON o.id = c.order_id
        JOIN partner_shops s ON s.id = r.shop_id
        LEFT JOIN users u ON u.id = c.redeemed_by_user_id
        LEFT JOIN LATERAL (
          SELECT s2.settlement_number FROM settlement_items i JOIN settlements s2 ON s2.id = i.settlement_id
          WHERE i.partner_payment_code_id = r.id AND i.active LIMIT 1
        ) st ON true
        ORDER BY r.at DESC, r.id LIMIT ${REPORT_ROW_LIMIT + 1}`);
      const rows = result.rows.slice(0, REPORT_ROW_LIMIT);
      return {
        period: toPeriodDto(period),
        truncated: result.rows.length > REPORT_ROW_LIMIT,
        rows: rows.map((row) => ({
          paymentCodeId: String(row.id),
          orderNumber: String(row.order_number),
          redeemedAt: new Date(row.at as Date).toISOString(),
          shopId: String(row.shop_id),
          shopCode: String(row.shop_code),
          cashierName: row.cashier_name === null ? null : String(row.cashier_name),
          amountMinor: String(row.amount),
          currencyCode: partner.currencyCode,
          status: row.voided ? 'voided' : 'paid',
          settlementNumber: row.settlement_number === null ? null : String(row.settlement_number),
          settlementStatus: row.sstatus === null ? null : (String(row.sstatus) as SettlementStatus),
        })),
      };
    });
  }

  async partnerRedemptionsCsv(
    actor: ActorContext,
    period: ReportPeriod,
    shopId: string | undefined,
    meta: RequestMeta,
  ): Promise<{ filename: string; csv: string; truncated: boolean }> {
    const report = await this.partnerRedemptions(actor, period, shopId);
    await this.audit.record({
      action: 'partner.report.export',
      outcome: 'success',
      actor,
      meta,
      targetType: 'partner_report',
      metadata: { from: period.fromDate, to: period.toDate, rows: report.rows.length, truncated: report.truncated },
    });
    const csv = toCsv(
      ['order_number', 'redeemed_at', 'shop_code', 'cashier', 'amount_minor', 'currency', 'status', 'settlement_number', 'settlement_status'],
      report.rows.map((row) => [
        row.orderNumber,
        row.redeemedAt,
        row.shopCode,
        row.cashierName,
        BigInt(row.amountMinor),
        row.currencyCode,
        row.status,
        row.settlementNumber,
        row.settlementStatus,
      ]),
    );
    return { filename: `redemptions-${period.fromDate}_${period.toDate}.csv`, csv, truncated: report.truncated };
  }

  async partnerSettlements(actor: ActorContext): Promise<TenantSettlementListDto> {
    if (!actor.partnerId) {
      throw new ApiException(HttpStatus.FORBIDDEN, 'PARTNER_SCOPE_REQUIRED', 'This account is not assigned to a partner');
    }
    return this.tenantSettlements(this.database.db, eq(settlements.partnerId, actor.partnerId));
  }

  // ------------------------------------------------------------------ merchant

  private merchantScope(actor: ActorContext, requestedBranchId: string | undefined) {
    if (!actor.merchantId) {
      throw new ApiException(HttpStatus.FORBIDDEN, 'MERCHANT_SCOPE_REQUIRED', 'This account is not assigned to a merchant');
    }
    if (actor.role === 'merchant_admin') return { merchantId: actor.merchantId, branchId: requestedBranchId ?? null };
    if (!actor.branchId) {
      throw new ApiException(HttpStatus.FORBIDDEN, 'BRANCH_SCOPE_REQUIRED', 'This account is not assigned to a branch');
    }
    return { merchantId: actor.merchantId, branchId: actor.branchId };
  }

  private merchantRows(merchantId: string, currency: string, period: ReportPeriod, branchId: string | null): SQL {
    return sql`
      SELECT d.id, d.amount_minor AS amount, d.spent_at AS at, d.branch_id, d.deducted_by_user_id AS user_id,
             EXISTS (SELECT 1 FROM card_balance_corrections k WHERE k.card_deduction_id = d.id) AS reversed,
             (SELECT s.status::text FROM settlement_items i JOIN settlements s ON s.id = i.settlement_id
               WHERE i.card_deduction_id = d.id AND i.active LIMIT 1) AS sstatus
      FROM card_deductions d
      WHERE d.merchant_id = ${merchantId}::uuid
        AND d.currency_code = ${currency}
        AND d.spent_at >= ${period.start.toISOString()}::timestamptz
        AND d.spent_at < ${period.end.toISOString()}::timestamptz
        ${branchId ? sql`AND d.branch_id = ${branchId}::uuid` : sql``}`;
  }

  async merchantReport(
    actor: ActorContext,
    period: ReportPeriod,
    requestedBranchId: string | undefined,
  ): Promise<MerchantReportDto> {
    const scope = this.merchantScope(actor, requestedBranchId);
    return this.snapshot(async (tx) => {
      const [merchant] = await tx.select().from(merchants).where(eq(merchants.id, scope.merchantId)).limit(1);
      if (!merchant) throw new ApiException(HttpStatus.NOT_FOUND, 'MERCHANT_NOT_FOUND', 'Merchant not found');
      const rows = this.merchantRows(merchant.id, merchant.currencyCode, period, scope.branchId);

      const totals = (
        await tx.execute<Row>(sql`
          WITH r AS (${rows})
          SELECT count(*)::int AS receipt_count, COALESCE(sum(amount), 0)::text AS deduction_volume,
                 count(*) FILTER (WHERE reversed)::int AS reversed_count,
                 COALESCE(sum(amount) FILTER (WHERE reversed), 0)::text AS reversed_volume,
                 count(*) FILTER (WHERE NOT reversed)::int AS net_count,
                 COALESCE(sum(amount) FILTER (WHERE NOT reversed), 0)::text AS net_volume,
                 count(*) FILTER (WHERE NOT reversed AND sstatus IS NULL)::int AS unsettled_count,
                 COALESCE(sum(amount) FILTER (WHERE NOT reversed AND sstatus IS NULL), 0)::text AS unsettled_minor,
                 count(*) FILTER (WHERE NOT reversed AND sstatus IN ('proposed', 'approved'))::int AS pending_count,
                 COALESCE(sum(amount) FILTER (WHERE NOT reversed AND sstatus IN ('proposed', 'approved')), 0)::text AS pending_minor,
                 count(*) FILTER (WHERE NOT reversed AND sstatus = 'settled')::int AS settled_count,
                 COALESCE(sum(amount) FILTER (WHERE NOT reversed AND sstatus = 'settled'), 0)::text AS settled_minor
          FROM r`)
      ).rows[0] ?? emptyRow;

      const byBranch = (
        await tx.execute<Row>(sql`
          WITH r AS (${rows})
          SELECT b.id AS branch_id, b.code, b.name_ar, b.name_en,
                 count(*)::int AS receipt_count, COALESCE(sum(r.amount), 0)::text AS deduction_volume,
                 count(*) FILTER (WHERE r.reversed)::int AS reversed_count,
                 COALESCE(sum(r.amount) FILTER (WHERE r.reversed), 0)::text AS reversed_volume,
                 COALESCE(sum(r.amount) FILTER (WHERE NOT r.reversed), 0)::text AS net_volume
          FROM r JOIN merchant_branches b ON b.id = r.branch_id
          GROUP BY b.id, b.code, b.name_ar, b.name_en ORDER BY b.code`)
      ).rows;

      const byStaff = (
        await tx.execute<Row>(sql`
          WITH r AS (${rows})
          SELECT u.id AS user_id, u.display_name, b.code AS branch_code,
                 count(*)::int AS receipt_count, COALESCE(sum(r.amount), 0)::text AS deduction_volume
          FROM r JOIN users u ON u.id = r.user_id JOIN merchant_branches b ON b.id = r.branch_id
          GROUP BY u.id, u.display_name, b.code ORDER BY sum(r.amount) DESC, u.id LIMIT 50`)
      ).rows;

      const byDay = (
        await tx.execute<Row>(sql`
          WITH r AS (${rows})
          SELECT ${DAY_SQL('r.at')} AS day, count(*)::int AS count, COALESCE(sum(amount), 0)::text AS volume,
                 count(*) FILTER (WHERE reversed)::int AS voided_count,
                 COALESCE(sum(amount) FILTER (WHERE reversed), 0)::text AS voided_volume
          FROM r GROUP BY 1 ORDER BY 1`)
      ).rows;

      const receiptCount = Number(totals.receipt_count ?? 0);
      const volume = BigInt(String(totals.deduction_volume ?? '0'));
      return {
        period: toPeriodDto(period),
        merchantId: merchant.id,
        merchantNameAr: merchant.displayNameAr,
        merchantNameEn: merchant.displayNameEn,
        currencyCode: merchant.currencyCode,
        branchId: scope.branchId,
        totals: {
          receiptCount,
          deductionVolumeMinor: volume.toString(),
          averageReceiptMinor: receiptCount > 0 ? (volume / BigInt(receiptCount)).toString() : '0',
          reversedCount: Number(totals.reversed_count ?? 0),
          reversedVolumeMinor: String(totals.reversed_volume ?? '0'),
          netCount: Number(totals.net_count ?? 0),
          netVolumeMinor: String(totals.net_volume ?? '0'),
          commission: commissionOf(BigInt(String(totals.net_volume ?? '0')), merchant.commissionBps),
          progress: progressOf(totals),
        },
        byBranch: byBranch.map((row) => ({
          branchId: String(row.branch_id),
          code: String(row.code),
          nameAr: String(row.name_ar),
          nameEn: String(row.name_en),
          receiptCount: Number(row.receipt_count),
          deductionVolumeMinor: String(row.deduction_volume),
          reversedCount: Number(row.reversed_count),
          reversedVolumeMinor: String(row.reversed_volume),
          netVolumeMinor: String(row.net_volume),
        })),
        byStaff: byStaff.map((row) => ({
          userId: String(row.user_id),
          displayName: row.display_name === null ? null : String(row.display_name),
          branchCode: String(row.branch_code),
          receiptCount: Number(row.receipt_count),
          deductionVolumeMinor: String(row.deduction_volume),
        })),
        byDay: byDay.map(dayDto),
      };
    });
  }

  async merchantReceipts(
    actor: ActorContext,
    period: ReportPeriod,
    requestedBranchId: string | undefined,
  ): Promise<MerchantReceiptReportDto> {
    const scope = this.merchantScope(actor, requestedBranchId);
    return this.snapshot(async (tx) => {
      const [merchant] = await tx.select().from(merchants).where(eq(merchants.id, scope.merchantId)).limit(1);
      if (!merchant) throw new ApiException(HttpStatus.NOT_FOUND, 'MERCHANT_NOT_FOUND', 'Merchant not found');
      const result = await tx.execute<Row>(sql`
        WITH r AS (${this.merchantRows(merchant.id, merchant.currencyCode, period, scope.branchId)})
        SELECT r.id, d.receipt_number, r.at, r.branch_id, b.code AS branch_code, u.display_name AS cashier_name,
               g.code_last4, r.amount::text AS amount, r.reversed, r.sstatus, st.settlement_number
        FROM r
        JOIN card_deductions d ON d.id = r.id
        JOIN gift_cards g ON g.id = d.gift_card_id
        JOIN merchant_branches b ON b.id = r.branch_id
        LEFT JOIN users u ON u.id = r.user_id
        LEFT JOIN LATERAL (
          SELECT s2.settlement_number FROM settlement_items i JOIN settlements s2 ON s2.id = i.settlement_id
          WHERE i.card_deduction_id = r.id AND i.active LIMIT 1
        ) st ON true
        ORDER BY r.at DESC, r.id LIMIT ${REPORT_ROW_LIMIT + 1}`);
      return {
        period: toPeriodDto(period),
        truncated: result.rows.length > REPORT_ROW_LIMIT,
        rows: result.rows.slice(0, REPORT_ROW_LIMIT).map((row) => ({
          deductionId: String(row.id),
          receiptNumber: String(row.receipt_number),
          spentAt: new Date(row.at as Date).toISOString(),
          branchId: String(row.branch_id),
          branchCode: String(row.branch_code),
          cashierName: row.cashier_name === null ? null : String(row.cashier_name),
          maskedCardCode: maskCardCode(String(row.code_last4)),
          amountMinor: String(row.amount),
          currencyCode: merchant.currencyCode,
          status: row.reversed ? 'reversed' : 'completed',
          settlementNumber: row.settlement_number === null ? null : String(row.settlement_number),
          settlementStatus: row.sstatus === null ? null : (String(row.sstatus) as SettlementStatus),
        })),
      };
    });
  }

  async merchantReceiptsCsv(
    actor: ActorContext,
    period: ReportPeriod,
    branchId: string | undefined,
    meta: RequestMeta,
  ): Promise<{ filename: string; csv: string; truncated: boolean }> {
    const report = await this.merchantReceipts(actor, period, branchId);
    await this.audit.record({
      action: 'merchant.report.export',
      outcome: 'success',
      actor,
      meta,
      targetType: 'merchant_report',
      metadata: { from: period.fromDate, to: period.toDate, rows: report.rows.length, truncated: report.truncated },
    });
    const csv = toCsv(
      ['receipt_number', 'spent_at', 'branch_code', 'cashier', 'card', 'amount_minor', 'currency', 'status', 'settlement_number', 'settlement_status'],
      report.rows.map((row) => [
        row.receiptNumber,
        row.spentAt,
        row.branchCode,
        row.cashierName,
        row.maskedCardCode,
        BigInt(row.amountMinor),
        row.currencyCode,
        row.status,
        row.settlementNumber,
        row.settlementStatus,
      ]),
    );
    return { filename: `receipts-${period.fromDate}_${period.toDate}.csv`, csv, truncated: report.truncated };
  }

  async merchantSettlements(actor: ActorContext): Promise<TenantSettlementListDto> {
    if (!actor.merchantId) {
      throw new ApiException(HttpStatus.FORBIDDEN, 'MERCHANT_SCOPE_REQUIRED', 'This account is not assigned to a merchant');
    }
    return this.tenantSettlements(this.database.db, eq(settlements.merchantId, actor.merchantId));
  }

  // ------------------------------------------------------------------ admin

  async adminReport(period: ReportPeriod): Promise<AdminSettlementsReportDto> {
    return this.snapshot(async (tx) => {
      const partnerRows = await tx.execute<Row>(sql`
        WITH r AS (
          SELECT c.redeemed_partner_id AS subject_id, c.amount_minor AS amount, (c.status::text = 'voided') AS voided,
                 (SELECT s.status::text FROM settlement_items i JOIN settlements s ON s.id = i.settlement_id
                   WHERE i.partner_payment_code_id = c.id AND i.active LIMIT 1) AS sstatus
          FROM partner_payment_codes c
          WHERE c.status::text IN ('paid', 'voided')
            AND c.redeemed_at >= ${period.start.toISOString()}::timestamptz
            AND c.redeemed_at < ${period.end.toISOString()}::timestamptz
        )
        ${AGGREGATE_BY_SUBJECT('voided')}`);
      const merchantRows = await tx.execute<Row>(sql`
        WITH r AS (
          SELECT d.merchant_id AS subject_id, d.amount_minor AS amount,
                 EXISTS (SELECT 1 FROM card_balance_corrections k WHERE k.card_deduction_id = d.id) AS voided,
                 (SELECT s.status::text FROM settlement_items i JOIN settlements s ON s.id = i.settlement_id
                   WHERE i.card_deduction_id = d.id AND i.active LIMIT 1) AS sstatus
          FROM card_deductions d
          WHERE d.spent_at >= ${period.start.toISOString()}::timestamptz
            AND d.spent_at < ${period.end.toISOString()}::timestamptz
        )
        ${AGGREGATE_BY_SUBJECT('voided')}`);
      const partnerLedger = await tx.execute<Row>(sql`
        SELECT a.partner_id AS id, SUM(CASE e.direction WHEN 'debit' THEN e.amount_minor ELSE -e.amount_minor END)::text AS balance
        FROM ledger_accounts a JOIN ledger_entries e ON e.account_id = a.id
        WHERE a.code LIKE 'PARTNER_CASH_HELD:%' GROUP BY a.partner_id`);
      const merchantLedger = await tx.execute<Row>(sql`
        SELECT a.merchant_id AS id, SUM(CASE e.direction WHEN 'credit' THEN e.amount_minor ELSE -e.amount_minor END)::text AS balance
        FROM ledger_accounts a JOIN ledger_entries e ON e.account_id = a.id
        WHERE a.code LIKE 'MERCHANT_SETTLEMENT_PAYABLE:%' GROUP BY a.merchant_id`);

      const index = (rows: readonly Row[], key: string) => new Map(rows.map((row) => [String(row[key]), row]));
      const partnerAgg = index(partnerRows.rows, 'subject_id');
      const merchantAgg = index(merchantRows.rows, 'subject_id');
      const partnerBal = index(partnerLedger.rows, 'id');
      const merchantBal = index(merchantLedger.rows, 'id');

      const toSubject = (
        subject: { id: string; slug: string; displayNameAr: string; displayNameEn: string; currencyCode: string; commissionBps: number },
        agg: Row | undefined,
        balance: Row | undefined,
      ): AdminSettlementSubjectReportDto => {
        const row = agg ?? emptyRow;
        return {
          subjectId: subject.id,
          slug: subject.slug,
          nameAr: subject.displayNameAr,
          nameEn: subject.displayNameEn,
          currencyCode: subject.currencyCode,
          commissionBps: subject.commissionBps,
          count: Number(row.count ?? 0),
          volumeMinor: String(row.volume ?? '0'),
          voidedCount: Number(row.voided_count ?? 0),
          voidedVolumeMinor: String(row.voided_volume ?? '0'),
          progress: progressOf(row),
          commission: commissionOf(BigInt(String(row.net_volume ?? '0')), subject.commissionBps),
          ledgerBalanceMinor: String(balance?.balance ?? '0'),
        };
      };

      const allPartners = await tx.select().from(partners).orderBy(asc(partners.slug));
      const allMerchants = await tx.select().from(merchants).orderBy(asc(merchants.slug));
      return {
        period: toPeriodDto(period),
        partners: allPartners.map((p) => toSubject(p, partnerAgg.get(p.id), partnerBal.get(p.id))),
        merchants: allMerchants.map((m) => toSubject(m, merchantAgg.get(m.id), merchantBal.get(m.id))),
      };
    });
  }

  async adminReportCsv(
    actor: ActorContext,
    period: ReportPeriod,
    meta: RequestMeta,
  ): Promise<{ filename: string; csv: string }> {
    const report = await this.adminReport(period);
    await this.audit.record({
      action: 'admin.report.export',
      outcome: 'success',
      actor,
      meta,
      targetType: 'settlement_report',
      metadata: { from: period.fromDate, to: period.toDate },
    });
    const rows = [
      ...report.partners.map((row) => ['partner_cash', row] as const),
      ...report.merchants.map((row) => ['merchant_payout', row] as const),
    ].map(([kind, row]) => [
      kind,
      row.slug,
      row.nameEn,
      row.currencyCode,
      row.count,
      BigInt(row.volumeMinor),
      row.voidedCount,
      BigInt(row.voidedVolumeMinor),
      row.commissionBps,
      BigInt(row.commission.commissionMinor),
      BigInt(row.progress.unsettledMinor),
      BigInt(row.progress.pendingMinor),
      BigInt(row.progress.settledMinor),
      BigInt(row.ledgerBalanceMinor),
    ]);
    const csv = toCsv(
      [
        'kind', 'slug', 'name', 'currency', 'count', 'volume_minor', 'voided_count', 'voided_volume_minor',
        'commission_bps', 'commission_minor', 'unsettled_minor', 'pending_minor', 'settled_minor', 'ledger_balance_minor',
      ],
      rows,
    );
    return { filename: `settlements-report-${period.fromDate}_${period.toDate}.csv`, csv };
  }

  // ------------------------------------------------------------------ shared

  private async tenantSettlements(ex: DbExecutor, subject: SQL | undefined): Promise<TenantSettlementListDto> {
    const rows = await ex
      .select()
      .from(settlements)
      .where(and(subject, inArray(settlements.status, ['approved', 'settled'])))
      .orderBy(desc(settlements.createdAt))
      .limit(200);
    return {
      items: rows.map(
        (row): TenantSettlementDto => ({
          id: row.id,
          settlementNumber: row.settlementNumber,
          kind: row.kind,
          status: row.status as 'approved' | 'settled',
          currencyCode: row.currencyCode,
          periodStart: row.periodStart.toISOString(),
          periodEnd: row.periodEnd.toISOString(),
          itemCount: row.itemCount,
          grossMinor: row.grossMinor.toString(),
          commissionBps: row.commissionBps,
          commissionMinor: row.commissionMinor.toString(),
          netMinor: row.netMinor.toString(),
          approvedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
          settledAt: row.settledAt ? row.settledAt.toISOString() : null,
          paymentReference: row.paymentReference,
        }),
      ),
    };
  }
}

function AGGREGATE_BY_SUBJECT(voidedColumn: string): SQL {
  const v = sql.raw(voidedColumn);
  return sql`
    SELECT subject_id, count(*)::int AS count, COALESCE(sum(amount), 0)::text AS volume,
           count(*) FILTER (WHERE ${v})::int AS voided_count,
           COALESCE(sum(amount) FILTER (WHERE ${v}), 0)::text AS voided_volume,
           COALESCE(sum(amount) FILTER (WHERE NOT ${v}), 0)::text AS net_volume,
           count(*) FILTER (WHERE NOT ${v} AND sstatus IS NULL)::int AS unsettled_count,
           COALESCE(sum(amount) FILTER (WHERE NOT ${v} AND sstatus IS NULL), 0)::text AS unsettled_minor,
           count(*) FILTER (WHERE NOT ${v} AND sstatus IN ('proposed', 'approved'))::int AS pending_count,
           COALESCE(sum(amount) FILTER (WHERE NOT ${v} AND sstatus IN ('proposed', 'approved')), 0)::text AS pending_minor,
           count(*) FILTER (WHERE NOT ${v} AND sstatus = 'settled')::int AS settled_count,
           COALESCE(sum(amount) FILTER (WHERE NOT ${v} AND sstatus = 'settled'), 0)::text AS settled_minor
    FROM r GROUP BY subject_id`;
}
