import type { LedgerAccountSpec } from '@gifty/db';
import type { LedgerLinePreviewDto, SettlementKind } from '@gifty/contracts';

export const LEDGER_TX_PARTNER_SETTLEMENT_APPROVE = 'partner_settlement_approve';
export const LEDGER_TX_PARTNER_SETTLEMENT_RECEIVE = 'partner_settlement_receive';
export const LEDGER_TX_MERCHANT_SETTLEMENT_APPROVE = 'merchant_settlement_approve';
export const LEDGER_TX_MERCHANT_SETTLEMENT_PAY = 'merchant_settlement_pay';

export interface SettlementLedgerLine {
  readonly account: LedgerAccountSpec;
  readonly direction: 'debit' | 'credit';
  readonly amountMinor: bigint;
}

export interface SettlementLedgerInput {
  readonly kind: SettlementKind;
  readonly subjectId: string;
  readonly currencyCode: string;
  readonly grossMinor: bigint;
  readonly commissionMinor: bigint;
  readonly netMinor: bigint;
}

function companyCash(currency: string): LedgerAccountSpec {
  return {
    code: `COMPANY_CASH:${currency}`,
    name: 'Company cash received from partners / paid to merchants',
    accountType: 'asset',
    currencyCode: currency,
  };
}

/**
 * Stage 1 (approval) re-classifies money that already sits on the ledger:
 *  - partner cash: the cash the partner holds (PARTNER_CASH_HELD) is split into the commission the
 *    partner keeps (company expense) and the remittance the partner now owes (PARTNER_REMITTANCE_DUE).
 *  - merchant payout: what the company owes the merchant for redemptions (MERCHANT_SETTLEMENT_PAYABLE)
 *    is split into the payout now due and the platform commission earned.
 * Lines with a zero amount are omitted so every posted line is positive.
 */
export function approvalLedgerLines(input: SettlementLedgerInput): SettlementLedgerLine[] {
  const { subjectId, currencyCode: ccy, grossMinor, commissionMinor, netMinor } = input;
  if (input.kind === 'partner_cash') {
    const lines: SettlementLedgerLine[] = [
      {
        account: {
          code: `PARTNER_CASH_HELD:${subjectId}:${ccy}`,
          name: 'Cash collected by partner, owed to the company',
          accountType: 'asset',
          currencyCode: ccy,
          partnerId: subjectId,
        },
        direction: 'credit',
        amountMinor: grossMinor,
      },
      {
        account: {
          code: `PARTNER_REMITTANCE_DUE:${subjectId}:${ccy}`,
          name: 'Net cash a partner must hand over after commission (approved settlements)',
          accountType: 'asset',
          currencyCode: ccy,
          partnerId: subjectId,
        },
        direction: 'debit',
        amountMinor: netMinor,
      },
    ];
    if (commissionMinor > 0n) {
      lines.push({
        account: {
          code: `PARTNER_COMMISSION_EXPENSE:${subjectId}:${ccy}`,
          name: 'Commission retained by the partner',
          accountType: 'expense',
          currencyCode: ccy,
          partnerId: subjectId,
        },
        direction: 'debit',
        amountMinor: commissionMinor,
      });
    }
    return lines;
  }
  const lines: SettlementLedgerLine[] = [
    {
      account: {
        code: `MERCHANT_SETTLEMENT_PAYABLE:${subjectId}:${ccy}`,
        name: 'Owed to the merchant for card redemptions',
        accountType: 'liability',
        currencyCode: ccy,
        merchantId: subjectId,
      },
      direction: 'debit',
      amountMinor: grossMinor,
    },
    {
      account: {
        code: `MERCHANT_PAYOUT_DUE:${subjectId}:${ccy}`,
        name: 'Net amount due to the merchant (approved settlements)',
        accountType: 'liability',
        currencyCode: ccy,
        merchantId: subjectId,
      },
      direction: 'credit',
      amountMinor: netMinor,
    },
  ];
  if (commissionMinor > 0n) {
    lines.push({
      account: {
        code: `PLATFORM_COMMISSION_REVENUE:${subjectId}:${ccy}`,
        name: 'Platform commission earned on merchant redemptions',
        accountType: 'revenue',
        currencyCode: ccy,
        merchantId: subjectId,
      },
      direction: 'credit',
      amountMinor: commissionMinor,
    });
  }
  return lines;
}

/** Stage 2 (cash settled) records the real cash movement against the "due" account. */
export function settleLedgerLines(input: SettlementLedgerInput): SettlementLedgerLine[] {
  const { subjectId, currencyCode: ccy, netMinor } = input;
  if (input.kind === 'partner_cash') {
    return [
      { account: companyCash(ccy), direction: 'debit', amountMinor: netMinor },
      {
        account: {
          code: `PARTNER_REMITTANCE_DUE:${subjectId}:${ccy}`,
          name: 'Net cash a partner must hand over after commission (approved settlements)',
          accountType: 'asset',
          currencyCode: ccy,
          partnerId: subjectId,
        },
        direction: 'credit',
        amountMinor: netMinor,
      },
    ];
  }
  return [
    {
      account: {
        code: `MERCHANT_PAYOUT_DUE:${subjectId}:${ccy}`,
        name: 'Net amount due to the merchant (approved settlements)',
        accountType: 'liability',
        currencyCode: ccy,
        merchantId: subjectId,
      },
      direction: 'debit',
      amountMinor: netMinor,
    },
    { account: companyCash(ccy), direction: 'credit', amountMinor: netMinor },
  ];
}

export function toLinePreview(lines: readonly SettlementLedgerLine[]): LedgerLinePreviewDto[] {
  return lines.map((line) => ({
    accountCode: line.account.code,
    direction: line.direction,
    amountMinor: line.amountMinor.toString(),
  }));
}
