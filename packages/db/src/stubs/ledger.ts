import {
  assertPositiveMinorUnits,
  assertSameCurrency,
  currencyCodeSchema,
  toMinorUnits,
  type AuthRealm,
  type MinorUnits,
} from '@gifty/config';
import type { GiftyDatabase } from '../client';
import { ledgerEntries, ledgerTransactions } from '../schema/ledger';

export type LedgerDirection = 'debit' | 'credit';

export interface LedgerLineInput {
  readonly accountId: string;
  readonly direction: LedgerDirection;
  readonly amountMinor: bigint | number | string;
  readonly currencyCode: string;
}

export interface ValidatedLedgerLine {
  readonly accountId: string;
  readonly direction: LedgerDirection;
  readonly amountMinor: MinorUnits;
  readonly currencyCode: string;
}

export interface PostLedgerTransactionInput {
  readonly txType: string;
  readonly referenceType: string;
  readonly referenceId: string;
  readonly currencyCode: string;
  readonly description: string;
  readonly reversalOfTxId?: string;
  readonly createdByActorId: string;
  readonly createdByRealm: AuthRealm;
  readonly lines: readonly LedgerLineInput[];
}

/**
 * Validates double-entry accounting invariants strictly in integer minor units:
 * - At least two lines
 * - Every line strictly positive integer minor units
 * - Every line matches the transaction currency
 * - SUM(debits) === SUM(credits) > 0
 */
export function validateBalancedLedgerLines(
  txCurrencyCode: string,
  lines: readonly LedgerLineInput[],
): readonly ValidatedLedgerLine[] {
  const currency = currencyCodeSchema.parse(txCurrencyCode);

  if (lines.length < 2) {
    throw new Error('A double-entry ledger transaction requires at least two lines');
  }

  let debitTotal = 0n;
  let creditTotal = 0n;
  const validated: ValidatedLedgerLine[] = [];

  for (const line of lines) {
    const lineCurrency = currencyCodeSchema.parse(line.currencyCode);
    assertSameCurrency(currency, lineCurrency);
    const amountMinor = toMinorUnits(line.amountMinor);
    assertPositiveMinorUnits(amountMinor, 'ledger line amountMinor');

    if (line.direction === 'debit') {
      debitTotal += amountMinor;
    } else {
      creditTotal += amountMinor;
    }

    validated.push({
      accountId: line.accountId,
      direction: line.direction,
      amountMinor,
      currencyCode: lineCurrency,
    });
  }

  if (debitTotal === 0n || creditTotal === 0n) {
    throw new Error('Ledger transaction must contain at least one debit and one credit line');
  }

  if (debitTotal !== creditTotal) {
    throw new Error(
      `Unbalanced ledger transaction: debits (${debitTotal.toString()}) != credits (${creditTotal.toString()})`,
    );
  }

  return validated;
}

/**
 * Append-only double-entry ledger posting stub.
 * Executes inside a single PostgreSQL transaction. Never updates or deletes historical rows.
 */
export async function postLedgerTransactionStub(
  db: GiftyDatabase,
  input: PostLedgerTransactionInput,
): Promise<{ transactionId: string; entryCount: number }> {
  const validatedLines = validateBalancedLedgerLines(input.currencyCode, input.lines);

  return db.transaction(async (tx) => {
    const [createdTx] = await tx
      .insert(ledgerTransactions)
      .values({
        txType: input.txType,
        referenceType: input.referenceType,
        referenceId: input.referenceId,
        currencyCode: input.currencyCode,
        description: input.description,
        reversalOfTxId: input.reversalOfTxId,
        createdByActorId: input.createdByActorId,
        createdByRealm: input.createdByRealm,
      })
      .returning({ id: ledgerTransactions.id });

    if (!createdTx) {
      throw new Error('Failed to insert ledger transaction header');
    }

    await tx.insert(ledgerEntries).values(
      validatedLines.map((line) => ({
        transactionId: createdTx.id,
        accountId: line.accountId,
        direction: line.direction,
        amountMinor: line.amountMinor,
        currencyCode: line.currencyCode,
      })),
    );

    return {
      transactionId: createdTx.id,
      entryCount: validatedLines.length,
    };
  });
}
