import { and, eq, sql } from 'drizzle-orm';
import type { AuthRealm } from '@gifty/config';
import { ledgerAccounts, ledgerEntries, ledgerTransactions } from '../schema/ledger';
import { validateBalancedLedgerLines, type LedgerLineInput } from '../stubs/ledger';
import type { DbExecutor } from './executor';

export interface LedgerAccountSpec {
  readonly code: string;
  readonly name: string;
  readonly accountType: 'asset' | 'liability' | 'revenue' | 'expense' | 'equity';
  readonly currencyCode: string;
  readonly merchantId?: string;
  readonly partnerId?: string;
}

/** Idempotently resolves a ledger account by its unique code, creating it on first use. */
export async function ensureLedgerAccount(ex: DbExecutor, spec: LedgerAccountSpec): Promise<string> {
  await ex
    .insert(ledgerAccounts)
    .values({
      code: spec.code,
      name: spec.name,
      accountType: spec.accountType,
      currencyCode: spec.currencyCode,
      merchantId: spec.merchantId,
      partnerId: spec.partnerId,
    })
    .onConflictDoNothing({ target: ledgerAccounts.code });

  const [account] = await ex
    .select()
    .from(ledgerAccounts)
    .where(eq(ledgerAccounts.code, spec.code))
    .limit(1);

  if (!account) {
    throw new Error(`Ledger account ${spec.code} could not be resolved`);
  }
  if (account.currencyCode !== spec.currencyCode || account.accountType !== spec.accountType) {
    throw new Error(`Ledger account ${spec.code} exists with a different type or currency`);
  }
  return account.id;
}

export interface PostLedgerInput {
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
 * Posts one balanced, append-only double-entry transaction using the caller's transaction so the
 * posting commits or rolls back atomically with the business change. PostgreSQL additionally
 * re-checks balance and currency consistency at COMMIT (deferred constraint triggers).
 */
export async function postLedgerTransaction(
  ex: DbExecutor,
  input: PostLedgerInput,
): Promise<{ transactionId: string }> {
  const lines = validateBalancedLedgerLines(input.currencyCode, input.lines);

  // A transaction (or savepoint when the caller already holds one) is mandatory: the header and its
  // entries must reach COMMIT together for the deferred balance triggers to pass.
  return ex.transaction(async (tx) => {
    const [header] = await tx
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
    if (!header) {
      throw new Error('Failed to insert ledger transaction header');
    }

    await tx.insert(ledgerEntries).values(
      lines.map((line) => ({
        transactionId: header.id,
        accountId: line.accountId,
        direction: line.direction,
        amountMinor: line.amountMinor,
        currencyCode: line.currencyCode,
      })),
    );

    return { transactionId: header.id };
  });
}

export interface AccountBalance {
  readonly debitsMinor: bigint;
  readonly creditsMinor: bigint;
  /** debits - credits for assets/expenses; credits - debits for liabilities/revenue/equity. */
  readonly balanceMinor: bigint;
}

export async function getLedgerAccountBalance(
  ex: DbExecutor,
  accountId: string,
): Promise<AccountBalance> {
  const [account] = await ex
    .select({ type: ledgerAccounts.accountType })
    .from(ledgerAccounts)
    .where(eq(ledgerAccounts.id, accountId));
  if (!account) {
    throw new Error(`Unknown ledger account ${accountId}`);
  }
  const [row] = await ex
    .select({
      debits: sql<string>`COALESCE(SUM(${ledgerEntries.amountMinor}) FILTER (WHERE ${ledgerEntries.direction} = 'debit'), 0)`,
      credits: sql<string>`COALESCE(SUM(${ledgerEntries.amountMinor}) FILTER (WHERE ${ledgerEntries.direction} = 'credit'), 0)`,
    })
    .from(ledgerEntries)
    .where(eq(ledgerEntries.accountId, accountId));

  const debitsMinor = BigInt(row?.debits ?? '0');
  const creditsMinor = BigInt(row?.credits ?? '0');
  const debitNormal = account.type === 'asset' || account.type === 'expense';
  return {
    debitsMinor,
    creditsMinor,
    balanceMinor: debitNormal ? debitsMinor - creditsMinor : creditsMinor - debitsMinor,
  };
}

export async function findLedgerAccountByCode(ex: DbExecutor, code: string) {
  const [account] = await ex
    .select()
    .from(ledgerAccounts)
    .where(and(eq(ledgerAccounts.code, code)))
    .limit(1);
  return account ?? null;
}
